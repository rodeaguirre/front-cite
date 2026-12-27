import { readdir, rm, stat } from "node:fs/promises";
import { join, normalize, sep } from "node:path";
import { atomicWrite, atomicWriteJson, ensureDir, readJson, SerialQueue } from "./fsutil.js";
import { citationId, isCitationId, isSessionId, localIsoTimestamp, newSessionId } from "./ids.js";
import { sessionsDir } from "./paths.js";
import { SCHEMA_VERSION, type Citation, type SessionInfo } from "./types.js";
import { TOOL_VERSION } from "./version.js";

export interface CreateSessionOptions {
  startUrl: string;
  allowedOrigins: string[];
  browser?: SessionInfo["browser"];
  root?: string;
  sessionId?: string;
}

const ASSET_NAME = /^FR-\d{3,6}(\.[a-z0-9-]+)?\.(png|wav|webm|svg|txt)$/;

/** Local, file-based persistence for one session. Safe to read without a running browser. */
export class SessionStore {
  private readonly queue = new SerialQueue();

  private constructor(
    readonly dir: string,
    private info: SessionInfo,
  ) {}

  static async create(opts: CreateSessionOptions): Promise<SessionStore> {
    const root = opts.root ?? sessionsDir();
    const sessionId = opts.sessionId ?? newSessionId();
    if (!isSessionId(sessionId)) throw new Error(`Invalid session id: ${sessionId}`);
    const dir = join(root, sessionId);
    await ensureDir(join(dir, "citations"));
    await ensureDir(join(dir, "assets"));
    const info: SessionInfo = {
      schemaVersion: SCHEMA_VERSION,
      sessionId,
      createdAt: localIsoTimestamp(),
      closedAt: null,
      state: "active",
      startUrl: opts.startUrl,
      allowedOrigins: opts.allowedOrigins,
      browser: opts.browser ?? null,
      tool: { name: "frontend-cite", version: TOOL_VERSION },
      citations: [],
      nextSeq: 1,
    };
    const store = new SessionStore(dir, info);
    await store.saveInfo();
    return store;
  }

  static async open(sessionId: string, root = sessionsDir()): Promise<SessionStore> {
    if (!isSessionId(sessionId)) throw new Error(`Invalid session id: ${sessionId}`);
    const dir = join(root, sessionId);
    const info = await readJson<SessionInfo>(join(dir, "session.json"));
    return new SessionStore(dir, info);
  }

  static async list(root = sessionsDir()): Promise<string[]> {
    try {
      const entries = await readdir(root, { withFileTypes: true });
      return entries.filter((e) => e.isDirectory() && isSessionId(e.name)).map((e) => e.name).sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  get session(): Readonly<SessionInfo> {
    return this.info;
  }

  get sessionId(): string {
    return this.info.sessionId;
  }

  async update(patch: Partial<Pick<SessionInfo, "state" | "closedAt" | "browser" | "allowedOrigins">>): Promise<void> {
    await this.queue.run(async () => {
      this.info = { ...this.info, ...patch };
      await this.saveInfoUnlocked();
    });
  }

  /** Reserves the next citation id synchronously so it exists before any async work. */
  reserveId(): string {
    const id = citationId(this.info.nextSeq);
    this.info.nextSeq += 1;
    this.info.citations.push(id);
    void this.queue.run(() => this.saveInfoUnlocked());
    return id;
  }

  /** Gives an id back when its gesture was a plain key tap, if nothing was reserved after it. */
  async releaseId(id: string): Promise<void> {
    await this.queue.run(async () => {
      this.info.citations = this.info.citations.filter((c) => c !== id);
      if (citationId(this.info.nextSeq - 1) === id) this.info.nextSeq -= 1;
      await this.saveInfoUnlocked();
      await this.removeCitationFiles(id);
    });
  }

  async writeCitation(citation: Citation): Promise<void> {
    if (!isCitationId(citation.id)) throw new Error(`Invalid citation id: ${citation.id}`);
    await this.queue.run(async () => {
      citation.updatedAt = localIsoTimestamp();
      await atomicWriteJson(join(this.dir, "citations", `${citation.id}.json`), citation);
    });
  }

  async readCitation(id: string): Promise<Citation> {
    if (!isCitationId(id)) throw new Error(`Invalid citation id: ${id}`);
    return readJson<Citation>(join(this.dir, "citations", `${id}.json`));
  }

  async listCitations(): Promise<Citation[]> {
    const out: Citation[] = [];
    let files: string[] = [];
    try {
      files = await readdir(join(this.dir, "citations"));
    } catch {
      return out;
    }
    for (const file of files.sort()) {
      const id = file.replace(/\.json$/, "");
      if (!file.endsWith(".json") || !isCitationId(id)) continue;
      try {
        out.push(await this.readCitation(id));
      } catch {
        // A half-written file from a crash is skipped; atomic writes make this rare.
      }
    }
    return out;
  }

  async deleteCitation(id: string): Promise<void> {
    if (!isCitationId(id)) throw new Error(`Invalid citation id: ${id}`);
    await this.queue.run(async () => {
      this.info.citations = this.info.citations.filter((c) => c !== id);
      await this.saveInfoUnlocked();
      await this.removeCitationFiles(id);
    });
  }

  /** Puts back a citation removed with deleteCitation (panel undo). */
  async restoreCitation(citation: Citation, assets: Map<string, Uint8Array>): Promise<void> {
    await this.queue.run(async () => {
      if (!this.info.citations.includes(citation.id)) {
        this.info.citations.push(citation.id);
        this.info.citations.sort();
      }
      await this.saveInfoUnlocked();
      for (const [name, data] of assets) {
        if (ASSET_NAME.test(name)) await atomicWrite(join(this.dir, "assets", name), data);
      }
      await atomicWriteJson(join(this.dir, "citations", `${citation.id}.json`), citation);
    });
  }

  /** Stores a binary asset and returns its path relative to the session directory. */
  async writeAsset(name: string, data: Uint8Array): Promise<string> {
    if (!ASSET_NAME.test(name)) throw new Error(`Invalid asset name: ${name}`);
    await atomicWrite(join(this.dir, "assets", name), data);
    return `assets/${name}`;
  }

  /** Resolves a relative asset path, refusing anything outside the session's assets folder. */
  assetPath(relative: string): string {
    const full = normalize(join(this.dir, relative));
    const base = normalize(join(this.dir, "assets")) + sep;
    if (!full.startsWith(base)) throw new Error(`Asset path escapes the session: ${relative}`);
    return full;
  }

  async sizeOnDisk(): Promise<number> {
    let total = 0;
    for (const sub of ["", "citations", "assets"]) {
      const dir = join(this.dir, sub);
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.isFile()) total += (await stat(join(dir, entry.name))).size;
      }
    }
    return total;
  }

  async destroy(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true });
  }

  private async removeCitationFiles(id: string): Promise<void> {
    await rm(join(this.dir, "citations", `${id}.json`), { force: true });
    const assets = await readdir(join(this.dir, "assets")).catch(() => [] as string[]);
    for (const a of assets) {
      if (a === id || a.startsWith(`${id}.`)) await rm(join(this.dir, "assets", a), { force: true });
    }
  }

  private saveInfo(): Promise<void> {
    return this.queue.run(() => this.saveInfoUnlocked());
  }

  private saveInfoUnlocked(): Promise<void> {
    return atomicWriteJson(join(this.dir, "session.json"), this.info);
  }
}

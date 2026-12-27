import type { ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { playWav } from "./player.js";
import type { Page } from "playwright-core";
import {
  cleanText, localIsoTimestamp, newCitation, sanitizeQuery, SerialQueue,
  type Citation, type CitationKind, type OverlayMessage, type PageInfo, type PanelItem, type PageSnapshot,
  type RectCss, type SessionStore, type TargetInfo, type TargetSnapshot,
} from "@frontend-cite/core";
import { ReviewBrowser, type ReviewBrowserOptions } from "@frontend-cite/browser-playwright";
import { pcm16Rms, pcm16ToWav, type TranscriptionProvider } from "@frontend-cite/voice";

export interface EngineOptions {
  browser: Omit<ReviewBrowserOptions, "startUrl" | "allowedOrigins" | "holdMs" | "lang" | "maskSelectors">;
  startUrl: string;
  allowedOrigins: string[];
  holdMs: number;
  micMode: "cold" | "warm";
  lang?: "es" | "en";
  maskSelectors: string[];
  transcriber: TranscriptionProvider;
  log?: (line: string) => void;
}

interface Gesture {
  gid: string;
  id: string;
  kind: CitationKind;
  page: Page;
  citation: Citation;
  ready: Promise<void>;
  recording: boolean;
  done: boolean;
  remeasure: ((r: { rect: RectCss | null; scroll: [number, number] }) => void) | null;
}

type MicState = "cold" | "ready" | "denied" | "unavailable";

const SILENCE_RMS = 0.003;

/** Runs one review session: turns overlay gestures into citations on disk. */
export class Engine {
  private browser: ReviewBrowser | null = null;
  private readonly gestures = new Map<string, Gesture>();
  private readonly citations = new Map<string, Citation>();
  private readonly deleted = new Map<string, { citation: Citation; assets: Map<string, Uint8Array> }>();
  private readonly finalizing = new Set<Promise<unknown>>();
  private readonly transcriptions = new SerialQueue();
  private pendingTranscriptions = 0;
  private paused = false;
  private mic: MicState = "cold";
  private outOfScope = false;
  private closed = false;
  readonly metrics: { screenshotMs: number[]; micStartMs: number[]; audioStartLatencyMs: number[] } = {
    screenshotMs: [], micStartMs: [], audioStartLatencyMs: [],
  };
  onDisconnected: () => void = () => undefined;

  constructor(
    readonly store: SessionStore,
    private readonly opts: EngineOptions,
  ) {}

  private log(line: string) {
    this.opts.log?.(`[${new Date().toISOString()}] ${line}`);
  }

  async start(): Promise<void> {
    for (const c of await this.store.listCitations()) this.citations.set(c.id, c);
    this.browser = await ReviewBrowser.launch(
      {
        ...this.opts.browser,
        startUrl: this.opts.startUrl,
        allowedOrigins: this.opts.allowedOrigins,
        holdMs: this.opts.holdMs,
        lang: this.opts.lang,
        maskSelectors: this.opts.maskSelectors,
      },
      {
        message: (msg, page) => this.track(this.handle(msg, page)),
        navigated: (page, url, same) => this.onNavigated(page, url, same),
        pageClosed: (page) => this.onPageClosed(page),
        disconnected: () => {
          this.log("browser closed by the user");
          this.onDisconnected();
        },
      },
    );
    await this.store.update({ browser: { channel: this.opts.browser.channel, version: this.browser.version } });
    if (this.opts.micMode === "warm") {
      const r = await this.browser.warmMicrophone();
      this.mic = r.ok ? "ready" : r.error?.includes("NotAllowed") ? "denied" : "unavailable";
    }
  }

  get status() {
    const all = [...this.citations.values()];
    return {
      sessionId: this.store.sessionId,
      state: this.closed ? "closed" : "active",
      paused: this.paused,
      mic: this.mic,
      outOfScope: this.outOfScope,
      citations: all.length,
      complete: all.filter((c) => c.captureState === "complete").length,
      drafts: all.filter((c) => c.captureState !== "complete").map((c) => c.id),
      activeGestures: this.gestures.size,
      pendingTranscriptions: this.pendingTranscriptions,
    };
  }

  private track<T>(p: Promise<T>): Promise<T> {
    const wrapped = p.catch((err) => {
      this.log(`error: ${(err as Error).stack ?? err}`);
    });
    this.finalizing.add(wrapped);
    void wrapped.finally(() => this.finalizing.delete(wrapped));
    return p;
  }

  private async handle(msg: OverlayMessage, page: Page): Promise<void> {
    if (this.closed) return;
    switch (msg.type) {
      case "hello":
        return this.sendState(page);
      case "begin":
        return this.begin(msg, page);
      case "region": {
        const g = this.gestures.get(msg.gid);
        if (g && g.kind === "region") g.citation.region = { rectCssPx: msg.rect };
        return;
      }
      case "end":
        return this.end(msg.gid);
      case "tap":
        return this.tap(msg.gid, msg.key, msg.shift);
      case "cancel":
        return this.cancel(msg.gid);
      case "interrupt":
        return this.interrupt(msg.gid, msg.reason);
      case "pause":
        this.paused = msg.paused;
        return this.broadcastState();
      case "allow-origin":
        return this.allowOrigin(page);
      case "remeasure-result": {
        const g = this.gestures.get(msg.gid);
        g?.remeasure?.({ rect: msg.rect, scroll: msg.scroll });
        return;
      }
      case "panel-list":
        return this.sendPanel(page);
      case "panel-edit":
        return this.editTranscript(msg.id, msg.text, page);
      case "panel-delete":
        return this.deleteCitation(msg.id, page);
      case "panel-restore":
        return this.restoreCitation(msg.id, page);
      case "panel-play":
        return this.togglePlay(msg.id);
      case "panel-goto":
        return this.goTo(msg.id, page);
    }
  }

  private pageInfo(snap: PageSnapshot): PageInfo | null {
    let url: URL;
    try {
      url = new URL(snap.url);
    } catch {
      return null;
    }
    if (!this.opts.allowedOrigins.includes(url.origin)) return null;
    return {
      origin: url.origin,
      path: cleanText(url.pathname, 512) ?? "/",
      querySanitized: sanitizeQuery(url.search),
      title: snap.title,
      viewportCssPx: snap.viewportCssPx,
      scrollCssPx: snap.scrollCssPx,
      devicePixelRatio: snap.devicePixelRatio,
      visualViewport: snap.visualViewport,
      appVersion: null,
    };
  }

  private async begin(msg: Extract<OverlayMessage, { type: "begin" }>, page: Page) {
    if (this.paused || this.gestures.has(msg.gid)) return;
    const info = this.pageInfo(msg.page);
    if (!info) return;
    const id = this.store.reserveId();
    const target: TargetInfo | null = msg.target ? toTarget(msg.target) : null;
    const region: RectCss | null = msg.kind === "viewport" ? [0, 0, info.viewportCssPx[0], info.viewportCssPx[1]] : null;
    const citation = newCitation({ sessionId: this.store.sessionId, id, kind: msg.kind, page: info, target, region });
    if (!msg.pointerInside && msg.kind !== "viewport") citation.warnings.push("pointer-outside-page");
    if (target?.precision === "region-only") citation.warnings.push("opaque-target-region-only");
    // The full address stays in memory only, so "go back" can restore its query; files keep keys only.
    this.urls.set(id, page.url());
    const g: Gesture = { gid: msg.gid, id, kind: msg.kind, page, citation, ready: Promise.resolve(), recording: false, done: false, remeasure: null };
    this.gestures.set(msg.gid, g);
    this.citations.set(id, citation);
    g.ready = this.prepare(g);
    await g.ready;
  }

  /** Screenshot and microphone start run together, right at key press. */
  private async prepare(g: Gesture) {
    const browser = this.browser!;
    const draft = this.store.writeCitation(g.citation);
    const t0 = performance.now();
    const [shot, rec] = await Promise.allSettled([browser.screenshot(g.page), browser.startRecording(this.opts.micMode)]);
    this.metrics.micStartMs.push(Math.round(performance.now() - t0));
    await draft;
    if (g.done && !this.citations.has(g.id)) return;
    if (shot.status === "fulfilled") {
      this.metrics.screenshotMs.push(shot.value.tookMs);
      g.citation.evidence.screenshot = await this.store.writeAsset(`${g.id}.png`, shot.value.png);
      g.citation.evidence.screenshotSizePx = shot.value.sizePx;
    } else {
      g.citation.warnings.push("screenshot-failed");
      this.log(`screenshot failed: ${shot.reason}`);
    }
    if (rec.status === "fulfilled" && rec.value.ok) {
      g.recording = true;
      if (this.mic !== "ready") this.mic = this.opts.micMode === "warm" ? "ready" : "cold";
    } else {
      const error = rec.status === "fulfilled" ? rec.value.error ?? "" : String(rec.reason);
      this.mic = /NotAllowed|Permission/i.test(error) ? "denied" : "unavailable";
      g.citation.warnings.push("microphone-unavailable");
      g.citation.evidence.transcription = { status: "unavailable", provider: null, language: null, error: cleanText(error, 200) };
      void browser.send(g.page, { type: "toast", text: this.text("micFallback"), level: "warn" });
    }
    // Did the view move between key press and capture?
    if (g.kind === "element" && shot.status === "fulfilled") {
      const after = await this.remeasure(g);
      const before = g.citation.target!.interactiveAncestor?.rectCssPx ?? g.citation.target!.rectCssPx;
      const scrollBefore = g.citation.page.scrollCssPx;
      if (after && (after.rect === null || after.rect.some((v, i) => Math.abs(v - before[i]!) > 1) ||
          Math.abs(after.scroll[0] - scrollBefore[0]) > 1 || Math.abs(after.scroll[1] - scrollBefore[1]) > 1)) {
        g.citation.warnings.push("view-changed-before-capture");
      }
    }
    await this.store.writeCitation(g.citation);
  }

  private remeasure(g: Gesture): Promise<{ rect: RectCss | null; scroll: [number, number] } | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        g.remeasure = null;
        resolve(null);
      }, 500);
      g.remeasure = (r) => {
        clearTimeout(timer);
        g.remeasure = null;
        resolve(r);
      };
      void this.browser!.send(g.page, { type: "remeasure", gid: g.gid });
    });
  }

  private take(gid: string): Gesture | null {
    const g = this.gestures.get(gid);
    if (!g || g.done) return null;
    g.done = true;
    return g;
  }

  private async end(gid: string) {
    const g = this.take(gid);
    if (!g) return;
    await g.ready;
    const audio = await this.collectAudio(g);
    if (g.kind === "region" && !g.citation.region) {
      g.citation.warnings.push("missing-region");
      g.citation.captureState = "draft";
    } else {
      g.citation.captureState = "complete";
    }
    await this.store.writeCitation(g.citation);
    this.gestures.delete(gid);
    if (g.citation.captureState === "complete") {
      void this.browser?.send(g.page, { type: "toast", text: `${g.id} ${this.text("saved")}`, level: "info" });
    }
    await this.broadcastState();
    if (audio) this.queueTranscription(g.citation, audio);
  }

  private async collectAudio(g: Gesture): Promise<Uint8Array | null> {
    if (!g.recording) return null;
    const r = await this.browser!.stopRecording(this.opts.micMode);
    g.recording = false;
    if (!r.ok) {
      g.citation.warnings.push("audio-lost");
      g.citation.evidence.transcription = { status: "failed", provider: null, language: null, error: cleanText(r.error, 200) };
      return null;
    }
    if (r.startLatencyMs !== null) this.metrics.audioStartLatencyMs.push(Math.round(r.startLatencyMs));
    g.citation.evidence.audio = await this.store.writeAsset(`${g.id}.wav`, pcm16ToWav(r.pcm, r.sampleRate));
    g.citation.evidence.audioMime = "audio/wav";
    g.citation.evidence.audioDurationMs = Math.round((r.samples / r.sampleRate) * 1000);
    if (pcm16Rms(r.pcm) < SILENCE_RMS) {
      g.citation.evidence.transcription = { status: "skipped", provider: null, language: null, error: "silent audio" };
      g.citation.warnings.push("silent-audio");
      return null;
    }
    return r.pcm;
  }

  private async discard(g: Gesture) {
    if (g.recording) await this.browser!.cancelRecording(this.opts.micMode);
    g.recording = false;
    this.citations.delete(g.id);
    this.gestures.delete(g.gid);
    await this.store.releaseId(g.id);
  }

  private async tap(gid: string, key: "Space" | "KeyV", shift: boolean) {
    const g = this.take(gid);
    if (!g) return;
    // Give the key back first so the page reacts without waiting for cleanup.
    await this.browser!.replayKey(g.page, key, shift).catch(() => undefined);
    await g.ready;
    await this.discard(g);
  }

  private async cancel(gid: string) {
    const g = this.take(gid);
    if (!g) return;
    await g.ready;
    await this.discard(g);
    await this.broadcastState();
  }

  private async interrupt(gid: string, reason: string) {
    const g = this.take(gid);
    if (!g) return;
    await g.ready;
    const audio = await this.collectAudio(g);
    g.citation.captureState = "interrupted";
    g.citation.warnings.push(`interrupted-${reason}`);
    await this.store.writeCitation(g.citation);
    this.gestures.delete(gid);
    if (!this.closed) void this.browser?.send(g.page, { type: "toast", text: this.text("interrupted"), level: "warn" });
    await this.broadcastState();
    if (audio) this.queueTranscription(g.citation, audio);
  }

  /** The user asked, with a trusted key press, to cite on the site this page is showing. */
  private async allowOrigin(page: Page) {
    let url: URL;
    try {
      url = new URL(page.url());
    } catch {
      return;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    if (!this.opts.allowedOrigins.includes(url.origin)) this.opts.allowedOrigins.push(url.origin);
    await this.store.update({ allowedOrigins: [...this.opts.allowedOrigins] });
    await this.browser?.allowOrigin(url.origin);
    this.outOfScope = false;
  }

  private onNavigated(page: Page, url: string, sameDocument: boolean) {
    let origin = "";
    try {
      origin = new URL(url).origin;
    } catch {
      /* about:blank and similar */
    }
    this.outOfScope = !!origin && origin !== "null" && !this.opts.allowedOrigins.includes(origin);
    for (const g of this.gestures.values()) {
      if (g.page !== page || g.done) continue;
      if (sameDocument) {
        if (!g.citation.warnings.includes("route-changed-during-capture")) g.citation.warnings.push("route-changed-during-capture");
      } else {
        void this.track(this.interrupt(g.gid, "navigation"));
      }
    }
  }

  private onPageClosed(page: Page) {
    for (const g of this.gestures.values()) if (g.page === page) void this.track(this.interrupt(g.gid, "page-closed"));
  }

  /* ---------- transcription ---------- */
  private queueTranscription(citation: Citation, _pcm: Uint8Array) {
    this.pendingTranscriptions++;
    citation.evidence.transcription.status = "pending";
    void this.transcriptions
      .run(() => this.transcribe(citation))
      .finally(() => {
        this.pendingTranscriptions--;
        void this.broadcastState();
      });
  }

  async transcribe(citation: Citation): Promise<void> {
    const provider = this.opts.transcriber;
    const t = citation.evidence.transcription;
    const available = await provider.available();
    if (!available.ok) {
      citation.evidence.transcription = { status: "unavailable", provider: provider.name, language: null, error: available.reason };
    } else if (citation.evidence.audio) {
      try {
        const r = await provider.transcribe(this.store.assetPath(citation.evidence.audio));
        citation.evidence.transcriptOriginal = r.text ? cleanText(r.text, 8000) : null;
        citation.evidence.transcription = { status: "done", provider: provider.name, language: r.language, error: null };
      } catch (err) {
        citation.evidence.transcription = { ...t, status: "failed", provider: provider.name, error: cleanText((err as Error).message, 300) };
      }
    }
    if (this.citations.get(citation.id) === citation) {
      await this.store.writeCitation(citation);
      await this.refreshPanels();
    }
  }

  /** Pushes the note list to every page; an overlay with its panel closed only keeps it. */
  private async refreshPanels() {
    await this.browser?.broadcast({ type: "panel-data", items: this.panelItems() });
  }

  /* ---------- panel ---------- */
  private panelItems(): PanelItem[] {
    return [...this.citations.values()]
      .filter((c) => ![...this.gestures.values()].some((g) => g.id === c.id))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((c) => ({
        id: c.id,
        kind: c.kind,
        path: c.page.path,
        captureState: c.captureState,
        transcriptOriginal: c.evidence.transcriptOriginal,
        transcriptEdited: c.evidence.transcriptEdited,
        transcription: c.evidence.transcription.status,
        label: c.target?.interactiveAncestor?.accessibleName ?? c.target?.accessibleName ?? null,
        hasAudio: !!c.evidence.audio,
      }));
  }

  /* ---------- listen and go back ---------- */
  private player: { id: string; child: ChildProcess } | null = null;
  private readonly urls = new Map<string, string>();

  private async togglePlay(id: string) {
    const current = this.player;
    if (current) {
      this.player = null;
      current.child.kill();
      if (current.id === id) return this.browser?.broadcast({ type: "audio-state", id: null });
    }
    const c = this.citations.get(id);
    if (!c?.evidence.audio) return;
    const child = playWav(this.store.assetPath(c.evidence.audio));
    if (!child) return;
    this.player = { id, child };
    child.on("exit", () => {
      if (this.player?.child !== child) return;
      this.player = null;
      void this.browser?.broadcast({ type: "audio-state", id: null });
    });
    child.on("error", () => child.emit("exit"));
    await this.browser?.broadcast({ type: "audio-state", id });
  }

  /** Takes the page back to where a citation was made and points at it. */
  private async goTo(id: string, page: Page) {
    const c = this.citations.get(id);
    if (!c) return;
    const target = this.urls.get(id) ?? `${c.page.origin}${c.page.path}`;
    let here = "";
    try {
      const u = new URL(page.url());
      here = `${u.origin}${u.pathname}`;
    } catch {
      /* not a URL */
    }
    if (here !== `${c.page.origin}${c.page.path}` || (this.urls.has(id) && page.url() !== target)) {
      try {
        await page.goto(target, { waitUntil: "load", timeout: 20_000 });
      } catch {
        return;
      }
    }
    const t = c.target?.interactiveAncestor ?? c.target ?? null;
    await this.browser?.send(page, {
      type: "reveal",
      kind: c.kind,
      locators: t?.locatorCandidates ?? [],
      rect: c.region?.rectCssPx ?? t?.rectCssPx ?? null,
      scroll: c.page.scrollCssPx,
    });
  }

  private async sendPanel(page: Page) {
    await this.browser?.send(page, { type: "panel-data", items: this.panelItems() });
  }

  async editTranscript(id: string, text: string, page?: Page) {
    const c = this.citations.get(id);
    if (!c) return;
    const cleaned = text.trim();
    c.evidence.transcriptEdited = cleaned && cleaned !== c.evidence.transcriptOriginal ? cleaned.slice(0, 8000) : null;
    await this.store.writeCitation(c);
    if (page) await this.sendPanel(page);
  }

  private async deleteCitation(id: string, page: Page) {
    const c = this.citations.get(id);
    if (!c || [...this.gestures.values()].some((g) => g.id === id)) return;
    const assets = new Map<string, Uint8Array>();
    for (const rel of [c.evidence.screenshot, c.evidence.audio]) {
      if (rel) assets.set(rel.replace(/^assets\//, ""), await readFile(this.store.assetPath(rel)));
    }
    this.deleted.set(id, { citation: c, assets });
    this.citations.delete(id);
    await this.store.deleteCitation(id);
    await this.sendPanel(page);
    await this.broadcastState();
  }

  private async restoreCitation(id: string, page: Page) {
    const d = this.deleted.get(id);
    if (!d) return;
    this.deleted.delete(id);
    this.citations.set(id, d.citation);
    await this.store.restoreCitation(d.citation, d.assets);
    await this.sendPanel(page);
    await this.broadcastState();
  }

  /* ---------- state ---------- */
  private stateMessage() {
    return {
      type: "state" as const,
      count: this.citations.size,
      paused: this.paused,
      recording: this.gestures.size > 0,
      mic: this.mic,
    };
  }

  private async sendState(page: Page) {
    await this.browser?.send(page, this.stateMessage());
  }

  private async broadcastState() {
    await this.browser?.broadcast(this.stateMessage());
    await this.refreshPanels();
  }

  private text(key: "saved" | "interrupted" | "micFallback"): string {
    const es = (this.opts.lang ?? "es") === "es";
    const t = {
      saved: es ? "guardada" : "saved",
      interrupted: es ? "Cita interrumpida: quedó como borrador" : "Citation interrupted: kept as a draft",
      micFallback: es ? "Micrófono no disponible: la cita se guarda; escribí la nota con Alt+R" : "Microphone unavailable: the citation is kept; type the note with Alt+R",
    };
    return t[key];
  }

  /**
   * Ends the session: interrupts gestures in progress, waits for pending
   * writes, gives transcription up to `waitMs`, then closes the browser and
   * releases the microphone.
   */
  async finish(waitMs = 30_000): Promise<{ citations: number; drafts: string[]; pendingTranscriptions: number }> {
    if (!this.closed) {
      for (const g of [...this.gestures.values()]) await this.track(this.interrupt(g.gid, "session-finished"));
      this.closed = true;
      this.player?.child.kill();
      await Promise.allSettled([...this.finalizing]);
      const deadline = Date.now() + waitMs;
      while (this.pendingTranscriptions > 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
      await this.browser?.close();
      this.deleted.clear();
      await this.store.update({ state: "closed", closedAt: localIsoTimestamp() });
    }
    const s = this.status;
    return { citations: s.citations, drafts: s.drafts, pendingTranscriptions: this.pendingTranscriptions };
  }

  /** Exposed for tests: the live browser. */
  get reviewBrowser(): ReviewBrowser | null {
    return this.browser;
  }
}

function toTarget(t: TargetSnapshot): TargetInfo {
  return { ...t, sourceFile: null };
}

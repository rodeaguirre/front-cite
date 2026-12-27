import { randomBytes } from "node:crypto";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from "playwright-core";
import { buildOverlayScript, OVERLAY_ATTRIBUTE } from "@frontend-cite/overlay";
import { parseOverlayMessage, type EngineMessage, type OverlayMessage } from "@frontend-cite/core";
import { RECORDER_ORIGIN, RECORDER_URL, recorderHtml } from "@frontend-cite/voice";
import type { Channel } from "./channels.js";
import { pngSize } from "./png.js";

export interface ReviewBrowserOptions {
  startUrl: string;
  allowedOrigins: string[];
  channel: Channel;
  executablePath?: string;
  /** Persistent profile directory; a throwaway profile is used when omitted. */
  userDataDir?: string;
  holdMs: number;
  lang?: "es" | "en";
  maskSelectors: string[];
  headless?: boolean;
  /** Fixed viewport for tests. Manual sessions follow the window size. */
  viewport?: { width: number; height: number; deviceScaleFactor?: number };
  extraArgs?: string[];
}

export interface ReviewBrowserEvents {
  message(msg: OverlayMessage, page: Page): void;
  navigated(page: Page, url: string, sameDocument: boolean): void;
  pageClosed(page: Page): void;
  disconnected(): void;
}

export interface Screenshot {
  png: Buffer;
  sizePx: [number, number];
  tookMs: number;
}

export type RecorderResult =
  | { ok: true; sampleRate: number; samples: number; startLatencyMs: number | null; pcm: Buffer }
  | { ok: false; error: string };

export const DEFAULT_MASKS = ['input[type="password"]', '[autocomplete^="cc-"]', "[data-frontend-cite-mask]"];

const WORLD = "frontend-cite";

interface Attached {
  cdp: CDPSession;
  mainFrameId: string | null;
  contextId: number | null;
  scriptId: string | null;
}

/**
 * A visible Chromium-family browser with the overlay in an isolated world on
 * every page of the allowed origins, plus a tool-owned recorder page.
 */
export class ReviewBrowser {
  private readonly attached = new Map<Page, Attached>();
  private readonly attaching = new Set<Page>();
  private recorderPage: Page | null = null;
  private readonly binding = `__fc_${randomBytes(6).toString("hex")}`;
  private readonly receiver = `__fcr_${randomBytes(6).toString("hex")}`;
  private closing = false;
  private creatingRecorder = false;

  private constructor(
    readonly context: BrowserContext,
    private readonly browser: Browser | null,
    private readonly opts: ReviewBrowserOptions,
    private readonly events: ReviewBrowserEvents,
  ) {}

  static async launch(opts: ReviewBrowserOptions, events: ReviewBrowserEvents): Promise<ReviewBrowser> {
    const args = ["--no-first-run", "--no-default-browser-check", "--disable-features=Translate", ...(opts.extraArgs ?? [])];
    const common = {
      headless: opts.headless ?? false,
      channel: opts.executablePath ? undefined : opts.channel === "chromium" ? undefined : opts.channel,
      executablePath: opts.executablePath,
      args,
    };
    const ctxOpts = {
      viewport: opts.viewport ? { width: opts.viewport.width, height: opts.viewport.height } : null,
      deviceScaleFactor: opts.viewport?.deviceScaleFactor,
      acceptDownloads: false,
      serviceWorkers: "allow" as const,
    };
    let context: BrowserContext;
    let browser: Browser | null = null;
    if (opts.userDataDir) {
      context = await chromium.launchPersistentContext(opts.userDataDir, { ...common, ...ctxOpts });
    } else {
      browser = await chromium.launch(common);
      context = await browser.newContext(ctxOpts);
    }
    const rb = new ReviewBrowser(context, browser, opts, events);
    await rb.init();
    return rb;
  }

  get version(): string | null {
    return this.browser?.version() ?? null;
  }

  private async init() {
    // The recorder origin, which holds the microphone permission, is served only to the
    // tool's own recorder page. A reviewed page that navigates or frames it gets nothing.
    await this.context.route(`${RECORDER_ORIGIN}/**`, (route) => {
      const req = route.request();
      let fromRecorder = false;
      try {
        fromRecorder = req.frame().page() === this.recorderPage && req.isNavigationRequest() && req.frame().parentFrame() === null;
      } catch {
        /* service worker or detached frame */
      }
      if (fromRecorder && req.url() === RECORDER_URL) {
        return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: recorderHtml() });
      }
      return route.abort("blockedbyclient");
    });
    await this.context.grantPermissions(["microphone"], { origin: RECORDER_ORIGIN });
    this.context.on("page", (page) => void this.attach(page));
    this.context.on("close", () => {
      if (!this.closing) this.events.disconnected();
    });
    await this.ensureRecorder();
    const existing = this.context.pages().filter((p) => p !== this.recorderPage);
    const page = existing[0] ?? (await this.context.newPage());
    await this.attach(page);
    await page.goto(this.opts.startUrl);
    await page.bringToFront();
  }

  private async attach(page: Page) {
    if (this.creatingRecorder || this.attaching.has(page) || this.attached.has(page) || page === this.recorderPage || this.isRecorder(page)) return;
    this.attaching.add(page);
    const cdp = await this.context.newCDPSession(page);
    const state: Attached = { cdp, mainFrameId: null, contextId: null, scriptId: null };
    this.attached.set(page, state);
    cdp.on("Runtime.executionContextCreated", ({ context }) => {
      const aux = context.auxData as { frameId?: string } | undefined;
      if (context.name === WORLD && aux?.frameId && aux.frameId === state.mainFrameId) state.contextId = context.id;
    });
    cdp.on("Runtime.executionContextDestroyed", (e) => {
      if (e.executionContextId === state.contextId) state.contextId = null;
    });
    cdp.on("Runtime.executionContextsCleared", () => {
      state.contextId = null;
    });
    cdp.on("Runtime.bindingCalled", (e) => {
      if (e.name !== this.binding || e.executionContextId !== state.contextId) return;
      const msg = parseOverlayMessage(e.payload);
      if (msg) this.events.message(msg, page);
    });
    cdp.on("Page.frameNavigated", ({ frame }) => {
      if (frame.parentId) return;
      state.mainFrameId = frame.id;
      this.events.navigated(page, frame.url, false);
    });
    cdp.on("Page.navigatedWithinDocument", (e) => {
      if (e.frameId === state.mainFrameId) this.events.navigated(page, e.url, true);
    });
    page.on("close", () => {
      this.attached.delete(page);
      this.events.pageClosed(page);
    });
    this.attaching.delete(page);
    const { frameTree } = await cdp.send("Page.getFrameTree");
    state.mainFrameId = frameTree.frame.id;
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Runtime.addBinding", { name: this.binding, executionContextName: WORLD });
    const source = this.overlaySource();
    const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source, worldName: WORLD });
    state.scriptId = identifier;
    // A page that already has a document (a popup, a restored tab) gets the overlay now.
    const url = page.url();
    if (url && url !== "about:blank") {
      const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: state.mainFrameId, worldName: WORLD });
      state.contextId = executionContextId;
      await cdp.send("Runtime.evaluate", { expression: source, contextId: executionContextId });
    }
  }

  private overlaySource(): string {
    return buildOverlayScript({
      binding: this.binding,
      receiver: this.receiver,
      allowedOrigins: this.opts.allowedOrigins,
      holdMs: this.opts.holdMs,
      lang: this.opts.lang,
    });
  }

  /**
   * Lets the overlay cite on one more origin, from now on and in every tab,
   * without reloading the pages the user has open.
   */
  async allowOrigin(origin: string): Promise<void> {
    if (!this.opts.allowedOrigins.includes(origin)) this.opts.allowedOrigins.push(origin);
    const source = this.overlaySource();
    await Promise.all(
      [...this.attached.entries()].map(async ([page, state]) => {
        try {
          if (state.scriptId) await state.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: state.scriptId });
          const { identifier } = await state.cdp.send("Page.addScriptToEvaluateOnNewDocument", { source, worldName: WORLD });
          state.scriptId = identifier;
          let current = "";
          try {
            current = new URL(page.url()).origin;
          } catch {
            /* not a URL */
          }
          if (current === origin && state.contextId) await state.cdp.send("Runtime.evaluate", { expression: source, contextId: state.contextId });
        } catch {
          /* the page closed meanwhile */
        }
      }),
    );
  }

  private isRecorder(page: Page) {
    return page.url().startsWith(RECORDER_ORIGIN);
  }

  async send(page: Page, msg: EngineMessage): Promise<void> {
    const state = this.attached.get(page);
    if (!state?.contextId) return;
    try {
      await state.cdp.send("Runtime.evaluate", {
        expression: `globalThis[${JSON.stringify(this.receiver)}](${JSON.stringify(msg)})`,
        contextId: state.contextId,
      });
    } catch {
      /* page navigated away; the next hello refreshes state */
    }
  }

  async broadcast(msg: EngineMessage): Promise<void> {
    await Promise.all([...this.attached.keys()].map((p) => this.send(p, msg)));
  }

  /** Captures the viewport without the overlay, with private areas masked. */
  async screenshot(page: Page): Promise<Screenshot> {
    const t0 = performance.now();
    const masks = [...DEFAULT_MASKS, ...this.opts.maskSelectors].map((s) => page.locator(s));
    const png = await page.screenshot({
      type: "png",
      scale: "device",
      animations: "allow",
      caret: "initial",
      style: `[${OVERLAY_ATTRIBUTE}]{display:none!important}`,
      mask: masks,
      maskColor: "#3f3f46",
      timeout: 8000,
    });
    const sizePx = pngSize(png) ?? [0, 0];
    return { png, sizePx, tookMs: Math.round(performance.now() - t0) };
  }

  /** Gives a plain key tap back to the page as trusted input. */
  async replayKey(page: Page, code: "Space" | "KeyV", shift: boolean): Promise<void> {
    const state = this.attached.get(page);
    if (!state) return;
    await this.send(page, { type: "pass-next", code, shift });
    const key = code === "Space" ? " " : shift ? "V" : "v";
    const base = { code, key, windowsVirtualKeyCode: code === "Space" ? 32 : 86, modifiers: shift ? 8 : 0 };
    await state.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...base, text: key, unmodifiedText: code === "Space" ? " " : "v" });
    await state.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }

  /* ---------- recorder ---------- */
  private async ensureRecorder(): Promise<Page> {
    if (this.recorderPage && !this.recorderPage.isClosed()) return this.recorderPage;
    this.creatingRecorder = true;
    let page: Page;
    try {
      page = await this.context.newPage();
    } finally {
      this.creatingRecorder = false;
    }
    this.recorderPage = page;
    // The recorder page is served from memory (see init) and can reach nothing else.
    await page.route("**/*", (route) => (route.request().url().startsWith(RECORDER_ORIGIN) ? route.fallback() : route.abort()));
    await page.goto(RECORDER_URL);
    return page;
  }

  private async recorderCall<T>(fn: string, mode: string): Promise<T> {
    const page = await this.ensureRecorder();
    return page.evaluate(([f, m]) => (globalThis as unknown as Record<string, Record<string, (x: string) => unknown>>).frontendCiteRecorder![f]!(m), [fn, mode] as const) as Promise<T>;
  }

  async startRecording(mode: "cold" | "warm"): Promise<{ ok: boolean; error?: string }> {
    try {
      return await this.recorderCall("start", mode);
    } catch (err) {
      return { ok: false, error: String((err as Error).message ?? err) };
    }
  }

  async stopRecording(mode: "cold" | "warm"): Promise<RecorderResult> {
    try {
      const r = await this.recorderCall<{ ok: boolean; error?: string; sampleRate: number; samples: number; startLatencyMs: number | null; pcm16Base64: string }>("stop", mode);
      if (!r.ok) return { ok: false, error: r.error ?? "stop failed" };
      return { ok: true, sampleRate: r.sampleRate, samples: r.samples, startLatencyMs: r.startLatencyMs, pcm: Buffer.from(r.pcm16Base64, "base64") };
    } catch (err) {
      return { ok: false, error: String((err as Error).message ?? err) };
    }
  }

  async cancelRecording(mode: "cold" | "warm"): Promise<void> {
    await this.recorderCall("cancel", mode).catch(() => undefined);
  }

  async warmMicrophone(): Promise<{ ok: boolean; error?: string }> {
    return this.recorderCall<{ ok: boolean; error?: string }>("warm", "").catch((e) => ({ ok: false, error: String(e) }));
  }

  async releaseMicrophone(): Promise<void> {
    if (this.recorderPage && !this.recorderPage.isClosed()) await this.recorderCall("release", "").catch(() => undefined);
  }

  pages(): Page[] {
    return [...this.attached.keys()];
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.releaseMicrophone();
    await this.context.close().catch(() => undefined);
    await this.browser?.close().catch(() => undefined);
  }
}

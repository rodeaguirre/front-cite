import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionStore } from "../../packages/core/dist/index.js";
import { Engine } from "../../packages/cli/dist/index.js";
import { startDemoServer } from "../../examples/demo-crm/server.mjs";
import { toneWav } from "../fixtures/make-tone.mjs";

export const CHANNEL = process.env.FC_CHANNEL ?? (process.platform === "win32" ? "msedge" : "chrome");
export const HEADED = process.env.FC_HEADED === "1";

export class FakeTranscriber {
  name = "fake";
  calls = 0;
  async available() { return { ok: true, reason: null }; }
  async transcribe() { this.calls++; return { text: "texto de prueba", language: "es" }; }
}

/** Starts the demo app and an engine session against it. */
export async function startSession({ viewport = { width: 1280, height: 800, deviceScaleFactor: 1 }, micMode = "cold", fakeAudio = true, transcriber = new FakeTranscriber(), holdMs = 250, extraArgs = [] } = {}) {
  const root = await mkdtemp(join(tmpdir(), "fc-e2e-"));
  const port = 4300 + Math.floor(Math.random() * 600);
  const server = await startDemoServer(port);
  const origin = `http://localhost:${port}`;
  const wav = join(root, "tone.wav");
  toneWav(wav, 4);
  const store = await SessionStore.create({ startUrl: `${origin}/clientes`, allowedOrigins: [origin], root: join(root, "sessions") });
  const args = fakeAudio ? ["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}`, ...extraArgs] : extraArgs;
  const engine = new Engine(store, {
    browser: { channel: CHANNEL, headless: !HEADED, viewport, extraArgs: args },
    startUrl: `${origin}/clientes`,
    allowedOrigins: [origin],
    holdMs,
    micMode,
    lang: "es",
    maskSelectors: [],
    transcriber,
    log: process.env.FC_LOG ? (l) => console.error(l) : undefined,
  });
  await engine.start();
  const page = engine.reviewBrowser.pages()[0];
  await page.waitForSelector("[data-testid=add-client]");
  await waitFor(() => page.locator("frontend-cite-overlay").count().then((n) => n === 1));
  return {
    root, server, origin, store, engine, page, transcriber,
    async close() {
      await engine.finish(5000).catch(() => undefined);
      server.close();
      await rm(root, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

export async function waitFor(fn, timeout = 8000, step = 50) {
  const end = Date.now() + timeout;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > end) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, step));
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Hold a key for `ms` while optionally running something in between. */
export async function hold(page, key, ms, during) {
  await page.keyboard.down(key);
  if (during) await during();
  await sleep(ms);
  await page.keyboard.up(key);
}

export async function settled(engine) {
  await sleep(200);
  await waitFor(() => engine.status.activeGestures === 0 && engine.status.pendingTranscriptions === 0);
}

export async function center(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  return [box.x + box.width / 2, box.y + box.height / 2];
}

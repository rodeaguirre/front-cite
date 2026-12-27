// Spike 2: microphone in a tool-owned page, isolated from the reviewed site.
// Measures start latency (command -> first captured sample) for cold and warm modes.
// Usage: node spikes/02-recorder-page.mjs [--headed] [--runs 20]
import { chromium } from "playwright-core";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toneWav } from "./make-tone.mjs";

const headed = process.argv.includes("--headed");
const runs = Number(process.argv[process.argv.indexOf("--runs") + 1]) || 20;
const wav = join(mkdtempSync(join(tmpdir(), "fc-spike-")), "tone.wav");
toneWav(wav);
const browser = await chromium.launch({
  channel: process.env.FC_CHANNEL ?? "msedge",
  headless: !headed,
  args: ["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}`],
});
const context = await browser.newContext();
const RECORDER = "http://recorder.frontend-cite.localhost";
await context.grantPermissions(["microphone"], { origin: RECORDER });

const site = await context.newPage();
await site.route("http://site.test/**", (r) => r.fulfill({ contentType: "text/html", body: "<h1>site</h1>" }));
await site.goto("http://site.test/");
const rec = await context.newPage();
await rec.route(`${RECORDER}/**`, (r) => r.fulfill({ contentType: "text/html", body: `<!doctype html><title>Recorder</title><script>
const worklet = \`registerProcessor("cap", class extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; } });\`;
let ctx, stream, node, chunks = [], recording = false, firstSampleAt = 0, startedAt = 0, ring = [];
async function open() {
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  ctx = new AudioContext({ sampleRate: 16000 });
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([worklet], { type: "text/javascript" })));
  node = new AudioWorkletNode(ctx, "cap");
  node.port.onmessage = (e) => {
    const now = performance.now();
    if (recording) { if (!firstSampleAt && e.data.some((v) => Math.abs(v) > 0.05)) firstSampleAt = now; chunks.push(e.data); }
    else { ring.push(e.data); if (ring.length > 40) ring.shift(); }
  };
  ctx.createMediaStreamSource(stream).connect(node);
}
function close() { stream?.getTracks().forEach((t) => t.stop()); ctx?.close(); ctx = stream = undefined; ring = []; }
window.startRec = async (mode) => {
  startedAt = performance.now(); firstSampleAt = 0; chunks = [];
  if (mode === "cold") await open();
  if (mode === "warm") { chunks = ring.slice(-19); ring = []; if (chunks.length) firstSampleAt = startedAt - chunks.length * 8; }
  recording = true;
};
window.stopRec = async (mode) => {
  recording = false;
  const samples = chunks.reduce((n, c) => n + c.length, 0);
  if (mode === "cold") close();
  return { latencyMs: firstSampleAt ? firstSampleAt - startedAt : null, samples };
};
window.warm = open;
window.permState = async () => (await navigator.permissions.query({ name: "microphone" })).state;
</script>` }));
await rec.goto(`${RECORDER}/`);
rec.on("crash", () => console.error("recorder crashed")); rec.on("close", () => console.error("recorder closed")); browser.on("disconnected", () => console.error("browser disconnected"));
const pages = context.pages().length;
if (!process.argv.includes("--no-front")) await site.bringToFront();
const sitePerm = await site.evaluate(async () => (await navigator.permissions.query({ name: "microphone" })).state);
const siteGum = await site.evaluate(() => navigator.mediaDevices?.getUserMedia({ audio: true }).then(() => "granted", (e) => e.name)).catch((e) => String(e));
const recPerm = await rec.evaluate(() => window.permState());

async function measure(mode) {
  const out = [];
  if (mode === "warm") await rec.evaluate(() => window.warm());
  for (let i = 0; i < runs; i++) {
    const t0 = Date.now();
    await rec.evaluate((m) => window.startRec(m), mode);
    const cmdMs = Date.now() - t0;
    await new Promise((r) => setTimeout(r, 600));
    const r = await rec.evaluate((m) => window.stopRec(m), mode);
    out.push({ ...r, cmdMs }); console.error(mode, i, r.latencyMs);
    await new Promise((r) => setTimeout(r, 150));
  }
  const lat = out.map((o) => o.latencyMs ?? Infinity).sort((a, b) => a - b);
  const q = (p) => lat[Math.min(lat.length - 1, Math.floor(p * lat.length))];
  return { mode, runs, p50: q(0.5), p95: q(0.95), max: lat.at(-1), failures: out.filter((o) => o.latencyMs === null).length, minSamples: Math.min(...out.map((o) => o.samples)) };
}
const cold = await measure("cold");
const warm = await measure("warm");
console.log(JSON.stringify({ browser: browser.version(), headed, pagesOpen: pages, sitePerm, siteGum, recPerm, cold, warm }, null, 2));
await browser.close();

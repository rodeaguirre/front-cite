/**
 * The microphone lives in a page owned by the tool, on its own origin, and is
 * granted to that origin only. The reviewed site never receives microphone
 * permission. The page captures 16 kHz mono PCM so local transcription needs
 * no conversion step.
 */
export const RECORDER_ORIGIN = "http://recorder.frontend-cite.localhost";
export const RECORDER_URL = `${RECORDER_ORIGIN}/`;
export const SAMPLE_RATE = 16000;
export const MAX_RECORDING_SECONDS = 180;

export function recorderHtml(title = "Frontend Cite · microphone"): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; worker-src blob:">
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#27272a;background:#fafafa}b{color:#16a34a}</style></head>
<body><h1 style="font-size:16px">Frontend Cite</h1>
<p>This tab holds the microphone for your citations. The site you review never gets microphone access.</p>
<p>Status: <b id="s">idle</b></p>
<script>
"use strict";
const RATE = ${SAMPLE_RATE}, MAX = ${MAX_RECORDING_SECONDS} * ${SAMPLE_RATE}, PREROLL = Math.round(0.25 * ${SAMPLE_RATE});
const WORKLET = 'registerProcessor("fc-capture", class extends AudioWorkletProcessor { process(i) { const c = i[0] && i[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; } });';
let ctx = null, stream = null, node = null, recording = false, chunks = [], total = 0, ring = [], ringLen = 0, startedAt = 0, firstAt = 0;
const status = (t) => { document.getElementById("s").textContent = t; };
async function open() {
  if (ctx) return;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  ctx = new AudioContext({ sampleRate: RATE });
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" })));
  node = new AudioWorkletNode(ctx, "fc-capture");
  node.port.onmessage = (e) => {
    const d = e.data;
    if (recording) {
      if (!firstAt) firstAt = performance.now();
      if (total < MAX) { chunks.push(d); total += d.length; }
    } else {
      ring.push(d); ringLen += d.length;
      while (ringLen - ring[0].length >= PREROLL) ringLen -= ring.shift().length;
    }
  };
  ctx.createMediaStreamSource(stream).connect(node);
}
function close() {
  if (stream) stream.getTracks().forEach((t) => t.stop());
  if (ctx) ctx.close();
  ctx = stream = node = null; ring = []; ringLen = 0; recording = false;
  status("idle");
}
function toBase64(samples) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) { const s = Math.max(-1, Math.min(1, samples[i])); pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
  const bytes = new Uint8Array(pcm.buffer); let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const api = {
  async start(mode) {
    startedAt = performance.now(); firstAt = 0; chunks = []; total = 0;
    try { await open(); } catch (e) { status("unavailable"); return { ok: false, error: String(e && e.name || e) }; }
    if (mode === "warm" && ring.length) { chunks = ring; total = ringLen; ring = []; ringLen = 0; firstAt = startedAt; }
    recording = true; status("recording");
    return { ok: true, openMs: performance.now() - startedAt };
  },
  async stop(mode) {
    if (!recording) return { ok: false, error: "not-recording" };
    recording = false;
    const all = new Float32Array(total); let o = 0;
    for (const c of chunks) { all.set(c.subarray(0, Math.min(c.length, total - o)), o); o += c.length; if (o >= total) break; }
    chunks = []; total = 0;
    const startLatencyMs = firstAt ? Math.max(0, firstAt - startedAt) : null;
    if (mode !== "warm") close(); else status("ready");
    return { ok: true, sampleRate: RATE, samples: all.length, startLatencyMs, pcm16Base64: toBase64(all) };
  },
  cancel(mode) { recording = false; chunks = []; total = 0; if (mode !== "warm") close(); else status("ready"); return { ok: true }; },
  async warm() { try { await open(); status("ready"); return { ok: true }; } catch (e) { status("unavailable"); return { ok: false, error: String(e && e.name || e) }; } },
  release() { close(); return { ok: true }; },
  async permission() { try { return (await navigator.permissions.query({ name: "microphone" })).state; } catch { return "unknown"; } },
};
Object.freeze(api);
Object.defineProperty(window, "frontendCiteRecorder", { value: api });
</script></body></html>`;
}

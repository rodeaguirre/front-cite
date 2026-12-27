// Spike 3: end-to-end timings of real gestures through the engine.
// Measures screenshot time, microphone start (key press -> recording) and
// first-audio latency for cold and warm modes. Usage: node spikes/03-gesture-latency.mjs [--headed] [--runs 20]
import { startSession, hold, settled, center, sleep } from "../tests/e2e/helpers.mjs";

const runs = Number(process.argv[process.argv.indexOf("--runs") + 1]) || 20;
if (process.argv.includes("--headed")) process.env.FC_HEADED = "1";
const q = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const summary = (a) => ({ n: a.length, p50: q(a, 0.5), p95: q(a, 0.95), max: Math.max(...a) });
const results = {};
for (const micMode of ["cold", "warm"]) {
  const s = await startSession({ micMode });
  try {
    const targets = ["[data-testid=add-client]", "th", "[data-testid=state-filter]", "h1"];
    for (let i = 0; i < runs; i++) {
      await s.page.mouse.move(...(await center(s.page, targets[i % targets.length])));
      await hold(s.page, "Space", 600);
      await settled(s.engine);
      await sleep(100);
    }
    results[micMode] = {
      screenshotMs: summary(s.engine.metrics.screenshotMs),
      pressToRecordingMs: summary(s.engine.metrics.micStartMs),
      audioStartLatencyMs: summary(s.engine.metrics.audioStartLatencyMs),
      citations: (await s.store.listCitations()).length,
    };
  } finally {
    await s.close();
  }
}
console.log(JSON.stringify({ headed: !!process.env.FC_HEADED, runs, platform: process.platform, results }, null, 2));

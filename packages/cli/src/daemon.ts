import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, localIsoTimestamp, readJson, SessionStore } from "@frontend-cite/core";
import type { Channel } from "@frontend-cite/browser-playwright";
import { NoTranscription, WhisperCppProvider, type TranscriptionProvider } from "@frontend-cite/voice";
import { Engine } from "./engine.js";
import { endpointFor, newToken, serve } from "./ipc.js";
import { launchFile, logFile, removeSecrets, tokenFile, writeRuntime } from "./runtime.js";
import type { Config } from "./config.js";
import { defaultModelPath } from "./config.js";

export interface LaunchSpec {
  url: string;
  allowedOrigins: string[];
  channel: Channel;
  executablePath: string | null;
  profileDir: string | null;
  holdMs: number;
  micMode: "cold" | "warm";
  lang: "es" | "en" | null;
  maskSelectors: string[];
  transcription: Config["transcription"];
  /** Test-only: run without a window and feed this WAV as the microphone. */
  test?: { headless: boolean; fakeAudioWav: string | null };
}

export function transcriberFor(t: Config["transcription"], home?: string): TranscriptionProvider {
  if (t.provider === "none") return new NoTranscription();
  return new WhisperCppProvider({
    bin: t.bin ?? undefined,
    model: t.model ?? defaultModelPath(home),
    language: t.language,
    threads: t.threads ?? undefined,
  });
}

/** Body of the detached session process. It outlives the command (and the agent turn) that started it. */
export async function runDaemon(sessionId: string, root?: string): Promise<number> {
  const store = await SessionStore.open(sessionId, root);
  const dir = store.dir;
  const log = (line: string) => {
    try {
      appendFileSync(logFile(dir), `${line}\n`);
    } catch {
      /* logging must never stop the session */
    }
  };
  const startedAt = localIsoTimestamp();
  const endpoint = endpointFor(sessionId, dir);
  await writeRuntime(dir, { pid: process.pid, endpoint, state: "starting", error: null, startedAt });
  let spec: LaunchSpec;
  try {
    spec = await readJson<LaunchSpec>(launchFile(dir));
  } finally {
    // The raw start URL may carry query values; it is not kept on disk.
    await removeSecrets(dir).catch(() => undefined);
  }
  const token = newToken();
  await atomicWrite(tokenFile(dir), token);

  const extraArgs = spec.test?.fakeAudioWav
    ? ["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${spec.test.fakeAudioWav}`]
    : [];
  const engine = new Engine(store, {
    browser: {
      channel: spec.channel,
      executablePath: spec.executablePath ?? undefined,
      userDataDir: spec.profileDir ?? undefined,
      headless: spec.test?.headless ?? false,
      extraArgs,
    },
    startUrl: spec.url,
    allowedOrigins: spec.allowedOrigins,
    holdMs: spec.holdMs,
    micMode: spec.micMode,
    lang: spec.lang ?? undefined,
    maskSelectors: spec.maskSelectors,
    transcriber: transcriberFor(spec.transcription),
    log,
  });

  let stopping: Promise<unknown> | null = null;
  let server: Awaited<ReturnType<typeof serve>> | null = null;
  const stop = (waitMs: number) => {
    stopping ??= (async () => {
      const result = await engine.finish(waitMs);
      await writeRuntime(dir, { pid: process.pid, endpoint, state: "stopped", error: null, startedAt });
      await removeSecrets(dir);
      log(`session finished: ${JSON.stringify(result)}; metrics ${JSON.stringify(engine.metrics)}`);
      setTimeout(() => {
        server?.close();
        process.exit(0);
      }, 200);
      return result;
    })();
    return stopping;
  };

  server = await serve(endpoint, token, async (cmd, args) => {
    switch (cmd) {
      case "ping":
        return { pid: process.pid };
      case "status":
        return { ...engine.status, metrics: engine.metrics };
      case "finish":
        return stop(typeof args.waitMs === "number" ? Math.min(Math.max(args.waitMs, 0), 600_000) : 30_000);
      case "edit": {
        if (typeof args.id !== "string" || typeof args.text !== "string") throw new Error("edit needs id and text");
        await engine.editTranscript(args.id, args.text);
        return { id: args.id };
      }
      default:
        throw new Error(`unknown command: ${cmd}`);
    }
  });

  engine.onDisconnected = () => void stop(30_000);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => void stop(5_000));

  try {
    await engine.start();
  } catch (err) {
    const message = (err as Error).message.split("\n")[0] ?? "launch failed";
    log(`launch failed: ${(err as Error).stack}`);
    await writeRuntime(dir, { pid: process.pid, endpoint, state: "failed", error: message, startedAt });
    await store.update({ state: "closed", closedAt: localIsoTimestamp() });
    await removeSecrets(dir);
    server.close();
    return 1;
  }
  await writeRuntime(dir, { pid: process.pid, endpoint, state: "ready", error: null, startedAt });
  log(`session ready on ${spec.allowedOrigins.join(", ")}`);
  return new Promise<number>(() => undefined);
}

export function daemonLogPath(dir: string): string {
  return join(dir, "daemon.log");
}

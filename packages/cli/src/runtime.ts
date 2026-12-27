import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { atomicWriteJson, readJson, SessionStore, type SessionInfo } from "@frontend-cite/core";
import { request } from "./ipc.js";

export interface RuntimeInfo {
  pid: number;
  endpoint: string;
  state: "starting" | "ready" | "failed" | "stopped";
  error: string | null;
  startedAt: string;
}

export const runtimeFile = (dir: string) => join(dir, "runtime.json");
export const tokenFile = (dir: string) => join(dir, "control.token");
export const launchFile = (dir: string) => join(dir, "launch.json");
export const logFile = (dir: string) => join(dir, "daemon.log");

export async function writeRuntime(dir: string, info: RuntimeInfo): Promise<void> {
  await atomicWriteJson(runtimeFile(dir), info);
}

export async function readRuntime(dir: string): Promise<RuntimeInfo | null> {
  try {
    return await readJson<RuntimeInfo>(runtimeFile(dir));
  } catch {
    return null;
  }
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export interface LiveSession {
  store: SessionStore;
  runtime: RuntimeInfo | null;
  running: boolean;
}

/** Opens a session and reconciles its state: an "active" session whose daemon is gone is marked "crashed". */
export async function openSession(sessionId: string, root?: string): Promise<LiveSession> {
  const store = await SessionStore.open(sessionId, root);
  const runtime = await readRuntime(store.dir);
  const running = !!runtime && runtime.state !== "stopped" && runtime.state !== "failed" && isAlive(runtime.pid);
  if (store.session.state === "active" && !running) {
    const starting = runtime?.state === "starting" && runtime && isAlive(runtime.pid);
    if (!starting) await store.update({ state: "crashed" as SessionInfo["state"] });
  }
  return { store, runtime, running };
}

export async function callDaemon<T>(live: LiveSession, cmd: string, args: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
  if (!live.running || !live.runtime) throw new Error(`session ${live.store.sessionId} is not running`);
  const token = (await readFile(tokenFile(live.store.dir), "utf8")).trim();
  return request<T>(live.runtime.endpoint, token, cmd, args, timeoutMs);
}

export async function removeSecrets(dir: string): Promise<void> {
  await rm(tokenFile(dir), { force: true });
  await rm(launchFile(dir), { force: true });
}

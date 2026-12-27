import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { dataHome, modelsDir } from "@frontend-cite/core";
import type { Channel } from "@frontend-cite/browser-playwright";

export interface Config {
  browser: { channel: Channel | "auto"; executablePath: string | null };
  holdMs: number;
  micMode: "cold" | "warm";
  lang: "es" | "en" | null;
  maskSelectors: string[];
  transcription: {
    provider: "whisper.cpp" | "none";
    bin: string | null;
    model: string | null;
    language: string;
    threads: number | null;
  };
}

export const DEFAULT_CONFIG: Config = {
  browser: { channel: "auto", executablePath: null },
  holdMs: 250,
  micMode: "cold",
  lang: null,
  maskSelectors: [],
  transcription: { provider: "whisper.cpp", bin: null, model: null, language: "auto", threads: null },
};

export function configPath(home = dataHome()): string {
  return join(home, "config.json");
}

/** Reads the optional per-user config. Unknown keys are ignored; wrong types fall back to defaults. */
export async function loadConfig(home = dataHome()): Promise<Config> {
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(await readFile(configPath(home), "utf8")) as Record<string, unknown>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`Cannot read ${configPath(home)}: ${(err as Error).message}`);
  }
  const c = structuredClone(DEFAULT_CONFIG);
  const b = (raw.browser ?? {}) as Record<string, unknown>;
  if (["auto", "msedge", "chrome", "chromium"].includes(b.channel as string)) c.browser.channel = b.channel as Config["browser"]["channel"];
  if (typeof b.executablePath === "string") c.browser.executablePath = b.executablePath;
  if (typeof raw.holdMs === "number" && raw.holdMs >= 120 && raw.holdMs <= 1000) c.holdMs = raw.holdMs;
  if (raw.micMode === "warm" || raw.micMode === "cold") c.micMode = raw.micMode;
  if (raw.lang === "es" || raw.lang === "en") c.lang = raw.lang;
  if (Array.isArray(raw.maskSelectors)) c.maskSelectors = raw.maskSelectors.filter((s): s is string => typeof s === "string" && s.length < 300);
  const t = (raw.transcription ?? {}) as Record<string, unknown>;
  if (t.provider === "none" || t.provider === "whisper.cpp") c.transcription.provider = t.provider;
  if (typeof t.bin === "string") c.transcription.bin = t.bin;
  if (typeof t.model === "string") c.transcription.model = t.model;
  if (typeof t.language === "string" && /^(auto|[a-z]{2})$/.test(t.language)) c.transcription.language = t.language;
  if (typeof t.threads === "number" && t.threads > 0 && t.threads <= 64) c.transcription.threads = t.threads;
  return c;
}

export function defaultModelPath(home = dataHome()): string {
  return join(modelsDir(home), "ggml-base.bin");
}

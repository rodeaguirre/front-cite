import { access, constants, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { dataHome, sessionsDir } from "@frontend-cite/core";
import { defaultChannel, findChannel, type Channel } from "@frontend-cite/browser-playwright";
import { findOnPath } from "@frontend-cite/voice";
import { configPath, defaultModelPath, loadConfig } from "./config.js";

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
  fix?: string;
}

export const MODEL_INFO = {
  file: "ggml-base.bin",
  sizeMb: 148,
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
  purpose: "local speech-to-text (multilingual, includes Spanish and English)",
};

export async function runDoctor(home = dataHome()): Promise<Check[]> {
  const checks: Check[] = [];
  const major = Number(process.versions.node.split(".")[0]);
  checks.push({ name: "node", ok: major >= 22, detail: `Node.js ${process.versions.node}`, fix: major >= 22 ? undefined : "Install Node.js 22 or newer." });

  try {
    const require = createRequire(import.meta.url);
    const pkg = require("playwright-core/package.json") as { version: string };
    checks.push({ name: "playwright-core", ok: true, detail: `playwright-core ${pkg.version} (no bundled browser download)` });
  } catch {
    checks.push({ name: "playwright-core", ok: false, detail: "not installed", fix: "Reinstall frontend-cite." });
  }

  let config;
  try {
    config = await loadConfig(home);
    checks.push({ name: "config", ok: true, detail: `${configPath(home)} (optional)` });
  } catch (err) {
    checks.push({ name: "config", ok: false, detail: (err as Error).message, fix: "Fix or delete the config file." });
    config = await loadConfig("/nonexistent-frontend-cite-home");
  }

  const wanted = config.browser.channel;
  const channel: Channel | null = wanted === "auto" ? await defaultChannel() : wanted;
  const path = config.browser.executablePath ?? (channel ? await findChannel(channel) : null);
  checks.push({
    name: "browser",
    ok: !!path || channel === "chromium",
    detail: path ? `${channel ?? "custom"}: ${path}` : "no Edge or Chrome found",
    fix: path ? undefined : "Install Microsoft Edge or Google Chrome, or set browser.executablePath in the config file.",
  });

  try {
    await mkdir(sessionsDir(home), { recursive: true, mode: 0o700 });
    const probe = join(home, ".write-test");
    await writeFile(probe, "ok");
    await rm(probe);
    checks.push({ name: "data", ok: true, detail: `sessions are stored in ${sessionsDir(home)}` });
  } catch (err) {
    checks.push({ name: "data", ok: false, detail: (err as Error).message, fix: "Set FRONTEND_CITE_HOME to a writable folder." });
  }

  if (config.transcription.provider === "none") {
    checks.push({ name: "transcription", ok: true, detail: "disabled: notes are typed in the panel (Alt+R)" });
  } else {
    const bin = config.transcription.bin ?? (await findOnPath(["whisper-cli", "whisper-cpp", "whisper"]));
    checks.push({
      name: "whisper.cpp",
      ok: !!bin,
      detail: bin ? bin : "whisper-cli not found",
      fix: bin ? undefined : "Optional. Run `frontend-cite setup-transcription` (asks before downloading), or install whisper.cpp yourself and set transcription.bin. Without it, citations keep their audio and you can type the note.",
    });
    const model = config.transcription.model ?? defaultModelPath(home);
    let size = 0;
    try {
      await access(model, constants.R_OK);
      size = (await stat(model)).size;
    } catch {
      /* missing */
    }
    checks.push({
      name: "model",
      ok: size > 0,
      detail: size ? `${model} (${Math.round(size / 1e6)} MB)` : `not found at ${model}`,
      fix: size
        ? undefined
        : `Optional. Run \`frontend-cite setup-transcription\`, or download ${MODEL_INFO.file} (~${MODEL_INFO.sizeMb} MB, ${MODEL_INFO.purpose}) from ${MODEL_INFO.url} and save it as ${model}. Nothing is downloaded automatically.`,
    });
  }
  checks.push({ name: "microphone", ok: true, detail: "not tested; run `frontend-cite doctor --mic` to open a short recording test" });
  return checks;
}

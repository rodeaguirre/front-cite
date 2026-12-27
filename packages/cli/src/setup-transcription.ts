import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { atomicWriteJson, dataHome, modelsDir } from "@frontend-cite/core";
import { configPath } from "./config.js";

/**
 * Pinned downloads for local transcription. Each file is checked against its
 * SHA-256 before use; nothing is downloaded without --yes.
 */
export interface Download {
  what: string;
  url: string;
  sizeBytes: number;
  sha256: string;
  license: string;
}

export const WHISPER_MODEL: Download = {
  what: "Whisper base model (multilingual: Spanish, English and more)",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
  sizeBytes: 147_951_465,
  sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
  license: "MIT",
};

const WHISPER_BINARIES: Record<string, Download> = {
  "win32-x64": {
    what: "whisper.cpp b5907, Windows x64 CPU build",
    url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
    sizeBytes: 9_200_000,
    sha256: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
    license: "MIT",
  },
};

export function transcriptionPlan(home = dataHome()) {
  const binary = WHISPER_BINARIES[`${process.platform}-${process.arch}`] ?? null;
  return {
    binary,
    model: WHISPER_MODEL,
    destination: join(home, "transcription"),
    modelPath: join(modelsDir(home), "ggml-base.bin"),
    totalMb: Math.round(((binary?.sizeBytes ?? 0) + WHISPER_MODEL.sizeBytes) / 1e6),
    manual: binary
      ? null
      : "No prebuilt whisper.cpp for this platform: install it with your package manager (for example `brew install whisper-cpp`) and run setup-transcription again to fetch only the model.",
  };
}

async function download(d: Download, dest: string, log: (s: string) => void): Promise<void> {
  const tmp = `${dest}.part`;
  log(`Downloading ${d.what} (${Math.round(d.sizeBytes / 1e6)} MB) from ${new URL(d.url).host}…`);
  const res = await fetch(d.url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status} for ${d.url}`);
  const hash = createHash("sha256");
  const body = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>);
  body.on("data", (chunk: Buffer) => hash.update(chunk));
  await pipeline(body, createWriteStream(tmp, { mode: 0o600 }));
  const digest = hash.digest("hex");
  if (digest !== d.sha256) {
    await rm(tmp, { force: true });
    throw new Error(`checksum mismatch for ${d.url}: expected ${d.sha256}, got ${digest}. Nothing was installed.`);
  }
  await rename(tmp, dest);
}

async function findFile(dir: string, names: string[]): Promise<string | null> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = await findFile(p, names);
      if (found) return found;
    } else if (names.includes(entry.name.toLowerCase())) return p;
  }
  return null;
}

function extractZip(zip: string, dest: string): Promise<void> {
  // Windows 10+ ships bsdtar as tar.exe, which reads zip files. No shell is involved.
  return new Promise((resolve, reject) => {
    // Use Windows' own bsdtar by full path: a GNU tar earlier on PATH (Git for Windows) cannot read zip files.
    const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
    const child = spawn(tar, ["-xf", zip, "-C", dest], { shell: false, windowsHide: true, stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`could not extract ${zip} (tar exited ${code})`))));
  });
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/** Downloads, verifies and configures whisper.cpp and the base model. */
export async function setupTranscription(home: string, log: (s: string) => void): Promise<{ bin: string | null; model: string }> {
  const plan = transcriptionPlan(home);
  let bin: string | null = null;
  if (plan.binary) {
    await mkdir(plan.destination, { recursive: true, mode: 0o700 });
    const zip = join(plan.destination, "whisper-bin.zip");
    await download(plan.binary, zip, log);
    const extractDir = join(plan.destination, "whisper.cpp");
    await rm(extractDir, { recursive: true, force: true });
    await mkdir(extractDir, { recursive: true });
    await extractZip(zip, extractDir);
    await rm(zip, { force: true });
    bin = await findFile(extractDir, ["whisper-cli.exe", "whisper-cli"]);
    if (!bin) throw new Error("whisper-cli was not found in the downloaded archive");
  }
  await mkdir(modelsDir(home), { recursive: true, mode: 0o700 });
  if (!(await exists(plan.modelPath))) await download(plan.model, plan.modelPath, log);
  else log(`Model already present: ${plan.modelPath}`);

  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(await readFile(configPath(home), "utf8")) as Record<string, unknown>;
  } catch {
    /* new config */
  }
  const t = (raw.transcription ?? {}) as Record<string, unknown>;
  raw.transcription = { ...t, provider: "whisper.cpp", model: plan.modelPath, ...(bin ? { bin } : {}) };
  await atomicWriteJson(configPath(home), raw);
  return { bin, model: plan.modelPath };
}

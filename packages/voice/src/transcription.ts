import { spawn } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";

export interface TranscriptionResult {
  text: string | null;
  language: string | null;
}

export interface TranscriptionProvider {
  readonly name: string;
  available(): Promise<{ ok: boolean; reason: string | null }>;
  transcribe(wavPath: string): Promise<TranscriptionResult>;
}

export interface WhisperCppOptions {
  /** Path to whisper.cpp's CLI binary (whisper-cli). Looked up on PATH when omitted. */
  bin?: string;
  /** Path to a ggml model file. */
  model: string;
  /** ISO code ("es", "en") or "auto". */
  language?: string;
  threads?: number;
  timeoutMs?: number;
}

async function isFile(path: string): Promise<boolean> {
  try {
    await access(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export async function findOnPath(names: string[], env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const dirs = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const dir of dirs) {
    for (const name of names) {
      for (const ext of exts) {
        const candidate = join(dir, name + ext);
        if (await isFile(candidate)) return candidate;
      }
    }
  }
  return null;
}

/** Local transcription with whisper.cpp. Runs a binary with an argument array: no shell, no network. */
export class WhisperCppProvider implements TranscriptionProvider {
  readonly name = "whisper.cpp";
  constructor(private readonly opts: WhisperCppOptions) {}

  private async bin(): Promise<string | null> {
    if (this.opts.bin) return (await isFile(this.opts.bin)) ? this.opts.bin : null;
    return findOnPath(["whisper-cli", "whisper-cpp", "whisper"]);
  }

  async available() {
    const bin = await this.bin();
    if (!bin) return { ok: false, reason: "whisper.cpp binary not found (set transcription.bin or add whisper-cli to PATH)" };
    if (!(await isFile(this.opts.model))) return { ok: false, reason: `model not found: ${this.opts.model}` };
    return { ok: true, reason: null };
  }

  async transcribe(wavPath: string): Promise<TranscriptionResult> {
    const bin = await this.bin();
    if (!bin) throw new Error("whisper.cpp binary not found");
    const language = this.opts.language ?? "auto";
    const args = ["-m", this.opts.model, "-f", wavPath, "-l", language, "-nt", "-np"];
    if (this.opts.threads) args.push("-t", String(this.opts.threads));
    const stdout = await run(bin, args, this.opts.timeoutMs ?? 120_000);
    const text = stdout.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
    return { text: text || null, language: language === "auto" ? null : language };
  }
}

/** Used when no local model is configured: evidence is kept and the note can be typed. */
export class NoTranscription implements TranscriptionProvider {
  readonly name = "none";
  async available() {
    return { ok: false, reason: "no transcription provider configured" };
  }
  async transcribe(): Promise<TranscriptionResult> {
    throw new Error("no transcription provider configured");
  }
}

function run(bin: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`transcription timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (d: string) => {
      if (out.length < 1_000_000) out += d;
    });
    child.stderr.setEncoding("utf8").on("data", (d: string) => {
      if (err.length < 8_000) err += d;
    });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`whisper.cpp exited with ${code}: ${err.trim().split("\n").slice(-2).join(" ")}`));
    });
  });
}

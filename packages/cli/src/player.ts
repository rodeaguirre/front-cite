import { spawn, type ChildProcess } from "node:child_process";

/**
 * Plays a WAV file with the operating system's own player. No shell is used,
 * and on Windows the path reaches PowerShell through an environment variable,
 * never inside the command text.
 */
export function playWav(path: string): ChildProcess | null {
  try {
    if (process.platform === "win32") {
      return spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", "(New-Object System.Media.SoundPlayer $env:FRONTEND_CITE_AUDIO).PlaySync()"],
        { shell: false, windowsHide: true, stdio: "ignore", env: { ...process.env, FRONTEND_CITE_AUDIO: path } },
      );
    }
    if (process.platform === "darwin") return spawn("afplay", [path], { shell: false, stdio: "ignore" });
    return spawn("aplay", ["-q", path], { shell: false, stdio: "ignore" });
  } catch {
    return null;
  }
}

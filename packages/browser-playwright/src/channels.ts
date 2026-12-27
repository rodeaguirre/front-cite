import { access, constants } from "node:fs/promises";
import { join } from "node:path";

export type Channel = "msedge" | "chrome" | "chromium";

/** Well-known install locations, used only to report what `doctor` finds. Playwright resolves the real path. */
export function channelCandidates(channel: Channel, platform = process.platform, env = process.env): string[] {
  if (platform === "win32") {
    const roots = [env["PROGRAMFILES(X86)"], env.PROGRAMFILES, env.LOCALAPPDATA].filter(Boolean) as string[];
    const rel = channel === "msedge" ? ["Microsoft", "Edge", "Application", "msedge.exe"] : ["Google", "Chrome", "Application", "chrome.exe"];
    return channel === "chromium" ? [] : roots.map((r) => join(r, ...rel));
  }
  if (platform === "darwin") {
    if (channel === "msedge") return ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"];
    if (channel === "chrome") return ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
    return [];
  }
  if (channel === "msedge") return ["/opt/microsoft/msedge/msedge", "/usr/bin/microsoft-edge"];
  if (channel === "chrome") return ["/opt/google/chrome/chrome", "/usr/bin/google-chrome"];
  return [];
}

export async function findChannel(channel: Channel): Promise<string | null> {
  for (const p of channelCandidates(channel)) {
    try {
      await access(p, constants.X_OK);
      return p;
    } catch {
      /* next */
    }
  }
  return null;
}

/** Prefers a browser already on the machine so nothing has to be downloaded. */
export async function defaultChannel(): Promise<Channel | null> {
  const order: Channel[] = process.platform === "win32" ? ["msedge", "chrome"] : ["chrome", "msedge"];
  for (const c of order) if (await findChannel(c)) return c;
  return null;
}

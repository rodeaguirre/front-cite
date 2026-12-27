import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const COMMON_PORTS = [3000, 3001, 4173, 4200, 5000, 5173, 5174, 8000, 8080, 8081];

/** Probes common local dev-server ports. Only localhost; nothing is started. */
export async function detectServers(ports = COMMON_PORTS, timeoutMs = 700): Promise<string[]> {
  const found = await Promise.all(
    ports.map(async (port) => {
      const url = `http://localhost:${port}/`;
      try {
        const res = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
        await res.body?.cancel();
        return url;
      } catch {
        return null;
      }
    }),
  );
  return found.filter((u): u is string => !!u);
}

/** Reads the project's dev command, to show it to the user. It is never run by this tool. */
export async function knownDevCommand(cwd = process.cwd()): Promise<string | null> {
  try {
    const pkg = JSON.parse(await readFile(join(cwd, "package.json"), "utf8")) as { scripts?: Record<string, string> };
    for (const name of ["dev", "start", "serve", "preview"]) if (pkg.scripts?.[name]) return `npm run ${name}`;
  } catch {
    /* no package.json */
  }
  return null;
}

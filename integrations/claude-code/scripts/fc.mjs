#!/usr/bin/env node
// Resolves a compatible frontend-cite CLI and runs it with the given arguments.
// Arguments are passed to Node directly, never through a shell. Nothing is
// downloaded or installed: without a compatible CLI it explains how to get one
// and exits with code 127.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const COMPATIBLE = /^0\.2\.\d+$/;

function globalEntry() {
  // `npm root -g` takes no user input, so running it through the shell on Windows is safe.
  const r = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["root", "-g"], { encoding: "utf8", windowsHide: true, shell: process.platform === "win32" });
  if (r.status !== 0) return null;
  const entry = join(r.stdout.trim(), "frontend-cite", "bin", "frontend-cite.js");
  return existsSync(entry) ? entry : null;
}

function packageVersion(entry) {
  try {
    return JSON.parse(readFileSync(join(entry, "..", "..", "package.json"), "utf8")).version;
  } catch {
    return null;
  }
}

const entry = process.env.FRONTEND_CITE_BIN && process.env.FRONTEND_CITE_BIN.endsWith(".js") ? process.env.FRONTEND_CITE_BIN : globalEntry();
if (!entry || !existsSync(entry)) {
  console.error(
    [
      "The frontend-cite CLI is not installed.",
      "Install it once (it uses the Edge or Chrome already on this computer; no browser download):",
      "  npm install -g frontend-cite@0.2   (once the package is published)",
      "Or set FRONTEND_CITE_BIN to the path of frontend-cite/bin/frontend-cite.js from a local checkout.",
      "Then check the setup with: frontend-cite doctor",
    ].join("\n"),
  );
  process.exit(127);
}
const version = packageVersion(entry);
if (!version || !COMPATIBLE.test(version)) {
  console.error(`frontend-cite ${version ?? "(unknown version)"} found at ${entry}, but this plugin needs 0.2.x. Update with: npm install -g frontend-cite@0.2`);
  process.exit(126);
}
const r = spawnSync(process.execPath, [entry, ...process.argv.slice(2)], { stdio: "inherit", windowsHide: true });
process.exit(r.status ?? 1);

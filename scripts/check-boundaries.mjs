// Enforces one-way dependencies between packages and keeps agent-specific
// code out of the engine. Run: npm run check:boundaries
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const ALLOWED = {
  core: [],
  overlay: [],
  voice: ["@frontend-cite/core"],
  "browser-playwright": ["@frontend-cite/core", "@frontend-cite/overlay", "@frontend-cite/voice", "playwright-core"],
  cli: ["@frontend-cite/core", "@frontend-cite/overlay", "@frontend-cite/voice", "@frontend-cite/browser-playwright", "playwright-core"],
};
const AGENT_WORDS = /\b(claude|anthropic|openai|codex|copilot)\b/i;
// MCP is an open protocol, served by the CLI only; the engine packages stay unaware of it.
const PROTOCOL_WORDS = /\bmcp\b/i;

async function* files(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (/\.(ts|js|mjs)$/.test(e.name)) yield p;
  }
}

let problems = 0;
for (const [pkg, allowed] of Object.entries(ALLOWED)) {
  for await (const file of files(join("packages", pkg, "src"))) {
    const src = await readFile(file, "utf8");
    for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g)) {
      const spec = m[1];
      if (spec.startsWith(".") || spec.startsWith("node:")) continue;
      const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
      if (!allowed.includes(name)) {
        console.error(`${file}: ${pkg} must not import ${spec}`);
        problems++;
      }
    }
    if (AGENT_WORDS.test(src) || (pkg !== "cli" && PROTOCOL_WORDS.test(src))) {
      console.error(`${file}: agent-specific reference outside integrations/`);
      problems++;
    }
  }
}
if (problems) {
  console.error(`${problems} boundary problem(s)`);
  process.exit(1);
}
console.log("boundaries: ok");

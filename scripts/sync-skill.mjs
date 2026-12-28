// The agent-neutral skill lives in integrations/skill, and the CLI resolver in
// the Claude Code plugin. Each plugin carries a copy, because plugins are
// installed as self-contained folders.
// `node scripts/sync-skill.mjs` writes the copies; `--check` only compares.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

const SHARED = [
  ["integrations/skill/frontend-cite/SKILL.md", ["integrations/claude-code/skills/frontend-cite/SKILL.md", "integrations/codex/skills/frontend-cite/SKILL.md"]],
  ["integrations/claude-code/scripts/fc.mjs", ["integrations/codex/scripts/fc.mjs"]],
];
const check = process.argv.includes("--check");
let stale = 0;
for (const [SOURCE, COPIES] of SHARED) {
const source = await readFile(SOURCE, "utf8");
for (const copy of COPIES) {
  const current = await readFile(copy, "utf8").catch(() => null);
  if (current === source) continue;
  if (check) {
    console.error(`${copy} differs from ${SOURCE}. Run: node scripts/sync-skill.mjs`);
    stale++;
  } else {
    await mkdir(dirname(copy), { recursive: true });
    await writeFile(copy, source);
    console.log(`updated ${copy}`);
  }
}
}
if (stale) process.exit(1);
if (check) console.log("skill copies: ok");

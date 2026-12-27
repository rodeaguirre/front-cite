// Builds a single installable tarball of the CLI with the internal packages
// bundled inside it, so `npm install -g <tarball>` needs only playwright-core
// from the registry. Usage: node scripts/pack-cli.mjs [outDir]
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const out = resolve(process.argv[2] ?? "dist-pack");
const stage = await mkdtemp(join(tmpdir(), "fc-pack-"));
const internal = ["core", "overlay", "voice", "browser-playwright"];

async function copyPackage(src, dest) {
  const pkg = JSON.parse(await readFile(join(src, "package.json"), "utf8"));
  await mkdir(dest, { recursive: true });
  for (const entry of [...(pkg.files ?? []), "package.json", "LICENSE"]) {
    await cp(join(src, entry), join(dest, entry), { recursive: true, force: true }).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
}

try {
  await copyPackage("packages/cli", stage);
  for (const name of internal) {
    const dest = join(stage, "node_modules", "@frontend-cite", name);
    await copyPackage(join("packages", name), dest);
    // npm treats the dependencies of a bundled package as bundled too. Drop them here:
    // the CLI declares playwright-core itself and the internal packages are all bundled.
    const pkg = JSON.parse(await readFile(join(dest, "package.json"), "utf8"));
    delete pkg.dependencies;
    await writeFile(join(dest, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
  }
  await mkdir(out, { recursive: true });
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  // No user input reaches the command line: npm runs `pack` in the staging folder and the file is copied out.
  const file = execSync(`${npm} pack --silent`, { cwd: stage, encoding: "utf8", shell: true }).trim().split("\n").at(-1);
  await cp(join(stage, file), join(out, file));
  console.log(join(out, file));
} finally {
  await rm(stage, { recursive: true, force: true });
}

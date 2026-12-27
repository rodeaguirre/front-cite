import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { startDemoServer } from "../../examples/demo-crm/server.mjs";
import { toneWav } from "../fixtures/make-tone.mjs";
import { startSession, hold, settled, center, CHANNEL } from "./helpers.mjs";

const run = promisify(execFile);
const BIN = "packages/cli/bin/frontend-cite.js";

async function cli(home, args) {
  const { stdout } = await run(process.execPath, [BIN, ...args, "--json"], { env: { ...process.env, FRONTEND_CITE_HOME: home }, timeout: 120_000 });
  return JSON.parse(stdout);
}

async function exists(p) {
  try { await access(p); return true; } catch { return false; }
}

test("CLI: review runs in a background process that outlives the command; finish closes everything", async () => {
  const home = await mkdtemp(join(tmpdir(), "fc-cli-"));
  const server = await startDemoServer(4900 + Math.floor(Math.random() * 90));
  const port = server.address().port;
  const wav = join(home, "tone.wav");
  toneWav(wav, 3);
  try {
    const r = await cli(home, ["review", "--url", `http://localhost:${port}/clientes?estado=activo&token=secret-123`, "--channel", CHANNEL, "--test-headless", "--test-fake-audio", wav]);
    assert.equal(r.ok, true);
    const id = r.sessionId;
    const st = await cli(home, ["status", id]);
    assert.equal(st.running, true, "the session keeps running after the review command exited");
    assert.equal(st.state, "active");
    const dir = join(home, "sessions", id);
    assert.equal(await exists(join(dir, "launch.json")), false, "the raw start URL is not kept on disk");
    const session = JSON.parse(await readFile(join(dir, "session.json"), "utf8"));
    assert.equal(session.startUrl, `http://localhost:${port}/clientes?estado=…&token=…`);
    assert.ok(!JSON.stringify(session).includes("secret-123"));

    const fin = await cli(home, ["finish", id]);
    assert.equal(fin.citations, 0);
    const after = await cli(home, ["status", id]);
    assert.equal(after.running, false);
    assert.equal(after.state, "closed");
    assert.equal(await exists(join(dir, "control.token")), false, "the control token is removed at the end");
    const runtime = JSON.parse(await readFile(join(dir, "runtime.json"), "utf8"));
    assert.equal(runtime.state, "stopped");
    let alive = true;
    for (let i = 0; i < 30 && alive; i++) {
      try { process.kill(runtime.pid, 0); await new Promise((res) => setTimeout(res, 100)); } catch { alive = false; }
    }
    assert.equal(alive, false, "the daemon process exits");
  } finally {
    server.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("CLI: an unexpected stop leaves finished citations and identifies drafts", async () => {
  const home = await mkdtemp(join(tmpdir(), "fc-cli-"));
  const server = await startDemoServer(4990 + Math.floor(Math.random() * 9));
  const wav = join(home, "tone.wav");
  toneWav(wav, 3);
  try {
    const r = await cli(home, ["review", "--url", `http://localhost:${server.address().port}/clientes`, "--channel", CHANNEL, "--test-headless", "--test-fake-audio", wav]);
    const dir = join(home, "sessions", r.sessionId);
    const runtime = JSON.parse(await readFile(join(dir, "runtime.json"), "utf8"));
    process.kill(runtime.pid, "SIGKILL");
    await new Promise((res) => setTimeout(res, 500));
    const st = await cli(home, ["status", r.sessionId]);
    assert.equal(st.state, "crashed");
    assert.equal(st.running, false);
    const fin = await cli(home, ["finish", r.sessionId]);
    assert.deepEqual(fin.drafts, []);
    const del = await run(process.execPath, [BIN, "delete", r.sessionId, "--json"], { env: { ...process.env, FRONTEND_CITE_HOME: home } }).catch((e) => e);
    assert.equal(del.code, 2, "delete needs --yes");
    const gone = await cli(home, ["delete", r.sessionId, "--yes"]);
    assert.equal(gone.ok, true);
    assert.deepEqual(await readdir(join(home, "sessions")), []);
  } finally {
    server.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("export with selection is readable by an independent Python reader and carries no secrets", async () => {
  const s = await startSession();
  try {
    const { page, engine, store, origin } = s;
    await page.goto(`${origin}/configuracion`);
    await page.fill("#api-token", "tok_TEST_should_not_leak");
    await page.fill("#password", "pw_TEST_should_not_leak");
    await page.click("h1"); // leave the field: Space inside a field types a space
    await page.mouse.move(...(await center(page, "[data-testid=save-settings]")));
    await hold(page, "Space", 400);
    // Cite the field while typing in it: Ctrl+Shift+Space works inside editable fields.
    await page.click("#api-token");
    await page.keyboard.down("Control");
    await page.keyboard.down("Shift");
    await hold(page, "Space", 300);
    await page.keyboard.up("Shift");
    await page.keyboard.up("Control");
    assert.equal(await page.inputValue("#api-token"), "tok_TEST_should_not_leak", "the field value is untouched");
    await settled(engine);
    await engine.finish(5000);
    const all = await store.listCitations();
    assert.equal(all.length, 2);
    const outDir = join(s.root, "export");
    const { exportSession } = await import("../../packages/core/dist/index.js");
    const res = await exportSession(store, { outDir, ids: ["FR-002"] });
    const json = await readFile(res.json, "utf8");
    const md = await readFile(res.markdown, "utf8");
    for (const secret of ["tok_TEST_should_not_leak", "pw_TEST_should_not_leak"]) {
      assert.ok(!json.includes(secret) && !md.includes(secret));
      for (const c of all) assert.ok(!JSON.stringify(c).includes(secret));
    }
    const doc = JSON.parse(json);
    assert.deepEqual(doc.citations.map((c) => c.id), ["FR-002"]);
    assert.equal(doc.citations[0].target.accessibleName, "Token de integración");
    const py = process.platform === "win32" ? "python" : "python3";
    const { stdout } = await run(py, ["-I", "examples/read_export.py", res.json]).catch((e) => {
      if (e.code === "ENOENT") return { stdout: "SKIP" };
      throw e;
    });
    if (stdout !== "SKIP") {
      const v = await run(py, ["-I", "tests/fixtures/validate_schema.py", res.json]).then(() => 0, (e) => e.code);
      assert.ok(v === 0 || v === 3, "export must validate against schemas/export.schema.json");
    }
    if (stdout !== "SKIP") assert.match(stdout, /^FR-002\telement\thttp:\/\/localhost:\d+\/configuracion\t/);
  } finally {
    await s.close();
  }
});

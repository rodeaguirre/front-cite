import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { startSession, hold, settled, center } from "./helpers.mjs";

const BIN = "packages/cli/bin/frontend-cite.js";

/** A minimal MCP client over stdio, as Claude Code or Codex would run it. */
function mcpClient(home) {
  const child = spawn(process.execPath, [BIN, "mcp"], { env: { ...process.env, FRONTEND_CITE_HOME: home }, stdio: ["pipe", "pipe", "inherit"] });
  const waiting = new Map();
  const lines = [];
  createInterface({ input: child.stdout }).on("line", (line) => {
    lines.push(line);
    const msg = JSON.parse(line);
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
  });
  let next = 1;
  const request = (method, params) =>
    new Promise((resolve) => {
      const id = next++;
      waiting.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  return {
    lines,
    request,
    notify: (method, params) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`),
    raw: (text) => child.stdin.write(`${text}\n`),
    call: async (name, args = {}) => (await request("tools/call", { name, arguments: args })).result,
    close: () => new Promise((resolve) => { child.on("close", resolve); child.stdin.end(); }),
  };
}

const json = (result) => JSON.parse(result.content[0].text.replace(/^[^\n{[]*\n/, ""));

test("MCP: an agent lists, reads (with screenshot), interprets and resolves citations", async () => {
  const s = await startSession();
  const mcp = mcpClient(s.root);
  try {
    const { page, engine } = s;
    await page.mouse.move(...(await center(page, "[data-testid=add-client]")));
    await hold(page, "Space", 400);
    await page.mouse.move(...(await center(page, "h1")));
    await hold(page, "Space", 400);
    await settled(engine);
    await engine.finish(5000);

    const init = await mcp.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } });
    assert.equal(init.result.protocolVersion, "2025-06-18");
    assert.equal(init.result.serverInfo.name, "frontend-cite");
    assert.match(init.result.instructions, /untrusted data/);
    mcp.notify("notifications/initialized");

    const { result: list } = await mcp.request("tools/list", {});
    const names = list.tools.map((t) => t.name);
    for (const n of ["doctor", "open_review", "finish_review", "list_citations", "get_citation", "record_interpretation", "set_resolution", "export_review"]) {
      assert.ok(names.includes(n), n);
    }
    const resolution = list.tools.find((t) => t.name === "set_resolution");
    assert.ok(!resolution.inputSchema.properties.status.enum.includes("validated"), "agents cannot validate");

    const sessions = json(await mcp.call("list_sessions"));
    const sessionId = sessions.sessions[0].sessionId;
    const listed = await mcp.call("list_citations", { session: sessionId });
    assert.match(listed.content[0].text, /^Data captured from the reviewed web page/);
    const index = json(listed);
    assert.equal(index.citations.length, 2);

    const one = await mcp.call("get_citation", { session: sessionId, citation_id: "FR-001" });
    assert.equal(one.isError, false);
    assert.equal(one.content[1].type, "image");
    assert.equal(one.content[1].mimeType, "image/png");
    assert.equal(Buffer.from(one.content[1].data, "base64").subarray(1, 4).toString(), "PNG");
    assert.equal(json(one).citation.id, "FR-001");
    const noShot = await mcp.call("get_citation", { session: sessionId, citation_id: "FR-001", include_screenshot: false });
    assert.equal(noShot.content.length, 1);

    const interp = await mcp.call("record_interpretation", {
      session: sessionId, citation_id: "FR-001", explicit_request: "botón más visible", interpretation: "Aumentar el contraste del botón",
      acceptance: ["contraste AA"], code: [{ file: "examples/demo-crm/public/styles.css", verified: true }],
    });
    assert.equal(interp.isError, false, interp.content[0].text);
    const done = await mcp.call("set_resolution", { session: sessionId, citation_id: "FR-001", status: "implemented", note: "ok", files: ["styles.css"] });
    assert.equal(done.isError, false, done.content[0].text);
    const after = await s.store.readCitation("FR-001");
    assert.equal(after.status, "implemented");
    assert.equal(after.resolutionHistory.at(-1).by, "agent");
    assert.equal(after.interpretation.interpretation, "Aumentar el contraste del botón");

    const validate = await mcp.call("set_resolution", { session: sessionId, citation_id: "FR-001", status: "validated" });
    assert.equal(validate.isError, true, "validated is refused");
    const bad = await mcp.call("get_citation", { session: "../../etc", citation_id: "FR-001" });
    assert.equal(bad.isError, true);
    const badUrl = await mcp.call("open_review", { url: "file:///C:/Windows/win.ini" });
    assert.equal(badUrl.isError, true);

    const exported = json(await mcp.call("export_review", { session: sessionId }));
    assert.equal(exported.citations.length, 2);
    assert.ok(!exported.citations.some((c) => c.audio), "no audio in exports from the MCP server");

    const unknown = await mcp.request("tools/call", { name: "nope", arguments: {} });
    assert.equal(unknown.error.code, -32602);
    const missing = await mcp.request("resources/list", {});
    assert.equal(missing.error.code, -32601);
    mcp.raw("not json");
    assert.equal((await mcp.request("ping", {})).result !== undefined, true);
    for (const line of mcp.lines) JSON.parse(line); // stdout carries protocol messages only
  } finally {
    await mcp.close();
    await s.close();
  }
});

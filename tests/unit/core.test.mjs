import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SessionStore, newCitation, validateCitation, exportSession, parseOverlayMessage,
  sanitizeQuery, sanitizeUrl, cleanText, newSessionId, isSessionId, localIsoTimestamp,
} from "../../packages/core/dist/index.js";

const page = {
  origin: "http://localhost:4173", path: "/clientes", querySanitized: "?estado=…", title: "Demo",
  viewportCssPx: [1440, 900], scrollCssPx: [0, 320], devicePixelRatio: 2, visualViewport: null, appVersion: null,
};

async function tempRoot() {
  return mkdtemp(join(tmpdir(), "fc-test-"));
}

test("session ids and timestamps", () => {
  const id = newSessionId(new Date("2026-12-26T12:00:00Z"));
  assert.ok(isSessionId(id), id);
  assert.match(localIsoTimestamp(), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
});

test("sanitizers drop query values, fragments and control characters", () => {
  assert.equal(sanitizeQuery("?estado=activo&token=abc&estado=x"), "?estado=…&token=…");
  assert.equal(sanitizeQuery(""), null);
  assert.equal(sanitizeUrl("http://user:pw@localhost:3000/a/b?q=secret#frag"), "http://localhost:3000/a/b?q=…");
  assert.equal(cleanText("a\u202Eb\u0000c  d"), "abc d");
  assert.equal(cleanText("x".repeat(300), 10).length, 10);
});

test("store reserves ids, persists citations and releases tapped ids", async () => {
  const root = await tempRoot();
  try {
    const store = await SessionStore.create({ startUrl: "http://localhost:4173/", allowedOrigins: ["http://localhost:4173"], root });
    const a = store.reserveId();
    const b = store.reserveId();
    assert.deepEqual([a, b], ["FR-001", "FR-002"]);
    await store.releaseId(b);
    assert.equal(store.reserveId(), "FR-002");
    const c = newCitation({ sessionId: store.sessionId, id: a, kind: "viewport", page });
    c.captureState = "complete";
    c.evidence.screenshot = await store.writeAsset(`${a}.png`, new Uint8Array([1, 2, 3]));
    await store.writeCitation(c);
    assert.deepEqual(validateCitation(await store.readCitation(a)), []);
    const reopened = await SessionStore.open(store.sessionId, root);
    assert.equal((await reopened.listCitations()).length, 1);
    assert.throws(() => store.assetPath("assets/../../session.json"));
    await assert.rejects(store.writeAsset("../evil.png", new Uint8Array()));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("validation reports structural problems", () => {
  const errors = validateCitation({ schemaVersion: "1.0", kind: "element" });
  assert.ok(errors.length > 3);
  const c = newCitation({ sessionId: "s-20261226-abc123", id: "FR-001", kind: "region", page, region: [1, 2, 3, 4] });
  c.evidence.screenshot = "/etc/passwd";
  assert.ok(validateCitation(c).some((e) => e.includes("screenshot")));
});

test("export honours selection and redaction", async () => {
  const root = await tempRoot();
  try {
    const store = await SessionStore.create({ startUrl: "http://localhost:4173/", allowedOrigins: ["http://localhost:4173"], root });
    for (const kind of ["element", "region"]) {
      const id = store.reserveId();
      const c = newCitation({
        sessionId: store.sessionId, id, kind, page,
        target: kind === "element" ? {
          tagName: "svg", role: null, accessibleName: null, rectCssPx: [1210, 80, 16, 16], locatorCandidates: [],
          pointerCssPx: [1264, 92], styles: {}, precision: "dom", sourceFile: null,
          interactiveAncestor: { tagName: "button", role: "button", accessibleName: "Agregar `cliente`", rectCssPx: [1200, 72, 136, 40], locatorCandidates: ["[data-testid='add-client']"] },
        } : null,
        region: kind === "region" ? [100, 200, 300, 120] : null,
      });
      c.captureState = "complete";
      c.evidence.screenshot = await store.writeAsset(`${id}.png`, new Uint8Array([137, 80, 78, 71]));
      c.evidence.screenshotSizePx = [2880, 1800];
      c.evidence.audio = await store.writeAsset(`${id}.wav`, new Uint8Array([0]));
      c.evidence.transcriptOriginal = kind === "element" ? "Este botón debería ser rojo." : "Quiero ver la fecha del último contacto.";
      await store.writeCitation(c);
    }
    const out = join(root, "export");
    const res = await exportSession(store, { outDir: out, ids: ["FR-002"], includeAudio: false });
    assert.deepEqual(res.citations, ["FR-002"]);
    const doc = JSON.parse(await readFile(res.json, "utf8"));
    assert.equal(doc.citations.length, 1);
    assert.equal(doc.citations[0].evidence.audio, null);
    assert.deepEqual(doc.citations[0].redacted, ["audio"]);
    const svg = await readFile(join(out, "assets/FR-002.annotated.svg"), "utf8");
    assert.match(svg, /<rect x="200" y="400" width="600" height="240"/);
    const md = await readFile(res.markdown, "utf8");
    assert.match(md, /FR-002/);
    assert.doesNotMatch(md, /FR-001/);
    const all = await exportSession(store, { outDir: join(root, "export2"), includeTranscripts: false, includeScreenshots: false });
    const doc2 = JSON.parse(await readFile(all.json, "utf8"));
    assert.equal(doc2.citations.length, 2);
    assert.ok(doc2.citations.every((c) => c.evidence.transcriptOriginal === null && c.evidence.screenshot === null));
    await assert.rejects(exportSession(store, { outDir: join(root, "x"), ids: ["FR-099"] }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("overlay messages are validated and clamped", () => {
  assert.equal(parseOverlayMessage("not json"), null);
  assert.equal(parseOverlayMessage(JSON.stringify({ type: "begin", gid: "x" })), null);
  assert.equal(parseOverlayMessage("x".repeat(70000)), null);
  const ok = parseOverlayMessage(JSON.stringify({
    type: "begin", gid: "abcdef0123", kind: "element", pointerInside: true,
    page: { url: "http://localhost:4173/clientes", title: "t", viewportCssPx: [1440, 900], scrollCssPx: [0, 0], devicePixelRatio: 1.25 },
    target: {
      tagName: "BUTTON", role: "button", accessibleName: "Agregar\u202E cliente", rectCssPx: [1, 2, 3, 4], locatorCandidates: ["#a", 5],
      pointerCssPx: [2, 3], styles: { color: "red", evil: "x" }, interactiveAncestor: null, precision: "dom",
    },
  }));
  assert.equal(ok.type, "begin");
  assert.equal(ok.target.tagName, "button");
  assert.equal(ok.target.accessibleName, "Agregar cliente");
  assert.deepEqual(ok.target.locatorCandidates, ["#a"]);
  assert.deepEqual(ok.target.styles, { color: "red" });
  assert.equal(parseOverlayMessage(JSON.stringify({ type: "region", gid: "abcdef0123", rect: [0, 0, -1, 5] })), null);
  assert.equal(parseOverlayMessage(JSON.stringify({ type: "panel-edit", id: "../x", text: "a" })), null);
});

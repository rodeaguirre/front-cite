import { test } from "node:test";
import assert from "node:assert/strict";
import { startSession, hold, settled, center, sleep, waitFor } from "./helpers.mjs";

test("SPA routes, reload and an external domain: one note per gesture, pause out of scope", async () => {
  const s = await startSession();
  try {
    const { page, engine, store } = s;
    await page.click("a[href='/clientes/005']");
    await page.waitForSelector("h1:has-text('Empresa Demo 005')");
    await page.mouse.move(...(await center(page, "h1")));
    await hold(page, "Space", 400);
    await settled(engine);
    let all = await store.listCitations();
    assert.equal(all.length, 1);
    assert.equal(all[0].page.path, "/clientes/005");

    await page.reload();
    await page.waitForSelector("h1");
    assert.equal(await page.locator("frontend-cite-overlay").count(), 1);
    await page.mouse.move(...(await center(page, "h1")));
    await hold(page, "Space", 400);
    await settled(engine);
    all = await store.listCitations();
    assert.equal(all.length, 2, "exactly one citation per gesture after reload");

    await page.route("https://example.com/**", (r) => r.fulfill({ contentType: "text/html", body: "<h1>external</h1>" }));
    await page.goto("https://example.com/");
    await waitFor(() => engine.status.outOfScope === true);
    await page.waitForSelector('[data-frontend-cite-overlay="off-site"]');
    assert.equal(await page.locator('frontend-cite-overlay:not([data-frontend-cite-overlay="off-site"])').count(), 0, "only the off-site notice outside the allowed origins");
    await page.mouse.move(100, 30);
    await hold(page, "Space", 400);
    await settled(engine);
    assert.equal((await store.listCitations()).length, 2);
    // A page script cannot allow its own origin: it has no access to the binding or the notice.
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyA", altKey: true, shiftKey: true })));
    await sleep(300);
    assert.equal(engine.status.outOfScope, true);

    await page.goBack();
    await page.waitForSelector("h1");
    await waitFor(() => engine.status.outOfScope === false);
  } finally {
    await s.close();
  }
});

test("full navigation during a capture keeps a recoverable draft and no duplicate", async () => {
  const s = await startSession();
  try {
    const { page, engine, store, origin } = s;
    await page.mouse.move(...(await center(page, "th")));
    await page.keyboard.down("Space");
    await sleep(500);
    await page.goto(`${origin}/configuracion`);
    await page.keyboard.up("Space");
    await settled(engine);
    const all = await store.listCitations();
    assert.equal(all.length, 1);
    assert.equal(all[0].captureState, "interrupted");
    assert.ok(all[0].warnings.some((w) => w.startsWith("interrupted-")), all[0].warnings.join());
    assert.ok(all[0].evidence.screenshot);
  } finally {
    await s.close();
  }
});

test("microphone denied: the citation is kept and accepts typed text", async () => {
  const s = await startSession({ fakeAudio: false, extraArgs: ["--deny-permission-prompts"] });
  try {
    const { page, engine, store } = s;
    await engine.reviewBrowser.context.clearPermissions();
    await page.mouse.move(...(await center(page, "[data-testid=add-client]")));
    await hold(page, "Space", 500);
    await settled(engine);
    const [c] = await store.listCitations();
    assert.equal(c.captureState, "complete");
    assert.ok(c.warnings.includes("microphone-unavailable"), c.warnings.join());
    assert.equal(c.evidence.transcription.status, "unavailable");
    assert.equal(c.evidence.audio, null);
    await engine.editTranscript(c.id, "Este botón debería ser rojo.");
    const edited = await store.readCitation(c.id);
    assert.equal(edited.evidence.transcriptEdited, "Este botón debería ser rojo.");
    assert.equal(edited.evidence.transcriptOriginal, null);
  } finally {
    await s.close();
  }
});

test("transcription failure keeps the citation and its audio", async () => {
  const failing = { name: "broken", async available() { return { ok: true, reason: null }; }, async transcribe() { throw new Error("model crashed"); } };
  const s = await startSession({ transcriber: failing });
  try {
    const { page, engine, store } = s;
    await page.mouse.move(...(await center(page, "th")));
    await hold(page, "Space", 500);
    await settled(engine);
    const [c] = await store.listCitations();
    assert.equal(c.captureState, "complete");
    assert.equal(c.evidence.transcription.status, "failed");
    assert.match(c.evidence.transcription.error, /model crashed/);
    assert.ok(c.evidence.audio);
  } finally {
    await s.close();
  }
});

test("panel: Alt+R opens it, edits keep the original, delete and Ctrl+Z restore", async () => {
  const s = await startSession();
  try {
    const { page, engine, store } = s;
    await page.mouse.move(...(await center(page, "th")));
    await hold(page, "Space", 500);
    await settled(engine);
    const [c] = await store.listCitations();
    // The panel lives in a closed shadow root: drive it with the keyboard, as a user would.
    await page.keyboard.press("Alt+r");
    await waitFor(() => page.evaluate(() => document.activeElement?.tagName === "FRONTEND-CITE-OVERLAY"));
    await page.keyboard.press("Control+a");
    await page.keyboard.type("Texto corregido");
    await page.keyboard.press("Tab");
    await waitFor(async () => (await store.readCitation(c.id)).evidence.transcriptEdited === "Texto corregido");
    assert.equal((await store.readCitation(c.id)).evidence.transcriptOriginal, "texto de prueba");
    // The Tab above left the box and landed on ▶ Listen.
    await page.keyboard.press("Tab"); // Go there
    await page.keyboard.press("Tab"); // Delete
    await page.keyboard.press("Enter");
    await waitFor(async () => (await store.listCitations()).length === 0);
    await page.keyboard.press("Control+z");
    await waitFor(async () => (await store.listCitations()).length === 1);
    assert.equal((await store.readCitation(c.id)).evidence.transcriptEdited, "Texto corregido");
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => document.querySelector("#search").value), "", "panel typing must not reach the page");
  } finally {
    await s.close();
  }
});

test("panel: holding Alt+R (key repeat) opens it and leaves it open", async () => {
  const s = await startSession();
  try {
    const { page } = s;
    await page.keyboard.down("Alt");
    await page.keyboard.down("r");
    await waitFor(() => page.evaluate(() => document.activeElement?.tagName === "FRONTEND-CITE-OVERLAY"));
    for (let i = 0; i < 5; i++) await page.keyboard.down("r"); // auto-repeat
    await page.keyboard.up("r");
    await page.keyboard.up("Alt");
    await sleep(300);
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), "FRONTEND-CITE-OVERLAY", "the panel is still open");
    await page.keyboard.press("Alt+r");
    await waitFor(() => page.evaluate(() => document.activeElement?.tagName !== "FRONTEND-CITE-OVERLAY"));
  } finally {
    await s.close();
  }
});

test("Alt+R and Alt+P win over the page's own accesskeys, which come back afterwards", async () => {
  const s = await startSession();
  try {
    const { page, origin } = s;
    await page.route(`${origin}/accesskeys`, (r) =>
      r.fulfill({ contentType: "text/html", body: '<h1>keys</h1><a id=r href="/elsewhere-r" accesskey="r">recent</a><a id=p href="/elsewhere-p" accesskey="P">print</a>' }),
    );
    await page.goto(`${origin}/accesskeys`);
    await page.waitForSelector("frontend-cite-overlay");
    const cdp = await page.context().newCDPSession(page);
    // What Windows sends for Alt+letter: a system key down, then a system character event.
    const altKey = async (code, key, vk) => {
      const base = { code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: 1, isSystemKey: true };
      await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
      await cdp.send("Input.dispatchKeyEvent", { type: "char", ...base, text: key, unmodifiedText: key });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    };
    await altKey("KeyR", "r", 82);
    await sleep(400);
    assert.ok(page.url().endsWith("/accesskeys"), `the page's Alt+R must not navigate (went to ${page.url()})`);
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), "FRONTEND-CITE-OVERLAY", "the panel is open");
    await page.keyboard.press("Escape");
    await altKey("KeyP", "p", 80);
    await sleep(400);
    assert.ok(page.url().endsWith("/accesskeys"), "the page's Alt+P must not run");
    await altKey("KeyP", "p", 80); // resume
    await sleep(100);
    assert.deepEqual(await page.evaluate(() => [r.getAttribute("accesskey"), p.getAttribute("accesskey")]), ["r", "P"], "accesskeys are restored");
  } finally {
    await s.close();
  }
});

/** Reads the panel's text boxes through CDP, which can see into the closed shadow root. */
async function panelBoxes(page) {
  const cdp = await page.context().newCDPSession(page);
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  const out = [];
  const walk = async (n) => {
    if (n.nodeName === "TEXTAREA") {
      const { object } = await cdp.send("DOM.resolveNode", { backendNodeId: n.backendNodeId });
      const { result } = await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: "function(){return [this.value, this.placeholder]}", returnByValue: true });
      out.push(result.value);
    }
    for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) await walk(c);
  };
  await walk(root);
  await cdp.detach();
  return out;
}

test("panel: an open panel shows a transcript as soon as it is ready, without losing typing", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const transcriber = { name: "slow", async available() { return { ok: true, reason: null }; }, async transcribe() { await gate; return { text: "llegó la transcripción", language: "es" }; } };
  const s = await startSession({ transcriber });
  try {
    const { page, engine, store } = s;
    await page.mouse.move(...(await center(page, "th")));
    await hold(page, "Space", 500);
    await page.mouse.move(...(await center(page, "h1")));
    await hold(page, "Space", 500);
    await waitFor(async () => (await store.listCitations()).length === 2);
    await page.keyboard.press("Alt+r");
    await waitFor(async () => (await panelBoxes(page)).length === 2);
    assert.match((await panelBoxes(page))[0][1], /Transcrib/);
    // Type into the first box (still pending) and leave it focused while the transcripts arrive.
    await page.keyboard.type("mi nota");
    release();
    await settled(engine);
    await waitFor(async () => (await panelBoxes(page))[1][0] === "llegó la transcripción");
    assert.equal((await panelBoxes(page))[0][0], "mi nota", "typing in progress is kept");
    await page.keyboard.press("Tab");
    const [first] = await store.listCitations();
    await waitFor(async () => (await store.readCitation(first.id)).evidence.transcriptEdited === "mi nota");
    assert.equal((await store.readCitation(first.id)).evidence.transcriptOriginal, "llegó la transcripción");
  } finally {
    await s.close();
  }
});

test("panel: Go there returns to the page and outlines the cited element", async () => {
  const s = await startSession();
  try {
    const { page, engine, origin } = s;
    await page.goto(`${origin}/clientes?pagina=2`);
    await page.waitForSelector("th");
    await page.mouse.move(...(await center(page, "th")));
    await hold(page, "Space", 500);
    await settled(engine);
    await page.goto(`${origin}/configuracion`);
    await page.waitForSelector("h1");
    await page.keyboard.press("Alt+r");
    await waitFor(() => page.evaluate(() => document.activeElement?.tagName === "FRONTEND-CITE-OVERLAY"));
    await page.keyboard.press("Tab"); // ▶ Listen
    await page.keyboard.press("Tab"); // Go there
    await page.keyboard.press("Enter");
    await waitFor(() => page.url() === `${origin}/clientes?pagina=2`, 15000);
    await waitFor(async () => {
      const cdp = await page.context().newCDPSession(page);
      const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
      let flash = null;
      const walk = (n) => {
        if (n.attributes && n.attributes.includes("flash")) flash = n;
        for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) walk(c);
      };
      walk(root);
      if (!flash) return false;
      const { object } = await cdp.send("DOM.resolveNode", { backendNodeId: flash.backendNodeId });
      const { result } = await cdp.send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: "function(){return this.style.display}", returnByValue: true });
      await cdp.detach();
      return result.value === "block";
    });
  } finally {
    await s.close();
  }
});

test("a reviewed page cannot load the recorder origin that holds the microphone permission", async () => {
  const s = await startSession();
  try {
    const result = await s.page.evaluate(async () => {
      const f = document.createElement("iframe");
      f.src = "http://recorder.frontend-cite.localhost/";
      document.body.append(f);
      await new Promise((r) => setTimeout(r, 800));
      let readable = "blocked";
      try { readable = f.contentDocument?.title ?? "blocked"; } catch { readable = "cross-origin"; }
      return readable;
    });
    assert.notEqual(result, "Frontend Cite · microphone");
    const resp = await s.page.goto("http://recorder.frontend-cite.localhost/").then((r) => r?.status() ?? 0, () => -1);
    assert.notEqual(resp, 200);
  } finally {
    await s.close();
  }
});

test("the user can allow another site during the session without reloading", async () => {
  const s = await startSession();
  try {
    const { page, engine, store } = s;
    await page.route("https://other.example/**", (r) => r.fulfill({ contentType: "text/html", body: "<h1>other site</h1><input id=q>" }));
    await page.goto("https://other.example/hola");
    await page.waitForSelector('[data-frontend-cite-overlay="off-site"]');
    await page.fill("#q", "kept");
    await page.mouse.move(...(await center(page, "h1")));
    await page.keyboard.press("Alt+Shift+A");
    await waitFor(() => engine.status.outOfScope === false);
    await waitFor(async () => (await page.locator('[data-frontend-cite-overlay="off-site"]').count()) === 0);
    assert.equal(await page.inputValue("#q"), "kept", "the page was not reloaded");
    await page.click("h1");
    await page.mouse.move(...(await center(page, "h1")));
    await hold(page, "Space", 400);
    await settled(engine);
    const all = await store.listCitations();
    assert.equal(all.length, 1);
    assert.equal(all[0].page.origin, "https://other.example");
    assert.ok(store.session.allowedOrigins.includes("https://other.example"));
    // Later navigations on that site get the full overlay too.
    await page.goto("https://other.example/otra");
    await page.waitForSelector("h1");
    await waitFor(async () => (await page.locator("frontend-cite-overlay").count()) === 1);
    assert.equal(await page.locator('[data-frontend-cite-overlay="off-site"]').count(), 0);
  } finally {
    await s.close();
  }
});

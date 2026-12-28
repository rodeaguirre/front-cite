import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { validateCitation } from "../../packages/core/dist/index.js";
import { startSession, hold, settled, center, sleep, waitFor } from "./helpers.mjs";
import { decodePng } from "../fixtures/png.mjs";

let s;
before(async () => { s = await startSession(); });
after(async () => { await s?.close(); });

test("Space on an icon inside a button cites the button even if the pointer moves while speaking", async () => {
  const { page, engine, store } = s;
  const [x, y] = await center(page, "[data-testid=add-icon]");
  await page.mouse.move(x, y);
  await hold(page, "Space", 700, async () => {
    await sleep(200);
    await page.mouse.move(400, 500, { steps: 5 });
  });
  await settled(engine);
  const [c] = await store.listCitations();
  assert.equal(c.kind, "element");
  assert.equal(c.captureState, "complete");
  assert.equal(c.target.tagName, "path");
  assert.equal(c.target.interactiveAncestor.tagName, "button");
  assert.equal(c.target.interactiveAncestor.accessibleName, "Agregar cliente");
  assert.ok(c.target.interactiveAncestor.locatorCandidates.includes('[data-testid="add-client"]'));
  assert.deepEqual(c.target.pointerCssPx.map(Math.round), [Math.round(x), Math.round(y)]);
  assert.equal(c.evidence.transcriptOriginal, "texto de prueba");
  assert.equal(c.evidence.audioMime, "audio/wav");
  assert.ok(c.evidence.audioDurationMs > 300, `audio ${c.evidence.audioDurationMs}ms`);
  assert.deepEqual(validateCitation(c), []);
  assert.equal(await page.evaluate(() => window.demoLog.length), 0, "the button must not be activated");
  const png = await readFile(join(store.dir, c.evidence.screenshot));
  assert.equal(png.readUInt32BE(16), 1280);
});

test("a transient menu stays open and appears in the capture", async () => {
  const { page, engine, store } = s;
  await page.click("[data-testid=actions-menu]");
  await page.waitForSelector("#actions-menu:not([hidden])");
  const [x, y] = await center(page, "[data-testid=export-csv]");
  await page.mouse.move(x, y);
  await hold(page, "Space", 500);
  await settled(engine);
  assert.equal(await page.isVisible("#actions-menu"), true, "the menu must still be open");
  const c = (await store.listCitations()).at(-1);
  assert.equal(c.target.accessibleName, "Exportar CSV");
  assert.equal(c.target.role, "menuitem");
  assert.ok(!c.warnings.includes("view-changed-before-capture"), c.warnings.join());
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 300);
});

test("hold V and drag selects a region; mouse released before V", async () => {
  const { page, engine, store } = s;
  const head = await page.locator("th").nth(1).boundingBox();
  const last = await page.locator("th").nth(3).boundingBox();
  await page.mouse.move(head.x + 2, head.y + 2);
  await page.keyboard.down("v");
  await sleep(100);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width - 2, head.y + 300, { steps: 8 });
  await page.mouse.up();
  await sleep(300);
  await page.keyboard.up("v");
  await settled(engine);
  const c = (await store.listCitations()).at(-1);
  assert.equal(c.kind, "region");
  assert.equal(c.captureState, "complete");
  const [rx, ry, rw, rh] = c.region.rectCssPx;
  assert.ok(Math.abs(rx - (head.x + 2)) <= 1 && Math.abs(ry - (head.y + 2)) <= 1, JSON.stringify(c.region));
  assert.ok(Math.abs(rx + rw - (last.x + last.width - 2)) <= 1 && Math.abs(rh - 298) <= 1);
  assert.equal(await page.evaluate(() => getSelection().toString()), "", "dragging must not select page text");
});

test("a drag already in progress when V is pressed still selects the region", async () => {
  const { page, engine, store } = s;
  await page.mouse.move(300, 200);
  await page.mouse.down();
  await page.mouse.move(320, 220, { steps: 2 });
  await page.keyboard.down("v");
  await page.mouse.move(600, 420, { steps: 6 });
  await page.mouse.up();
  await sleep(300);
  await page.keyboard.up("v");
  await settled(engine);
  const c = (await store.listCitations()).at(-1);
  assert.equal(c.kind, "region");
  assert.equal(c.captureState, "complete", c.warnings.join());
  assert.deepEqual(c.region.rectCssPx, [300, 200, 300, 220]);
});

test("V released before the mouse: the note closes when the mouse is released", async () => {
  const { page, engine, store } = s;
  await page.mouse.move(200, 300);
  await page.keyboard.down("v");
  await sleep(100);
  await page.mouse.down();
  await page.mouse.move(500, 450, { steps: 6 });
  await page.keyboard.up("v");
  await sleep(200);
  await page.mouse.up();
  await settled(engine);
  const c = (await store.listCitations()).at(-1);
  assert.equal(c.kind, "region");
  assert.equal(c.captureState, "complete", c.warnings.join());
  assert.deepEqual(c.region.rectCssPx, [200, 300, 300, 150]);
});

test("V released before any drag (touchpad users): the next drag marks the area", async () => {
  const { page, engine, store } = s;
  await page.mouse.move(250, 250);
  await page.keyboard.down("v");
  await sleep(400);
  await page.keyboard.up("v");
  await sleep(200);
  await page.mouse.down();
  await page.mouse.move(450, 400, { steps: 6 });
  await page.mouse.up();
  await settled(engine);
  const c = (await store.listCitations()).at(-1);
  assert.equal(c.kind, "region");
  assert.equal(c.captureState, "complete", c.warnings.join());
  assert.deepEqual(c.region.rectCssPx, [250, 250, 200, 150]);
});

test("screenshots never show the overlay's own pill", async () => {
  const { page, engine, store } = s;
  const pill = await page.evaluate(() => getComputedStyle(document.querySelector("frontend-cite-overlay")).display);
  assert.notEqual(pill, "none", "the pill is visible on the page");
  await page.mouse.move(...(await center(page, "h1")));
  await hold(page, "Space", 400);
  await settled(engine);
  const c = (await store.listCitations()).at(-1);
  const png = decodePng(await readFile(join(store.dir, c.evidence.screenshot)));
  // The pill sits at the bottom right on a dark background (#18181b).
  let dark = 0;
  for (let y = png.height - 50; y < png.height - 8; y++) {
    for (let x = png.width - 260; x < png.width - 8; x++) {
      const [r, g, b] = png.pixel(x, y);
      if (r < 90 && g < 90 && b < 90) dark++;
    }
  }
  assert.ok(dark < 200, `the pill appears in the screenshot (${dark} dark pixels)`);
});

test("Shift+Space cites the whole view including an open modal", async () => {
  const { page, engine, store } = s;
  await page.click("[data-testid=add-client]");
  await page.waitForSelector("[data-testid=modal]");
  await page.mouse.move(640, 300);
  await page.keyboard.down("Shift");
  await hold(page, "Space", 500);
  await page.keyboard.up("Shift");
  await settled(engine);
  const c = (await store.listCitations()).at(-1);
  assert.equal(c.kind, "viewport");
  assert.deepEqual(c.region.rectCssPx, [0, 0, 1280, 800]);
  await page.click("#close-modal");
});

test("a plain Space tap goes back to the page and leaves no citation", async () => {
  const { page, engine, store } = s;
  const before = (await store.listCitations()).length;
  const nextBefore = store.session.nextSeq;
  await page.focus("[data-testid=add-client]");
  await page.evaluate(() => (window.demoLog.length = 0));
  await page.mouse.move(640, 600);
  await page.keyboard.press("Space");
  await settled(engine);
  await waitFor(() => page.evaluate(() => window.demoLog.includes("add-client")));
  assert.equal((await store.listCitations()).length, before);
  assert.equal(store.session.nextSeq, nextBefore);
  await page.click("#close-modal");
});

test("typing in fields keeps V, spaces and undo working", async () => {
  const { page, engine, store } = s;
  const before = (await store.listCitations()).length;
  await page.click("#search");
  await page.keyboard.type("v v  vale");
  await page.keyboard.down("Space");
  await sleep(400);
  await page.keyboard.up("Space");
  assert.equal(await page.inputValue("#search"), "v v  vale ");
  await page.keyboard.press("Control+z");
  assert.notEqual(await page.inputValue("#search"), "v v  vale ");
  await page.click("#notes");
  await page.keyboard.type("nota v ok");
  assert.equal(await page.textContent("#notes"), "nota v ok");
  await settled(engine);
  assert.equal((await store.listCitations()).length, before);
});

test("Esc cancels an active citation and discards provisional material", async () => {
  const { page, engine, store } = s;
  await page.click("h1");
  const before = (await store.listCitations()).length;
  await page.mouse.move(...(await center(page, "th")));
  await page.keyboard.down("Space");
  await sleep(400);
  await page.keyboard.press("Escape");
  await page.keyboard.up("Space");
  await settled(engine);
  assert.equal((await store.listCitations()).length, before);
});

test("synthetic page events cannot create citations or reach the binding", async () => {
  const { page, engine, store } = s;
  const before = (await store.listCitations()).length;
  const result = await page.evaluate(async () => {
    const names = Object.getOwnPropertyNames(window).filter((n) => n.startsWith("__fc"));
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));
    window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space", key: " ", bubbles: true }));
    return { names, overlayVar: typeof window.frontendCiteOverlay };
  });
  await sleep(300);
  await settled(engine);
  assert.deepEqual(result.names, []);
  assert.equal(result.overlayVar, "undefined");
  assert.equal((await store.listCitations()).length, before);
});

test("the reviewed site never gets microphone permission", async () => {
  const state = await s.page.evaluate(async () => (await navigator.permissions.query({ name: "microphone" })).state);
  assert.notEqual(state, "granted");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { startSession, hold, settled } from "./helpers.mjs";
import { decodePng } from "../fixtures/png.mjs";

const GREEN = [0xdc, 0xfc, 0xe7];

for (const dpr of [1, 1.25, 1.5, 2]) {
  test(`scrolled table at devicePixelRatio ${dpr}: exported rectangle lands on the cited cell`, async () => {
    const s = await startSession({ viewport: { width: 1200, height: 700, deviceScaleFactor: dpr } });
    try {
      const { page, engine, store } = s;
      await page.mouse.wheel(0, 900);
      await page.waitForFunction(() => window.scrollY > 500);
      const badge = page.locator(".status.activo").nth(12);
      await badge.scrollIntoViewIfNeeded();
      const box = await badge.boundingBox();
      await page.mouse.move(box.x + 3, box.y + box.height / 2);
      await hold(page, "Space", 400);
      await settled(engine);
      const c = (await store.listCitations()).at(-1);
      assert.equal(c.page.devicePixelRatio, dpr);
      assert.ok(c.page.scrollCssPx[1] > 300);
      const [x, y, w, h] = c.target.rectCssPx;
      assert.ok(Math.abs(x - box.x) <= 1 && Math.abs(y - box.y) <= 1 && Math.abs(w - box.width) <= 1 && Math.abs(h - box.height) <= 1);
      const png = decodePng(await readFile(join(store.dir, c.evidence.screenshot)));
      const scale = png.width / c.page.viewportCssPx[0];
      assert.ok(Math.abs(scale - dpr) < 0.01, `scale ${scale}`);
      const px = png.pixel((x + 3) * scale, (y + h / 2) * scale);
      assert.ok(px.every((v, i) => Math.abs(v - GREEN[i]) <= 6), `pixel ${px} at dpr ${dpr}`);
      assert.ok(!c.warnings.includes("view-changed-before-capture"));
    } finally {
      await s.close();
    }
  });
}

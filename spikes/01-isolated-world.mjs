// Spike 1: can an overlay run in a CDP isolated world with a binding the page cannot reach?
// Usage: node spikes/01-isolated-world.mjs [--headed]
import { chromium } from "playwright-core";

const headed = process.argv.includes("--headed");
const browser = await chromium.launch({ channel: process.env.FC_CHANNEL ?? "msedge", headless: !headed });
const context = await browser.newContext();
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
const WORLD = "fc-spike";
const contexts = new Map();
const received = [];
cdp.on("Runtime.executionContextCreated", ({ context: c }) => {
  if (c.name === WORLD) contexts.set(c.auxData.frameId, c.id);
});
cdp.on("Runtime.bindingCalled", (e) => received.push({ payload: e.payload, ctx: e.executionContextId, ours: [...contexts.values()].includes(e.executionContextId) }));
await cdp.send("Runtime.enable");
await cdp.send("Page.enable");
await cdp.send("Runtime.addBinding", { name: "__fcSpike", executionContextName: WORLD });
await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
  worldName: WORLD,
  source: `window.addEventListener("keydown", (e) => { __fcSpike(JSON.stringify({ k: e.code, trusted: e.isTrusted, path: location.pathname })); e.preventDefault(); e.stopImmediatePropagation(); }, true); __fcSpike(JSON.stringify({ hello: location.pathname }));`,
});
await page.route("http://spike.test/**", (route) => {
  const path = new URL(route.request().url()).pathname;
  route.fulfill({ contentType: "text/html", body: `<title>${path}</title><button id=b>b</button><script>
    window.pageSaw = [];
    window.addEventListener("keydown", (e) => pageSaw.push(e.code), true);
    document.addEventListener("keydown", (e) => pageSaw.push("doc:" + e.code));
    window.bindingVisible = typeof window.__fcSpike;
  </script>` });
});
await page.goto("http://spike.test/one");
await page.keyboard.press("Space");
const r1 = await page.evaluate(() => ({ pageSaw: window.pageSaw, bindingVisible: window.bindingVisible }));
await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyV" })));
await page.evaluate(() => history.pushState({}, "", "/spa-route"));
await page.goto("http://spike.test/two");
await page.keyboard.press("KeyV");
const r2 = await page.evaluate(() => ({ pageSaw: window.pageSaw, bindingVisible: window.bindingVisible }));
const result = { browser: browser.version(), pageView1: r1, pageView2: r2, received };
console.log(JSON.stringify(result, null, 2));
await browser.close();

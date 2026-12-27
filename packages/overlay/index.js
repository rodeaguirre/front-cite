import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./dist/overlay.js", import.meta.url), "utf8");

/**
 * Returns the script to inject into the isolated world. The configuration is
 * serialised as JSON, never concatenated as code.
 */
export function buildOverlayScript(config) {
  return `${source}\n;frontendCiteOverlay(${JSON.stringify(config)});\n`;
}

/** Attribute present on every overlay element; screenshots hide it. */
export const OVERLAY_ATTRIBUTE = "data-frontend-cite-overlay";

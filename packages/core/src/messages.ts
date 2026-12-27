import { cleanText, finiteNumber } from "./sanitize.js";
import type { CitationKind, ElementInfo, PointCss, RectCss } from "./types.js";

/**
 * Messages the in-page overlay sends to the engine. They come from a page the
 * user does not control, so every field is re-validated here and anything
 * unexpected is dropped.
 */
export interface PageSnapshot {
  url: string;
  title: string | null;
  viewportCssPx: PointCss;
  scrollCssPx: PointCss;
  devicePixelRatio: number;
  visualViewport: { offsetCssPx: PointCss; scale: number } | null;
}

export interface TargetSnapshot extends ElementInfo {
  pointerCssPx: PointCss;
  interactiveAncestor: ElementInfo | null;
  styles: Record<string, string>;
  precision: "dom" | "region-only";
}

export type OverlayMessage =
  | { type: "hello" }
  | { type: "begin"; gid: string; kind: CitationKind; page: PageSnapshot; target: TargetSnapshot | null; pointerInside: boolean }
  | { type: "region"; gid: string; rect: RectCss }
  | { type: "end"; gid: string }
  | { type: "tap"; gid: string; key: "Space" | "KeyV"; shift: boolean }
  | { type: "cancel"; gid: string }
  | { type: "interrupt"; gid: string; reason: "focus-lost" | "navigation" | "hidden" }
  | { type: "pause"; paused: boolean }
  | { type: "allow-origin" }
  | { type: "panel-play"; id: string }
  | { type: "panel-goto"; id: string }
  | { type: "panel-list" }
  | { type: "panel-edit"; id: string; text: string }
  | { type: "panel-delete"; id: string }
  | { type: "panel-restore"; id: string }
  | { type: "remeasure-result"; gid: string; rect: RectCss | null; scroll: PointCss };

export type EngineMessage =
  | { type: "state"; count: number; paused: boolean; recording: boolean; mic: "ready" | "cold" | "denied" | "unavailable" }
  | { type: "toast"; text: string; level: "info" | "warn" | "error" }
  | { type: "panel-data"; items: PanelItem[] }
  | { type: "pass-next"; code: "Space" | "KeyV"; shift: boolean }
  | { type: "remeasure"; gid: string }
  | { type: "reveal"; kind: CitationKind; locators: string[]; rect: RectCss | null; scroll: PointCss }
  | { type: "audio-state"; id: string | null };

export interface PanelItem {
  id: string;
  kind: CitationKind;
  path: string;
  captureState: string;
  transcriptOriginal: string | null;
  transcriptEdited: string | null;
  transcription: string;
  label: string | null;
  hasAudio: boolean;
}

export const MAX_MESSAGE_BYTES = 64 * 1024;
const GID = /^[a-z0-9]{8,32}$/;
const ID = /^FR-\d{3,6}$/;

function point(v: unknown, min = -1e6): PointCss | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const a = finiteNumber(v[0], min), b = finiteNumber(v[1], min);
  return a === null || b === null ? null : [round(a), round(b)];
}

function rect(v: unknown): RectCss | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const n = v.map((x) => finiteNumber(x, -1e6, 1e6));
  if (n.some((x) => x === null)) return null;
  const [x, y, w, h] = n as number[];
  if (w! < 0 || h! < 0) return null;
  return [round(x!), round(y!), round(w!), round(h!)];
}

const round = (n: number) => Math.round(n * 100) / 100;

function element(v: unknown): ElementInfo | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const r = rect(o.rectCssPx);
  const tag = cleanText(o.tagName, 40);
  if (!r || !tag) return null;
  const locators = Array.isArray(o.locatorCandidates)
    ? o.locatorCandidates.map((l) => cleanText(l, 200)).filter((l): l is string => !!l).slice(0, 6)
    : [];
  return {
    tagName: tag.toLowerCase(),
    role: cleanText(o.role, 40),
    accessibleName: cleanText(o.accessibleName, 200),
    rectCssPx: r,
    locatorCandidates: locators,
  };
}

const STYLE_KEYS = ["color", "background-color", "font-size", "font-weight", "font-family", "border-radius", "border-color", "display", "cursor"];

function page(v: unknown): PageSnapshot | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const url = typeof o.url === "string" && o.url.length < 4096 ? o.url : null;
  const vp = point(o.viewportCssPx, 0), sc = point(o.scrollCssPx), dpr = finiteNumber(o.devicePixelRatio, 0.1, 16);
  if (!url || !vp || !sc || dpr === null) return null;
  let visual: PageSnapshot["visualViewport"] = null;
  if (typeof o.visualViewport === "object" && o.visualViewport !== null) {
    const vv = o.visualViewport as Record<string, unknown>;
    const off = point(vv.offsetCssPx), s = finiteNumber(vv.scale, 0.01, 100);
    if (off && s !== null) visual = { offsetCssPx: off, scale: s };
  }
  return { url, title: cleanText(o.title, 160), viewportCssPx: vp, scrollCssPx: sc, devicePixelRatio: dpr, visualViewport: visual };
}

function target(v: unknown): TargetSnapshot | null {
  const base = element(v);
  if (!base) return null;
  const o = v as Record<string, unknown>;
  const ptr = point(o.pointerCssPx);
  if (!ptr) return null;
  const styles: Record<string, string> = {};
  if (typeof o.styles === "object" && o.styles !== null) {
    for (const k of STYLE_KEYS) {
      const val = cleanText((o.styles as Record<string, unknown>)[k], 120);
      if (val) styles[k] = val;
    }
  }
  return {
    ...base,
    pointerCssPx: ptr,
    interactiveAncestor: o.interactiveAncestor ? element(o.interactiveAncestor) : null,
    styles,
    precision: o.precision === "region-only" ? "region-only" : "dom",
  };
}

/** Parses one raw binding payload. Returns null for anything malformed or oversized. */
export function parseOverlayMessage(raw: string): OverlayMessage | null {
  if (typeof raw !== "string" || raw.length > MAX_MESSAGE_BYTES) return null;
  let o: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    o = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const gid = typeof o.gid === "string" && GID.test(o.gid) ? o.gid : null;
  switch (o.type) {
    case "hello":
      return { type: "hello" };
    case "begin": {
      const kind = o.kind;
      if (!gid || (kind !== "element" && kind !== "region" && kind !== "viewport")) return null;
      const p = page(o.page);
      if (!p) return null;
      const t = kind === "element" ? target(o.target) : null;
      if (kind === "element" && !t) return null;
      return { type: "begin", gid, kind, page: p, target: t, pointerInside: o.pointerInside === true };
    }
    case "region": {
      const r = rect(o.rect);
      return gid && r ? { type: "region", gid, rect: r } : null;
    }
    case "end":
    case "cancel":
      return gid ? { type: o.type, gid } : null;
    case "tap":
      if (!gid || (o.key !== "Space" && o.key !== "KeyV")) return null;
      return { type: "tap", gid, key: o.key, shift: o.shift === true };
    case "interrupt": {
      const reason = o.reason;
      if (!gid || (reason !== "focus-lost" && reason !== "navigation" && reason !== "hidden")) return null;
      return { type: "interrupt", gid, reason };
    }
    case "pause":
      return { type: "pause", paused: o.paused === true };
    case "allow-origin":
      // Carries no origin on purpose: the engine takes it from the page itself.
      return { type: "allow-origin" };
    case "panel-list":
      return { type: "panel-list" };
    case "panel-edit": {
      if (typeof o.id !== "string" || !ID.test(o.id) || typeof o.text !== "string" || o.text.length > 8000) return null;
      return { type: "panel-edit", id: o.id, text: o.text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "") };
    }
    case "panel-play":
    case "panel-goto":
    case "panel-delete":
    case "panel-restore":
      return typeof o.id === "string" && ID.test(o.id) ? { type: o.type, id: o.id } : null;
    case "remeasure-result": {
      const sc = point(o.scroll);
      if (!gid || !sc) return null;
      return { type: "remeasure-result", gid, rect: o.rect === null ? null : rect(o.rect), scroll: sc };
    }
    default:
      return null;
  }
}

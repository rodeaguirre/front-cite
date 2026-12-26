import { isCitationId, isSessionId } from "./ids.js";
import type { Citation } from "./types.js";

type Check = (cond: boolean, msg: string) => void;

const KINDS = ["element", "region", "viewport"];
const CAPTURE = ["draft", "complete", "interrupted"];
const STATUS = ["open", "in-progress", "implemented", "validated", "rejected", "reopened"];
const TSTATUS = ["pending", "done", "failed", "unavailable", "skipped"];

const isRect = (v: unknown) =>
  Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === "number" && Number.isFinite(n)) && (v[2] as number) >= 0 && (v[3] as number) >= 0;
const isPoint = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === "number" && Number.isFinite(n));
const strOrNull = (v: unknown) => v === null || typeof v === "string";
const relAsset = (v: unknown) => v === null || (typeof v === "string" && /^assets\/[A-Za-z0-9.-]+$/.test(v));

/** Structural validation of a citation read from disk. Returns a list of problems; empty means valid. */
export function validateCitation(value: unknown): string[] {
  const errors: string[] = [];
  const check: Check = (cond, msg) => {
    if (!cond) errors.push(msg);
  };
  if (typeof value !== "object" || value === null) return ["citation is not an object"];
  const c = value as Partial<Citation> & Record<string, unknown>;
  check(c.schemaVersion === "1.0", "schemaVersion must be 1.0");
  check(isSessionId(c.sessionId), "sessionId is invalid");
  check(isCitationId(c.id), "id is invalid");
  check(typeof c.createdAt === "string", "createdAt missing");
  check(KINDS.includes(c.kind as string), "kind is invalid");
  check(CAPTURE.includes(c.captureState as string), "captureState is invalid");
  check(STATUS.includes(c.status as string), "status is invalid");
  const p = c.page;
  check(!!p && typeof p.origin === "string" && typeof p.path === "string", "page origin/path missing");
  if (p) {
    check(isPoint(p.viewportCssPx), "page.viewportCssPx invalid");
    check(isPoint(p.scrollCssPx), "page.scrollCssPx invalid");
    check(typeof p.devicePixelRatio === "number" && p.devicePixelRatio > 0, "page.devicePixelRatio invalid");
  }
  if (c.kind === "element") {
    check(!!c.target, "element citation needs target");
    if (c.target) {
      check(isRect(c.target.rectCssPx), "target.rectCssPx invalid");
      check(isPoint(c.target.pointerCssPx), "target.pointerCssPx invalid");
      check(Array.isArray(c.target.locatorCandidates), "target.locatorCandidates invalid");
      check(c.target.sourceFile === null, "target.sourceFile must be null in captured evidence");
    }
  }
  if (c.kind === "region" && c.captureState === "complete") {
    check(!!c.region && isRect(c.region.rectCssPx), "region citation needs region.rectCssPx");
  }
  const e = c.evidence;
  check(!!e, "evidence missing");
  if (e) {
    check(relAsset(e.screenshot), "evidence.screenshot must be a relative assets/ path or null");
    check(relAsset(e.audio), "evidence.audio must be a relative assets/ path or null");
    check(strOrNull(e.transcriptOriginal) && strOrNull(e.transcriptEdited), "transcripts must be string or null");
    check(!!e.transcription && TSTATUS.includes(e.transcription.status), "evidence.transcription.status invalid");
  }
  check(Array.isArray(c.warnings), "warnings must be an array");
  check(Array.isArray(c.resolutionHistory), "resolutionHistory must be an array");
  return errors;
}

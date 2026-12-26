import { randomBytes } from "node:crypto";

const SESSION_ID = /^s-\d{8}-[a-z0-9]{6}$/;
const CITATION_ID = /^FR-\d{3,6}$/;

export function newSessionId(now = new Date()): string {
  const d = now.toISOString().slice(0, 10).replaceAll("-", "");
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = randomBytes(6);
  let suffix = "";
  for (const b of bytes) suffix += alphabet[b % alphabet.length];
  return `s-${d}-${suffix}`;
}

export function isSessionId(value: unknown): value is string {
  return typeof value === "string" && SESSION_ID.test(value);
}

export function citationId(seq: number): string {
  return `FR-${String(seq).padStart(3, "0")}`;
}

export function isCitationId(value: unknown): value is string {
  return typeof value === "string" && CITATION_ID.test(value);
}

/** ISO-8601 with the local UTC offset, e.g. 2026-12-26T10:00:00-03:00. */
export function localIsoTimestamp(date = new Date()): string {
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const pad = (n: number) => String(n).padStart(2, "0");
  const local = new Date(date.getTime() + offsetMin * 60_000);
  return `${local.toISOString().slice(0, 19)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

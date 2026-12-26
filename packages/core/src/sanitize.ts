const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;

/** Strips control and bidi-override characters and truncates. Page text is untrusted data. */
export function cleanText(value: unknown, max = 200): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(CONTROL, "").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

/** Keeps query keys, drops every value and the fragment. Returns null for an empty query. */
export function sanitizeQuery(search: string): string | null {
  const params = new URLSearchParams(search);
  const keys: string[] = [];
  for (const key of params.keys()) {
    const k = cleanText(key, 64);
    if (k && !keys.includes(k)) keys.push(k);
    if (keys.length >= 20) break;
  }
  if (keys.length === 0) return null;
  return `?${keys.map((k) => `${encodeURIComponent(k)}=…`).join("&")}`;
}

/** Origin + path without credentials, query values or fragment. */
export function sanitizeUrl(raw: string): string {
  const url = new URL(raw);
  const q = sanitizeQuery(url.search);
  return `${url.origin}${url.pathname}${q ?? ""}`;
}

export function finiteNumber(value: unknown, min = -1e7, max = 1e7): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value < min || value > max) return null;
  return value;
}

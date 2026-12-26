/** Contract version written to every session and citation file. */
export const SCHEMA_VERSION = "1.0" as const;

/** Rectangle as [x, y, width, height] in CSS pixels relative to the viewport. */
export type RectCss = [number, number, number, number];
export type PointCss = [number, number];

export type CitationKind = "element" | "region" | "viewport";

/**
 * draft: the gesture is in progress or the process stopped before it ended.
 * complete: the gesture ended normally and its evidence is on disk.
 * interrupted: focus loss, navigation or shutdown stopped the gesture; evidence is partial.
 */
export type CaptureState = "draft" | "complete" | "interrupted";

export type ResolutionStatus = "open" | "in-progress" | "implemented" | "validated" | "rejected" | "reopened";

export type TranscriptionStatus = "pending" | "done" | "failed" | "unavailable" | "skipped";

export type Precision = "dom" | "region-only";

export interface PageInfo {
  origin: string;
  path: string;
  /** Query string with every value replaced by "…". Keys only. Null when empty. */
  querySanitized: string | null;
  title: string | null;
  viewportCssPx: PointCss;
  scrollCssPx: PointCss;
  devicePixelRatio: number;
  visualViewport: { offsetCssPx: PointCss; scale: number } | null;
  appVersion: string | null;
}

export interface ElementInfo {
  tagName: string;
  role: string | null;
  accessibleName: string | null;
  rectCssPx: RectCss;
  locatorCandidates: string[];
}

export interface TargetInfo extends ElementInfo {
  pointerCssPx: PointCss;
  /** Closest interactive ancestor when the pointed node is not itself interactive (e.g. an svg inside a button). */
  interactiveAncestor: ElementInfo | null;
  styles: Record<string, string>;
  precision: Precision;
  /** Always null when captured; only an agent with source access may fill it through the interpretation field. */
  sourceFile: null;
}

export interface Evidence {
  screenshot: string | null;
  /** Screenshot size in device pixels. */
  screenshotSizePx: [number, number] | null;
  audio: string | null;
  audioMime: string | null;
  audioDurationMs: number | null;
  transcriptOriginal: string | null;
  transcriptEdited: string | null;
  transcription: {
    status: TranscriptionStatus;
    provider: string | null;
    language: string | null;
    error: string | null;
  };
}

export interface ResolutionEntry {
  at: string;
  status: ResolutionStatus;
  note: string | null;
  files: string[];
  tests: string[];
  by: "user" | "agent";
}

export interface Interpretation {
  at: string;
  by: "agent";
  explicitRequest: string | null;
  interpretation: string | null;
  openQuestions: string[];
  acceptance: string[];
  optionalSuggestions: string[];
  code: { file: string; verified: boolean }[];
}

export interface Citation {
  schemaVersion: typeof SCHEMA_VERSION;
  sessionId: string;
  id: string;
  createdAt: string;
  updatedAt: string;
  kind: CitationKind;
  captureState: CaptureState;
  page: PageInfo;
  /** Present for kind "element". */
  target: TargetInfo | null;
  /** Present for kind "region": the selected area. For "viewport" it is the full viewport. */
  region: { rectCssPx: RectCss } | null;
  evidence: Evidence;
  warnings: string[];
  status: ResolutionStatus;
  /** Written only by an agent, never mixed with evidence. */
  interpretation: Interpretation | null;
  resolutionHistory: ResolutionEntry[];
}

export type SessionState = "active" | "closed" | "crashed";

export interface SessionInfo {
  schemaVersion: typeof SCHEMA_VERSION;
  sessionId: string;
  createdAt: string;
  closedAt: string | null;
  state: SessionState;
  startUrl: string;
  allowedOrigins: string[];
  browser: { channel: string; version: string | null } | null;
  tool: { name: "frontend-cite"; version: string };
  citations: string[];
  nextSeq: number;
}

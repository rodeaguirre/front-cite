import { localIsoTimestamp } from "./ids.js";
import { SCHEMA_VERSION, type Citation, type CitationKind, type PageInfo, type TargetInfo, type RectCss } from "./types.js";

export function newCitation(args: {
  sessionId: string;
  id: string;
  kind: CitationKind;
  page: PageInfo;
  target?: TargetInfo | null;
  region?: RectCss | null;
  createdAt?: string;
}): Citation {
  const now = args.createdAt ?? localIsoTimestamp();
  return {
    schemaVersion: SCHEMA_VERSION,
    sessionId: args.sessionId,
    id: args.id,
    createdAt: now,
    updatedAt: now,
    kind: args.kind,
    captureState: "draft",
    page: args.page,
    target: args.target ?? null,
    region: args.region ? { rectCssPx: args.region } : null,
    evidence: {
      screenshot: null,
      screenshotSizePx: null,
      audio: null,
      audioMime: null,
      audioDurationMs: null,
      transcriptOriginal: null,
      transcriptEdited: null,
      transcription: { status: "pending", provider: null, language: null, error: null },
    },
    warnings: [],
    status: "open",
    interpretation: null,
    resolutionHistory: [],
  };
}

/** The text a reader should act on: the user's edit when present, otherwise the original transcript. */
export function effectiveTranscript(c: Citation): string | null {
  return c.evidence.transcriptEdited ?? c.evidence.transcriptOriginal;
}

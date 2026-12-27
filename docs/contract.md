# Evidence contract 1.0

Machine-readable definitions: [`schemas/citation.schema.json`](../schemas/citation.schema.json) and [`schemas/export.schema.json`](../schemas/export.schema.json).

## Conventions

- Rectangles are `[x, y, width, height]` in CSS pixels relative to the viewport at capture time. Points are `[x, y]`.
- Screenshots are in device pixels. Scale = `evidence.screenshotSizePx[0] / page.viewportCssPx[0]`, which equals `page.devicePixelRatio`.
- Asset paths are relative to the session folder (or export folder): `assets/FR-001.png`.
- Times are ISO-8601 with the local UTC offset.

## Three kinds

| kind | target | region |
|---|---|---|
| `element` | element under the pointer, plus its interactive ancestor when they differ (e.g. an `svg` inside a `button`) | null |
| `region` | null | the dragged rectangle |
| `viewport` | null | the full viewport `[0, 0, width, height]` |

## Three layers, kept apart

1. **Evidence**: `page`, `target`, `region`, `evidence`. Written by the engine at capture time. `transcriptOriginal` is never overwritten; user corrections go to `transcriptEdited`.
2. **Interpretation**: `interpretation`. Written only by an agent (`frontend-cite interpret`); it never changes evidence.
3. **Resolution**: `status` and `resolutionHistory`. Each entry records who (`user` or `agent`), the status, files and tests. Only `user` can set `validated`.

## Partial failures

| Situation | Result |
|---|---|
| Microphone denied or missing | `captureState: complete`, warning `microphone-unavailable`, `transcription.status: unavailable`, note can be typed |
| Transcription failed or missing | `transcription.status: failed` or `unavailable` with `error`; audio kept |
| Silent audio | `transcription.status: skipped`, warning `silent-audio` |
| Screenshot failed | `evidence.screenshot: null`, warning `screenshot-failed` |
| View moved between key press and capture | warning `view-changed-before-capture` |
| Full navigation, focus loss, page closed or session finished mid-gesture | `captureState: interrupted`, warning `interrupted-<reason>` |
| SPA route change mid-gesture | capture continues, warning `route-changed-during-capture` |
| Region gesture without a drag | `captureState: draft`, warning `missing-region` |
| Canvas, iframe, video or embed | `target.precision: region-only` |
| Pointer outside the page | warning `pointer-outside-page` |

## Optional and unknown fields

`page.appVersion` is null unless known. `target.sourceFile` is always null in captured evidence: a selector does not prove which source file produced an element. Readers must ignore unknown fields. Exports may add `redacted` to a citation to list evidence types left out on purpose.

## Versioning and migrations

`schemaVersion` changes only for incompatible changes: a field removed, renamed or retyped. Adding optional fields keeps `1.0`. Each new version will ship a migration note here and a reader that accepts the previous version.

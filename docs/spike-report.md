# Feasibility report (milestone 1)

Measured on Windows 11 with Microsoft Edge 159 and synthetic microphone input (`--use-file-for-fake-audio-capture`). Scripts are in [`spikes/`](../spikes); rerun them with `--headed --runs N`.

## 1. Overlay isolated from the page ([01-isolated-world.mjs](../spikes/01-isolated-world.mjs))

| Question | Result |
|---|---|
| Can the page see the binding? | No: `typeof binding` is `undefined` in the page's world |
| Does the overlay see keys before page listeners? | Yes: its capture listener on `window`, registered at document start, runs first. With `stopImmediatePropagation` the page saw no key events. |
| Does it survive navigation? | Yes: the script and binding are re-created on every new document (SPA route changes keep the same document) |
| Can the page fake gestures? | Its synthetic events reach the listener with `isTrusted: false` and are ignored |

## 2. Microphone in a tool-owned page ([02-recorder-page.mjs](../spikes/02-recorder-page.mjs))

Recorder on `http://recorder.frontend-cite.localhost`, served from memory, permission granted only to that origin. The reviewed site reports the microphone permission as `denied`.

Time from the start command to the first captured sample, 20 runs, headed:

| Mode | p50 | p95 |
|---|---|---|
| cold (open per citation) | 63 ms | 126 ms |
| warm (open for the session) | pre-roll available (≤ 0 ms) | pre-roll available after the first run |

Headless gave a similar median (66 ms) and a higher tail (p95 196 ms).

## 3. Real gestures through the engine ([03-gesture-latency.mjs](../spikes/03-gesture-latency.mjs))

20 Space citations per mode, headed. The screenshot and the microphone start run in parallel at key press.

| Mode | Key press → recording ready, p50 / p95 | First audio after start, p50 / p95 | Screenshot, p50 / p95 |
|---|---|---|---|
| cold | 61 / 186 ms | 69 / 109 ms | ≈ 60 ms / ≤ 186 ms |
| warm | 56 / 62 ms | 0 / 0 ms (250 ms pre-roll) | 56 / 62 ms |

**Estimated speech lost at the start in cold mode: about 130 ms median, about 300 ms at p95.** That is roughly the first syllable when the user starts speaking right as they press the key. Most people start speaking a little after pressing.

**Decision:** default to `cold`. The microphone is closed between citations and the system microphone indicator is off while browsing. `warm` stays available for people who start speaking right away (`--mic warm`).

## 4. Accuracy of rectangles

End-to-end tests ([scale.test.mjs](../tests/e2e/scale.test.mjs)) scroll a table and cite a status badge at devicePixelRatio 1, 1.25, 1.5 and 2. They check that:

- the stored rectangle matches the element's bounding box within 1 CSS px;
- the screenshot scale equals the devicePixelRatio;
- the screenshot pixel at the rectangle lands on the badge's colour.

All four pass.

## 5. Transient menus

A click-opened menu that closes on any key press stays open during a Space citation, and it appears in the capture ([gestures.test.mjs](../tests/e2e/gestures.test.mjs)). The page never receives the key.

## Not yet verified

- A **real microphone** and real speech: all measurements use synthetic audio. Word loss is estimated from timing, not measured on words.
- **whisper.cpp quality and latency** in Spanish and English: no binary was available on the test machine; the provider is covered by tests with a fake transcriber.
- **Browser zoom** (Ctrl + / −) and pinch zoom. They change devicePixelRatio and the visual viewport. They are recorded, but only devicePixelRatio was tested automatically.
- **macOS and Linux**, Chrome on Windows (beyond spike 2), high-latency machines.
- **Cross-origin iframes** and canvas: they are recorded with `precision: "region-only"`. Accuracy inside them is not claimed.
- Hover-only menus close as soon as the pointer leaves them. The capture keeps them only if the key is pressed while the pointer is still over the menu.

# Architecture

```
                 integrations/claude-code  (skill + commands; calls the CLI only)
                              │
packages/cli ── review/finish/export… ── detached session process (daemon)
   │                                          │  named pipe / Unix socket + token
   ├── packages/core            session store, contract, validation, export (no browser, no agent)
   ├── packages/voice           recorder page, WAV, transcription providers
   ├── packages/overlay         in-page script (isolated world): gestures, highlight, panel
   └── packages/browser-playwright  Chromium-family browser, CDP isolated world, screenshots, key replay
```

Dependencies point one way and are checked by `scripts/check-boundaries.mjs`. The engine does not know which agent, if any, consumes a session. Another tool can read a session or an export with any JSON reader.

## Session lifecycle

1. `review` validates the URL and creates `sessions/<id>/session.json`. It writes a short-lived `launch.json` and spawns a detached daemon, then returns. The daemon outlives the command.
2. The daemon deletes `launch.json` and writes `control.token` and `runtime.json`. It launches the browser and opens two pages:
   - the **recorder page** on the tool's own origin;
   - the **review page**, the URL under review.
3. On every review page, through its own CDP session, the daemon:
   - adds a binding limited to the `frontend-cite` isolated world;
   - registers the overlay script for every new document in that world;
   - accepts binding calls only from that world's context in the main frame.
4. A gesture flows like this:
   - the overlay resolves the element under the pointer and sends `begin` with a page snapshot;
   - the engine reserves an FR id synchronously and writes a draft;
   - the screenshot and the microphone start run in parallel;
   - the engine re-measures the element to detect view changes;
   - `end` stops the recording, writes the WAV, marks the citation complete and queues transcription.
   - A short tap sends `tap` instead: the engine replays the key as trusted input and releases the id.
5. `finish` interrupts gestures in progress, waits for writes and (up to a limit) for transcription. It then closes the browser, releases the microphone, marks the session closed, deletes the token and exits.

## Files of a session

```
sessions/s-20261226-ab12cd/
  session.json            index: state, allowed origins, citation ids
  citations/FR-001.json   one file per citation (atomic writes)
  assets/FR-001.png       screenshot at key press (device pixels)
  assets/FR-001.wav       16 kHz mono PCM
  runtime.json            daemon pid, endpoint, state
  control.token           only while running
  daemon.log              local diagnostics
  exports/<timestamp>/    exports, when no --out is given
```

## Recovery

Each citation is written as a draft at key press and updated as evidence arrives. If the daemon dies, `status` finds the session marked active with no live process and reports it as `crashed`. Finished citations stay intact; drafts are listed as recoverable.

## Extension points

- **Browser:** `packages/browser-playwright` is the only package that knows Playwright.
- **Transcription:** implement `TranscriptionProvider` (`available`, `transcribe`).
- **Agents:** consume `--json` output and the files above. MCP, live mode, comparative citations and behaviour sequences are planned as optional adapters on top of the same contract.

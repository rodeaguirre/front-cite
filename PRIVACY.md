# Privacy

Frontend Cite is local-first. This document describes what it stores, where, and for how long.

## What is captured

Nothing is captured until you start a citation (hold Space, V or Shift+Space, or press Ctrl+Shift+Space). For each citation:

- **Page context:** origin, path, query **keys** (never values), page title, viewport, scroll and zoom.
- **Target:** the element under the pointer and its closest interactive ancestor: tag, role, accessible name, position, a few CSS properties and candidate locators. Form field **values are never read.**
- **Screenshot** of the visible viewport at the moment you pressed the key, without the overlay. Password fields, payment-card fields and elements marked `data-frontend-cite-mask` are masked. Add your own selectors with `--mask` or `maskSelectors`.
- **Audio** while the key is held, as 16 kHz mono WAV.
- **Transcript**, if local transcription is configured. Your edits are stored separately; the original is never overwritten.

Not captured: continuous screen recording, keystrokes, mouse movement history, cookies, local storage, tokens or network traffic.

## Where it is stored

In your data folder (see the README), under `sessions/<session-id>/`. Never inside your project. Browser profiles live in `profiles/` only if you use `--profile`; otherwise a temporary profile is discarded when the session ends. Models go in `models/` only if you put one there. Each session also keeps a local `daemon.log` for diagnostics; it can contain page URLs and error messages, is never exported and is deleted with the session.

## Microphone

The microphone is used by a page that belongs to the tool, never by the site you review. In the default `cold` mode it opens when a citation starts and is released when it ends. In `warm` mode it stays open for the session, and audio outside citations is kept only in a 250 ms rolling buffer in memory. It is always released when the session finishes.

## Network

The engine makes no network requests of its own: no telemetry, no update checks, no remote transcription. The browser loads the pages you visit, as any browser would. Remote transcription, if it is ever added, will require an explicit opt-in.

## Sharing

Exports contain only the citations and evidence types you choose. Audio is excluded by default. **Screenshots can contain personal data**: review them before sharing. Exports never include credentials, the control token or the raw start URL.

## Retention and deletion

Sessions stay until you delete them:

```
frontend-cite delete <session> --yes
```

To remove everything, delete the data folder. Browser caches live inside the profile folders and are deleted with them.

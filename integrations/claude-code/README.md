# Frontend Cite for Claude Code

This plugin lets Claude Code open a Frontend Cite review and triage the citations in batch. It contains no capture logic: it calls the standalone `frontend-cite` CLI (0.1.x), which must be installed separately and also works without Claude.

- `/frontend-cite:review [url]` opens a review session.
- `/frontend-cite:triage [session]` finishes it and proposes grouped changes.
- The `frontend-cite` skill also triggers on requests like "open a frontend review".

`scripts/fc.mjs` finds a compatible CLI through `FRONTEND_CITE_BIN` (a path to `bin/frontend-cite.js`) or the global npm install. It never downloads anything.

See the [main README](../../README.md) for installation and privacy.

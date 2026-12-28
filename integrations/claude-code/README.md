# Frontend Cite for Claude Code

This plugin lets Claude Code open a Frontend Cite review and triage the citations in batch. It contains no capture logic: it starts the `frontend-cite` MCP server of the standalone CLI (0.2.x), which must be installed separately and also works without Claude.

- `/frontend-cite:review [url]` opens a review session.
- `/frontend-cite:triage [session]` finishes it and proposes grouped changes.
- The `frontend-cite` skill also triggers on requests like "open a frontend review".
- The `frontend-cite` MCP server gives Claude typed tools, and shows screenshots as images.

`scripts/fc.mjs` finds a compatible CLI through `FRONTEND_CITE_BIN` (a path to `bin/frontend-cite.js`) or the global npm install, and runs it without a shell. It never downloads anything.

The skill is shared with the Codex plugin; its source is `integrations/skill/frontend-cite/SKILL.md`.

See the [main README](../../README.md) for installation and privacy.

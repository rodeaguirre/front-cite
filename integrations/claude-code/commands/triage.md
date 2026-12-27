---
description: Finish a Frontend Cite session and turn its citations into grouped change proposals
argument-hint: '[session-id]'
allowed-tools: Bash(node:*), Read
---

Finish and triage a Frontend Cite session following the `frontend-cite` skill, sections 2 and 3.

Session from the user: `$ARGUMENTS` (when empty, the CLI uses the running or latest session).

1. `node "${CLAUDE_PLUGIN_ROOT}/scripts/fc.mjs" finish $ARGUMENTS --json`
2. `node "${CLAUDE_PLUGIN_ROOT}/scripts/fc.mjs" show $ARGUMENTS --json`
3. Read only the evidence you need, then present one card per group with the FR ids.
4. Do not edit code in this command. Ask which proposals the user approves.

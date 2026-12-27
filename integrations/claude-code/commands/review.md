---
description: Open a Frontend Cite review of a web page (point, speak, keep browsing)
argument-hint: '[url] [--profile <name>]'
allowed-tools: Bash(node:*), Read
---

Open a Frontend Cite review session following the `frontend-cite` skill, section 1.

Arguments from the user: `$ARGUMENTS`

- First check transcription as in the skill (section 1, step 0) and offer `setup-transcription` if it is missing. Never pass `--yes` without the user's explicit consent.
- If the arguments contain a URL, pass it with `--url`. Pass `--profile <name>` only if present in the arguments.
- Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/fc.mjs" review ... --json` and report the session id and the gestures.
- Do not poll the session. Wait for the user to say they are done, then follow section 2 of the skill.

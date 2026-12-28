# Changelog

## 0.2.0 (unreleased)

- `frontend-cite mcp`: local MCP server on stdio for coding agents, with screenshots as images. No new dependencies.
- One agent-neutral skill shared by the Claude Code and Codex plugins; Codex plugin and marketplace added.
- Notes panel: listen to a note, go back to the cited place, live transcript updates.
- Allow another site mid-session (notice, Alt+Shift+A); shortcuts win over page accesskeys.
- `setup-transcription` installs a pinned, checksum-verified whisper.cpp and base model after confirmation.
- Fixes: screenshots no longer include the overlay pill; region selection with touchpads and drags already in progress.

## 0.1.0 (unreleased)

First pre-release.

- Engine: element, region and viewport citations with a screenshot at key press, local WAV audio and optional local transcription (whisper.cpp).
- Overlay in a CDP isolated world: key gestures, region selection, highlight, notes panel, pause, protection for fields and IME.
- Recorder page on its own origin; the reviewed site never gets the microphone.
- CLI: `review`, `status`, `list`, `finish`, `show`, `export`, `edit`, `transcribe`, `resolve`, `interpret`, `delete`, `doctor`, all with `--json`.
- Session process that survives the command; local control channel with a per-session token.
- Evidence contract 1.0 with JSON Schemas; exports readable without the tool.
- Claude Code plugin with a batch triage skill.
- Synthetic demo CRM, unit and end-to-end suites, spikes and measurements.

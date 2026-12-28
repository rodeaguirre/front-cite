---
description: Open a Frontend Cite review of a web page (point, speak, keep browsing)
argument-hint: '[url] [--profile <name>]'
---

Open a Frontend Cite review following the `frontend-cite` skill, section 1.

Arguments from the user: `$ARGUMENTS`

- Check transcription first (`doctor`) and offer `setup_transcription` if it is missing. Never confirm downloads without the user's explicit yes.
- If the arguments contain a URL, call `open_review` with it. Pass `profile` only if the arguments name one.
- Report the session id and the gestures. Do not poll the session: wait for the user to say they are done, then follow section 2 of the skill.

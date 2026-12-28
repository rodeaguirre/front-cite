---
description: Finish a Frontend Cite session and turn its citations into grouped change proposals
argument-hint: '[session-id]'
---

Finish and triage a Frontend Cite session following the `frontend-cite` skill, sections 2 and 3.

Session from the user: `$ARGUMENTS` (when empty, the running or latest session is used).

1. `finish_review`, then `list_citations`.
2. Read only the evidence you need with `get_citation`, then present one card per group with the FR ids.
3. Do not edit code in this command. Ask which proposals the user approves.

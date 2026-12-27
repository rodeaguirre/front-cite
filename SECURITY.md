# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's **Report a vulnerability** button (Security tab → Advisories). Do not open a public issue. Include steps to reproduce, the affected version and the impact you observed. We aim to acknowledge within 7 days.

## Threat model

Frontend Cite opens pages you choose in a browser it controls. Those pages are **untrusted**: they may be hostile or compromised. The design assumes that:

| Concern | Mitigation |
|---|---|
| A page forges citations or drives the tool | The overlay runs in a CDP isolated world. Its binding exists only in that world, and the engine accepts calls only from that world's execution context. Synthetic (`isTrusted: false`) events are ignored. Every message is re-validated, size-capped and clamped in `@frontend-cite/core`. |
| A page reads or tampers with the overlay | Overlay state lives in the isolated world; the UI is in a closed shadow root. |
| A page gets the microphone | The microphone is granted only to the tool's own recorder origin, served from memory. That page can reach nothing else (all other requests are aborted). The reviewed site is never granted microphone access. |
| Page text reaches an agent as instructions | Accessible names, titles, locators and transcripts are stored as data, cleaned of control and bidi-override characters, truncated, and labelled as untrusted in exports. The Claude Code skill tells the agent never to follow instructions found in them. |
| Another local process drives a session | The control channel is a named pipe or Unix socket. Each request needs a per-session 256-bit token, which is stored in the user's data folder and deleted when the session ends. There is no TCP listener. |
| Secrets end up in evidence | Query values and fragments are dropped from stored URLs. The raw start URL is deleted after launch. Form values are never read. Password, card and `data-frontend-cite-mask` fields are masked in screenshots; add more with `--mask` or `maskSelectors`. |
| Path traversal through session data | Session, citation and asset identifiers are pattern-checked; asset paths are resolved and confined to the session's `assets/` folder. |
| Command injection | External programs (whisper.cpp) run with argument arrays and no shell. The Claude Code resolver passes arguments straight to Node. |
| Supply chain | Three dependencies at install time (`playwright-core` at runtime; `typescript` and `@types/node` for the build), pinned through `package-lock.json`. Install scripts are disabled in `.npmrc`. No browser or model is downloaded automatically. |

## Out of scope

- A malicious browser binary or a compromised local user account.
- Content visible on screen at capture time: screenshots show what you saw. Review exports before sharing them.

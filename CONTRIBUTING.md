# Contributing

Thanks for helping. The guiding rule for every decision: **point, speak and keep browsing** must stay effortless.

## Setup

```
npm ci
npm test
npm run test:e2e
```

End-to-end tests need Edge or Chrome. Pick one with `FC_CHANNEL=msedge|chrome`, and use `FC_HEADED=1` to watch the browser.

## Ground rules

- **Synthetic data only.** Examples, fixtures and screenshots must use generated data. Never commit real sessions, recordings, screenshots of real products, credentials or personal data.
- **Dependencies flow one way** (`npm run check:boundaries`): `core` depends on nothing; `overlay` has no imports; `voice` → `core`; `browser-playwright` → `core`, `overlay`, `voice`; `cli` → all of them. Agent-specific code lives only in `integrations/`.
- **The contract is versioned.** Changes to citation or export fields need a `schemas/` update, a note in [docs/contract.md](docs/contract.md) and a changelog entry. Removing or renaming a field requires a new `schemaVersion` and a migration note.
- **Page content is untrusted.** Validate anything that crosses from the overlay to the engine in `parseOverlayMessage`.
- **New dependencies need a reason.** Prefer the Node standard library. Never add install scripts.
- Keep commits focused, with a message that explains why.

## Reporting bugs

Include your OS, browser and version, the `frontend-cite doctor --json` output and steps to reproduce on the demo app (`npm run demo`) if possible. Do not attach real sessions.

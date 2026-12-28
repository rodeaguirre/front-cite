# Frontend Cite

Cite parts of a web interface while you use it, the way you would quote a message to reply to it. Point at something, hold a key, say what is wrong, keep browsing. Frontend Cite remembers what you were looking at when you said "this". When you are done, you get a session of citations that a person or an agent can turn into verifiable changes.

- **No browser extension.** It opens a separate Edge or Chrome window, controlled through Playwright.
- **No changes to the app under review.** Only a URL is needed, so it also works when you have no source code.
- **No AI account, API key or network call.** Capture, storage and optional transcription all run on your machine. Claude Code is the first adapter, but the engine does not need it.
- **No continuous recording.** Evidence is captured only while you hold a citation key. There is no keystroke log and no mouse trail.

> Status: **0.2.0, pre-release. Tested on Windows only** (Windows 11 with Edge). macOS and Linux may work but have not been tried; reports are welcome. It is not on npm yet: install from a checkout (below). See [Platforms](#platforms).

Español: [docs/guia-es.md](docs/guia-es.md)

## How it works

```
frontend-cite review --url http://localhost:3000
```

This opens a visible browser window and returns a session id. A background process owns the browser, so the session keeps running after the command returns (and after an agent's turn ends).

| Gesture | Result |
|---|---|
| Mouse alone | Browse, select text, drag, scroll: nothing changes |
| Hold **Space** | Fixes the element under the pointer when pressed, records while held, saves on release |
| Hold **V** and drag | Starts the voice note with V. The drag sets the corners. Releasing the mouse fixes the area; releasing V ends the note. On a touchpad you can release V before dragging: the note stays open and the next drag marks the area |
| Hold **Shift+Space** | Cites the whole visible view, including any open panel or modal |
| **Ctrl+Shift+Space** | Cites the element under the pointer even while typing in a field |
| **Esc** | Cancels the citation in progress and discards its material |
| **Alt+R** | Notes panel: edit (the original transcript is kept), listen to the audio, go back to the cited place, delete, Ctrl+Z to undo, Esc to close |
| **Alt+P** | Pause or resume |
| **Alt+Shift+A** | On a site the session does not cover yet (shown by a notice at the bottom left), allow citing there too |

A session cites only on the site it started on (and any `--allow-origin`). On another site, such as a different subdomain, a notice says so and nothing is captured until you allow that site with its button or Alt+Shift+A; the page is not reloaded.

Typing is protected. Inside inputs, text areas, editors and IME composition, Space and V behave normally. A quick tap of Space or V (under 250 ms) is given back to the page, so scrolling and activating a button still work. A keyboard user who moved focus with Tab or the arrow keys keeps Space for activating controls.

While you speak you can move the mouse anywhere: the citation stays tied to the element and view at the moment you pressed the key. The screenshot is taken at that moment, before any highlight is drawn and with the overlay hidden.

When you are done:

```
frontend-cite finish <session>
frontend-cite export <session> --ids FR-002
```

The export is a folder with `citations.md`, `citations.json` and the assets they reference through relative paths. Audio is left out unless you pass `--audio`. `--no-screenshots` and `--no-transcripts` leave out more. A closed session can be read without a browser or server, by any JSON reader; see [`examples/read_export.py`](examples/read_export.py).

## Install from a checkout

Requirements: Node.js 22+, and Microsoft Edge or Google Chrome. On Windows 11, Edge is already installed, so nothing else is downloaded.

```
git clone <this repository>
cd frontend-cite
npm ci
npm run build
npx frontend-cite doctor
```

Inside the checkout, run the CLI as `npx frontend-cite …`. To install it for every folder, build one self-contained package and install it globally:

```
node scripts/pack-cli.mjs dist-pack
npm install -g --ignore-scripts ./dist-pack/frontend-cite-0.2.0.tgz
frontend-cite doctor
```

Once the package is published to npm, `npm install -g frontend-cite` will do the same.

`npm ci` installs three packages: TypeScript and Node type definitions for the build, and `playwright-core`, which does not bundle a browser. Install scripts are disabled in [`.npmrc`](.npmrc).

`doctor` checks Node, the browser, the data folder, and the optional transcription setup. `frontend-cite doctor --mic` opens a short recording test.

### Optional: local transcription

Without transcription, every citation keeps its screenshot and audio, and you can type the note in the panel (Alt+R) or with `frontend-cite edit`. On Windows x64, one command installs it:

```
frontend-cite setup-transcription        # shows what it would download (~157 MB) and stops
frontend-cite setup-transcription --yes  # downloads, checks SHA-256, configures
```

It fetches a pinned whisper.cpp CPU build (~9 MB) and the multilingual base model (~148 MB), both MIT-licensed, into the data folder. Then `frontend-cite transcribe <session>` transcribes earlier sessions. On other platforms, or to do it by hand:

1. Install [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and put `whisper-cli` on your PATH, or set `transcription.bin` in the config file.
2. Download a multilingual ggml model, for example `ggml-base.bin` (about 148 MB, Spanish and English), and save it as `<data folder>/models/ggml-base.bin`, or set `transcription.model`. `doctor` prints the exact path and the current download location. Nothing is downloaded automatically.

## Use it from a coding agent

The capture engine works on its own. Agents connect to it in two ways, both included:

- **MCP server.** `frontend-cite mcp` is a local Model Context Protocol server on stdio. Agents get typed tools (`open_review`, `finish_review`, `list_citations`, `get_citation` with the screenshot as an image, `record_interpretation`, `set_resolution`, `export_review`…). It opens no network port, never returns audio, and labels page and speech text as untrusted data. No tool can mark a citation as validated: only you can.
- **Skill.** One agent-neutral `SKILL.md` ([`integrations/skill`](integrations/skill/frontend-cite/SKILL.md)) teaches the workflow: check transcription, open the review, wait for you, group citations into change cards, change code only after you approve, record what was done.

Both plugins below bundle the two. They do not download the engine: they look for a compatible `frontend-cite` (0.2.x) in the global npm install, or at the path in `FRONTEND_CITE_BIN`, and run it without a shell.

### Claude Code

```
/plugin marketplace add <owner>/<this repository>
/plugin install frontend-cite@frontend-cite
```

Then say "open a frontend review" or use `/frontend-cite:review http://localhost:3000`. When you are done, say so, or run `/frontend-cite:triage`.

### Codex

```
codex plugin marketplace add <owner>/<this repository>
codex plugin add frontend-cite@frontend-cite
```

Then ask Codex to open a frontend review of your URL. The marketplace file is [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json).

### Any other MCP client

Register a stdio server with the command `frontend-cite` and the argument `mcp`.

## Commands

```
frontend-cite review [--url <url>] [--allow-origin <origin>] [--profile <name>] [--mic cold|warm] [--mask <css>]
frontend-cite status | list | finish | show | export | edit | transcribe | resolve | interpret | delete | doctor
```

Every command accepts `--json`. Run `frontend-cite --help` for details.

## Configuration

An optional `config.json` lives in the data folder:

| OS | Data folder |
|---|---|
| Windows | `%LOCALAPPDATA%\frontend-cite` |
| macOS | `~/Library/Application Support/frontend-cite` |
| Linux | `$XDG_DATA_HOME/frontend-cite` or `~/.local/share/frontend-cite` |

Set `FRONTEND_CITE_HOME` to use another folder.

```json
{
  "browser": { "channel": "auto", "executablePath": null },
  "holdMs": 250,
  "micMode": "cold",
  "lang": null,
  "maskSelectors": [".customer-email"],
  "transcription": { "provider": "whisper.cpp", "bin": null, "model": null, "language": "auto", "threads": null }
}
```

- `micMode: "cold"` (default) opens the microphone at each citation and releases it afterwards. In the measured setup, about 130 ms is lost at the start (median). `"warm"` keeps the microphone open for the whole session, which keeps the system microphone indicator on, and adds 250 ms of pre-roll so nothing is lost. See [docs/spike-report.md](docs/spike-report.md).

## Privacy

Everything stays on your machine until you export it, and you choose what goes into an export. Sessions are stored in the data folder, never inside a project. There is no telemetry. Read [PRIVACY.md](PRIVACY.md) before sharing exports: screenshots can contain personal data.

## Platforms

| Platform | Status |
|---|---|
| Windows 11 + Edge | Tested: unit and end-to-end suites, headed latency measurements, a real review with a real microphone and local whisper.cpp transcription |
| Windows 11 + Chrome | Voice spike only |
| macOS | Not tested yet |
| Linux | Not tested yet |

`setup-transcription` ships a prebuilt whisper.cpp only for Windows x64; elsewhere, install whisper.cpp yourself. The automated suites use a synthetic audio input.

## Development

```
npm ci
npm test          # build, boundary check, unit tests
npm run test:e2e  # end-to-end tests with a headless Edge/Chrome and synthetic audio
npm run demo      # synthetic demo app on http://localhost:4173/clientes
```

Architecture: [docs/architecture.md](docs/architecture.md). Evidence contract: [docs/contract.md](docs/contract.md) and [`schemas/`](schemas). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md). Security: [SECURITY.md](SECURITY.md).

## Uninstall

`npm uninstall -g frontend-cite` if you installed it globally, then delete the checkout and the data folder above, which holds sessions, profiles and models. In Claude Code: `/plugin uninstall frontend-cite@frontend-cite`.

## License

[Apache-2.0](LICENSE). Third-party components: [THIRD_PARTY.md](THIRD_PARTY.md).

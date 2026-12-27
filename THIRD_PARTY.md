# Third-party components

## Distributed with the npm packages

| Component | License | Use |
|---|---|---|
| [playwright-core](https://github.com/microsoft/playwright) | Apache-2.0 | Browser automation. Its own notices ship inside the package. |

## Development only

| Component | License |
|---|---|
| typescript | Apache-2.0 |
| @types/node | MIT |

## Used if present, never redistributed

| Component | License | Note |
|---|---|---|
| Microsoft Edge / Google Chrome | Proprietary | Uses the browser already installed |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | MIT | Optional local transcription, installed by the user |
| Whisper ggml models | MIT (original OpenAI Whisper weights) | Downloaded by the user. Check the license of any other model before using it. |

Before any future release that bundles a binary or a model, its license must be reviewed and added here.

# Genghis Pet

A 3D Grok Bot desktop buddy for Windows. A glossy coral-red companion sits on your screen, listens with offline speech-to-text, talks back with an offline voice, and sends what you said to your **real** Grok Bot.

How a conversation works:

1. You type to the pet, or hold **Ctrl+Alt+V** and speak.
2. The pet POSTs the text to a Grok Bot routine webhook (`Authorization: Bearer <key>`).
3. The routine answers and POSTs the reply to your private [ntfy.sh](https://ntfy.sh) topic.
4. The pet is subscribed to that topic, so the reply shows up in a speech bubble and is read aloud.

Speech-to-text is [whisper.cpp](https://github.com/ggerganov/whisper.cpp). Spoken replies use [Piper](https://github.com/rhasspy/piper). Both run on your PC. There is no cloud speech API and no speech API key.

Plain-English setup after you have a Windows build: see [SETUP.md](SETUP.md). The routine prompt is [ROUTINE-PROMPT.txt](ROUTINE-PROMPT.txt). Settings → "Copy routine setup prompt" fills in your reply topic.

## Screenshots

Idle, listening, and talking:

![Listening and talking](previews/v5-voice-loop.png)

![Idle](previews/idle.png)
![Listening](previews/v5-listening.png)
![Talking](previews/v5-talking.png)

Shape and color options, plus the voice settings panel (webhook and ntfy fields are empty in these previews):

![Shapes](previews/shapes.png)
![Color swatches](previews/swatches.png)
![Voice settings](previews/v5-settings-voice.png)

More frames are in [`previews/`](previews/).

## Status

This is a working v5 prototype. It has been tested:

- in a headless Linux / xvfb smoke test (fake mic → whisper → mock webhook → mock ntfy → Piper)
- under Wine, including the shipped `whisper-cli.exe`, `piper.exe`, and the koffi `SetWindowPos` bind

It has **not** yet been run on a real Windows 10/11 machine. The packaged exe is unsigned, so SmartScreen may warn on first run. If you try it on real Windows, the [SETUP.md](SETUP.md) checklist is the intended path.

## Build

You need Node.js and npm.

```sh
git clone https://github.com/izrielevan-create/genghis-desk-buddy.git
cd genghis-desk-buddy
npm install
sh scripts/fetch-voice-models.sh   # ~120 MB; whisper + Piper voice weights, not stored in git
npm start                          # run from source (the full Windows voice loop needs Windows or Wine)
npm test                           # unit tests (chat client + voice helpers)
npm run package:win                # portable Windows x64 zip → ../genghis-pet-release/
```

The release zip is **not** part of this repository. `npm run test:all` also packs the zip, checks it, and runs the Wine/xvfb checks when those tools are present. `scripts/previews.sh` redraws the preview PNGs (Linux + xvfb).

## Voice models

The engines (Windows `whisper-cli.exe`, `piper.exe`, and their DLLs) are in `voice/win/`. The **model files** are not. After a clone, run `sh scripts/fetch-voice-models.sh`, which downloads and checksums:

- `voice/models/ggml-base.en-q5_1.bin` — whisper.cpp English model, q5_1 (~57 MB) from [ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp)
- `voice/models/en_US-ryan-medium.onnx` — Piper US English male voice, v1.0.0 (~60 MB) from [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices)

The Piper config `en_US-ryan-medium.onnx.json` is already in the repo. See [voice/models/README.md](voice/models/README.md).

Without those files the pet still runs; it falls back to Windows System.Speech (PowerShell) for listening and to Windows voices for speech.

## Settings

On a Windows machine the live settings are written to `%APPDATA%\Genghis Pet\`:

- `config.json` — webhook URL, webhook key, ntfy topic, options (plain text; the key is never written to the log)
- `state.json` — position, last reply id, last 20 messages

Those files are not in this repo. [config.example.json](config.example.json) shows the shape with empty webhook, key, topic, and token fields. Do not commit a filled-in config.

## Privacy

- Your voice never leaves the PC. Only the transcript goes to **your own** Grok Bot routine.
- Replies travel through ntfy.sh. Anyone who knows the topic name can read it, so treat the topic as a password. ntfy keeps messages for about 12 hours ([ntfy privacy](https://docs.ntfy.sh/privacy/)).
- The routine prompt tells Genghis never to put passwords, codes, keys, or other private values in an ntfy reply.

## Features (short list)

- Transparent, frameless, always-on-top window. Clicks pass through except on the character and its bubbles.
- Tray menu, remembered position, optional wander, sleep after idle, dance, desktop-only (behind other windows) vs stay on top.
- Procedural 3D Grok Bot shape (teardrop default, plus blob, pebble, squircle, and others) with color swatches.
- Optional rigged `.glb` character. Bundled RobotExpressive, or any `.glb` path.
- Chat with **Ctrl+Alt+Space** or a double-click. Voice with **Ctrl+Alt+V**.

## Credits and licenses

- **App code** in this repository: MIT. See [LICENSE](LICENSE).
- **Character design:** the Grok Bot avatar shape family. The teardrop outline is traced from the owner's Grok Bot icon (`src/assets/icon-source.png`, via `scripts/trace-icon.py`); the 3D geometry is procedural three.js.
- **[three.js](https://github.com/mrdoob/three.js)** (MIT), vendored in `src/vendor/three` with its LICENSE.
- **[whisper.cpp](https://github.com/ggerganov/whisper.cpp)** (MIT), Windows build b5907, shipped under `voice/win/whisper/`. The English weights are a converted [OpenAI Whisper](https://github.com/openai/whisper) model (MIT).
- **[Piper](https://github.com/rhasspy/piper)** (MIT), Windows build 2023.11.14-2, shipped under `voice/win/piper/`.
- **Piper voice `en_US-ryan-medium`** (v1.0.0 config): trained on the [RyanSpeech](https://www.kaggle.com/datasets/roholazandie/ryanspeech) corpus. The official model card lists **CC BY-NC-SA 4.0** (attribution, non-commercial, share-alike). That voice is for personal and non-commercial use. Fine-tuned from the U.S. English lessac medium voice. Source: [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices/blob/v1.0.0/en/en_US/ryan/medium/MODEL_CARD).
- **RobotExpressive** (optional character) by Tomás Laulhé ([Quaternius](https://www.patreon.com/quaternius)), CC0 1.0, with modifications by Don McCurdy. From the three.js examples (`examples/models/gltf/RobotExpressive`).
- **[koffi](https://koffi.dev/)** 2.9.2 (MIT), vendored in `src/vendor/koffi`, used on Windows to sink the window in desktop-only mode.
- **[Electron](https://www.electronjs.org/)** (MIT).
- App-local Visual C++ 2015–2022 runtime DLLs (`msvcp140`, `vcruntime140`, `vcruntime140_1`, `vcomp140`) ship next to the voice engines so nothing extra has to be installed on Windows. Those are Microsoft redistributables.

## On top vs desktop only

`config.layer`: `top` (default, always-on-top) or `desktop`. Desktop mode turns always-on-top off and, on Windows, calls `SetWindowPos(..., HWND_BOTTOM, ...)` through koffi. Electron can't pin a window to the wallpaper, so "desktop only" means the bottom of the normal window stack. Clicking him or opening chat raises him until he loses focus. Win+D may hide him (Tray → Show Genghis brings him back).

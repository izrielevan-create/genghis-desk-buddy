# Voice models (not in git)

The speech-to-text and spoken-voice **weights** are too large for GitHub and are
not committed. The Windows engines under `voice/win/` (whisper.cpp and Piper)
are included. After you clone, run this from the repo root:

```
sh scripts/fetch-voice-models.sh
```

That downloads:

| File | What it is | Official source |
|---|---|---|
| `ggml-base.en-q5_1.bin` (~57 MB) | whisper.cpp English model, q5_1 | [ggerganov/whisper.cpp](https://huggingface.co/ggerganov/whisper.cpp) |
| `en_US-ryan-medium.onnx` (~60 MB) | Piper US English male voice | [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices) (`v1.0.0`) |

`en_US-ryan-medium.onnx.json` (the Piper voice config) is already in this folder.
The script checks SHA-256 so you get the same files this project was tested with.

**License note:** the Ryan voice is CC BY-NC-SA 4.0 (non-commercial, share-alike).
See the root README.

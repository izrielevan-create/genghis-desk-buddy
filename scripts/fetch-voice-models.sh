#!/bin/sh
# Download the whisper.cpp and Piper voice weights into voice/models/.
# Run from the repo root, or from anywhere: sh scripts/fetch-voice-models.sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
DEST="$ROOT/voice/models"
mkdir -p "$DEST"

# Official upstream files this project was tested with (SHA-256).
WHISPER_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q5_1.bin"
WHISPER_FILE="ggml-base.en-q5_1.bin"
WHISPER_SHA="4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f"

PIPER_URL="https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/medium/en_US-ryan-medium.onnx"
PIPER_FILE="en_US-ryan-medium.onnx"
PIPER_SHA="abf4c274862564ed647ba0d2c47f8ee7c9b717d27bdad9219100eb310db4047a"

PIPER_JSON_URL="https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_US/ryan/medium/en_US-ryan-medium.onnx.json"
PIPER_JSON_FILE="en_US-ryan-medium.onnx.json"

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    echo "Need sha256sum or shasum to verify downloads." >&2
    exit 1
  fi
}

fetch() {
  url=$1
  dest=$2
  expect=$3
  if [ -f "$dest" ] && [ -n "$expect" ]; then
    got=$(sha256_of "$dest")
    if [ "$got" = "$expect" ]; then
      echo "Already present: $dest"
      return 0
    fi
    echo "Checksum mismatch for $dest, re-downloading."
    rm -f "$dest"
  elif [ -f "$dest" ] && [ -z "$expect" ]; then
    echo "Already present: $dest"
    return 0
  fi
  echo "Downloading $url"
  tmp="$dest.part"
  if command -v curl >/dev/null 2>&1; then
    curl -L --fail --retry 5 --retry-delay 3 -o "$tmp" "$url"
  elif command -v wget >/dev/null 2>&1; then
    wget -O "$tmp" "$url"
  else
    echo "Need curl or wget to download voice models." >&2
    exit 1
  fi
  if [ -n "$expect" ]; then
    got=$(sha256_of "$tmp")
    if [ "$got" != "$expect" ]; then
      echo "SHA-256 mismatch for $dest" >&2
      echo "expected $expect" >&2
      echo "got      $got" >&2
      rm -f "$tmp"
      exit 1
    fi
  fi
  mv "$tmp" "$dest"
  echo "Saved $dest"
}

fetch "$WHISPER_URL" "$DEST/$WHISPER_FILE" "$WHISPER_SHA"
fetch "$PIPER_URL" "$DEST/$PIPER_FILE" "$PIPER_SHA"
if [ ! -f "$DEST/$PIPER_JSON_FILE" ]; then
  fetch "$PIPER_JSON_URL" "$DEST/$PIPER_JSON_FILE" ""
fi

echo "Voice models ready in $DEST"

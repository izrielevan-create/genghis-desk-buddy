#!/bin/sh
# Runs the SHIPPED Windows binaries under Wine with Wine's own VC++ runtime disabled,
# proving the app-local DLL set in the zip is complete. Also loads koffi.node in Windows Node.
# Usage: sh scripts/wine-check.sh <unzipped GenghisPet-win32-x64 folder>
set -e
APP="${1:?unzipped app folder}"; V="$APP/resources/voice"
export WINEPREFIX="${WINEPREFIX:-/workspace/wine-test/prefix}" WINEDEBUG=-all WINEDLLOVERRIDES="msvcp140,vcruntime140,vcruntime140_1,vcomp140=n"
TMPW=/workspace/wine-test/run; mkdir -p "$TMPW"; fail=0
echo "Genghis here. Wine check." | wine "$V/win/piper/piper.exe" --model "$V/models/en_US-ryan-medium.onnx" --output_file "Z:$TMPW/tts.wav" >/dev/null 2>&1 || true
if [ -s "$TMPW/tts.wav" ]; then echo "PASS  piper.exe (Windows build) made speech: $(stat -c%s "$TMPW/tts.wav") bytes"; else echo "FAIL  piper.exe"; fail=1; fi
ffmpeg -loglevel error -y -i "$TMPW/tts.wav" -ar 16000 -ac 1 -c:a pcm_s16le "$TMPW/tts16.wav"
T=$(wine "$V/win/whisper/whisper-cli.exe" -m "$V/models/ggml-base.en-q5_1.bin" -f "Z:$TMPW/tts16.wav" -nt -np -l en -t 4 --prompt "Genghis, Izriel, Grok Bot, chief." 2>/dev/null | tr -d '\r' | xargs)
case "$(echo "$T" | tr 'A-Z' 'a-z')" in *wine*check*) echo "PASS  whisper-cli.exe (Windows build) heard: \"$T\"";; *) echo "FAIL  whisper-cli.exe heard: \"$T\""; fail=1;; esac
NODE=/workspace/wine-test/node-v22.12.0-win-x64/node.exe
if [ -f "$NODE" ]; then
  KO="$APP/resources/app.asar.unpacked/src/vendor/koffi/win32_x64/koffi.node"
  mkdir -p "$TMPW/koffi/win32_x64"; cp "$KO" "$TMPW/koffi/win32_x64/"
  # extract-file writes into the CURRENT directory, so do it inside the temp folder (never in the repo)
  ASAR_JS="$(cd "$(dirname "$0")/.." && pwd)/node_modules/@electron/asar/bin/asar.mjs"; APP_ABS="$(cd "$APP" && pwd)"
  (cd "$TMPW/koffi" && rm -f index.js package.json && node "$ASAR_JS" extract-file "$APP_ABS/resources/app.asar" src/vendor/koffi/index.js && node "$ASAR_JS" extract-file "$APP_ABS/resources/app.asar" src/vendor/koffi/package.json) >/dev/null 2>&1
  cat > "$TMPW/k.js" <<'J'
const out = 'Z:/workspace/wine-test/run/koffi.txt';
try { const k = require('Z:/workspace/wine-test/run/koffi/index.js'); const u = k.load('user32.dll');
  const SWP = u.func('bool __stdcall SetWindowPos(intptr_t hWnd, intptr_t hWndInsertAfter, int X, int Y, int cx, int cy, uint32_t uFlags)');
  const GDW = u.func('intptr_t __stdcall GetDesktopWindow()');
  require('fs').writeFileSync(out, 'ok ' + k.version + ' desktop=' + GDW() + ' swp=' + typeof SWP);
} catch (e) { require('fs').writeFileSync(out, 'err ' + e.message); }
J
  rm -f "$TMPW/koffi.txt"; WINEDLLOVERRIDES= wine "$NODE" "Z:$TMPW/k.js" >/dev/null 2>&1 || true
  R=$(cat "$TMPW/koffi.txt" 2>/dev/null); case "$R" in ok*) echo "PASS  shipped koffi.node loads in Windows Node and binds user32 SetWindowPos ($R)";; *) echo "FAIL  koffi: $R"; fail=1;; esac
fi
[ $fail = 0 ] && echo "WINE CHECK PASSED" || { echo "WINE CHECK FAILED"; exit 1; }

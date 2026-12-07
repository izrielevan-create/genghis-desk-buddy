#!/bin/sh
# Full box test pass: unit tests -> headless Electron end-to-end voice smoke -> build zip -> package check -> Wine check.
cd "$(dirname "$0")/.." || exit 1
export GENGHIS_VOICE_BIN_DIR="${GENGHIS_VOICE_BIN_DIR:-/workspace/voice-deps/linbin}"
set -e
echo "== 1/5 unit tests"; node --test test/*.test.js
echo "== 2/5 electron e2e voice smoke (xvfb)"; node scripts/smoke-e2e.js
echo "== 3/5 build windows zip"; node scripts/package-win.js
echo "== 4/5 package check"; node scripts/check-package.js
echo "== 5/5 wine check of shipped windows binaries"; sh scripts/wine-check.sh ../genghis-pet-release/GenghisPet-win32-x64
echo "ALL TESTS PASSED"

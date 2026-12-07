#!/bin/sh
# Renders still previews of the procedural Genghis blob into ./previews (needs xvfb on Linux)
cd "$(dirname "$0")/.." && xvfb-run -a -s "-screen 0 1280x800x24" env GENGHIS_PREVIEW_DIR="$PWD/previews" npx electron --no-sandbox --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader .

#!/usr/bin/env bash
# Compila o tf-audio.exe (Windows x64) a partir do Linux, usando o Zig como compilador C++.
# Requisito: pip install ziglang==0.15.2
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
python3 -m ziglang c++ \
  -target x86_64-windows-gnu \
  -O2 -std=c++17 -municode \
  -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers \
  tf-audio.cpp -o dist/tf-audio.exe \
  -lole32 -loleaut32 -lmmdevapi -luuid -lwinmm -lversion
rm -f dist/tf-audio.pdb dist/tf-audio.lib
echo "ok: dist/tf-audio.exe ($(du -h dist/tf-audio.exe | cut -f1))"

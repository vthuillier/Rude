#!/bin/sh
# Réinstalle tout ce qui n'est pas dans git (outils, environnements, modèles, environ 13 Go), dans ce dossier.
# Sans danger si on le relance : ce qui est déjà là est gardé. Prérequis Homebrew : ffmpeg uv whisper.cpp blender ollama.
set -eu
cd "$(dirname "$0")/.."
RACINE="$(pwd -P)"
export UV_CACHE_DIR="$RACINE/.cache/uv" UV_PYTHON_INSTALL_DIR="$RACINE/outils/python"
export HF_HOME="$RACINE/modeles/hf" HF_HUB_DISABLE_TELEMETRY=1
mkdir -p outils modeles/whisper projets

npm ci
swiftc -O natif/detourer.swift -o outils/detourer
(cd python/audio && uv sync --frozen)
(cd python/trois_d && uv sync --frozen)

[ -d outils/TripoSR ] || git clone -q https://github.com/VAST-AI-Research/TripoSR.git outils/TripoSR
git -C outils/TripoSR checkout -q 107cefdc244c39106fa830359024f6a2f1c78871

HF="python/audio/.venv/bin/hf"
for m in $(node -p "const m=require('./config/rude.json').modeles;[m.voix,m.calage,m.musique,m.bruitage,m.trois_d].join(' ')"); do "$HF" download "$m"; done
"$HF" download facebook/dino-vitb16 config.json

W=modeles/whisper/ggml-large-v3-turbo-q5_0.bin
[ -f "$W" ] || { curl -fL -o "$W.partiel" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$(basename "$W")" && mv "$W.partiel" "$W"; }
./bin/rude docteur

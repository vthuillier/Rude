#!/bin/sh
# Réinstalle tout ce qui n'est pas dans git (outils, environnements, modèles, environ 24 Go), dans ce dossier.
# Sans danger si on le relance : ce qui est déjà là est gardé. Prérequis Homebrew : ffmpeg uv whisper.cpp blender ollama.
set -eu
cd "$(dirname "$0")/.."
RACINE="$(pwd -P)"
export UV_CACHE_DIR="$RACINE/.cache/uv" UV_PYTHON_INSTALL_DIR="$RACINE/outils/python"
export HF_HOME="$RACINE/modeles/hf" HF_HUB_DISABLE_TELEMETRY=1
mkdir -p outils modeles/whisper projets

npm ci
# Atelier (images et clips) : le dossier voisin s'il existe, sinon le sous-module.
if [ ! -f ../atelier/src/providers/drawthings/client.ts ]; then
  git submodule update --init atelier
  (cd atelier && npm ci)
fi
swiftc -O natif/detourer.swift -o outils/detourer
swiftc -O natif/visages.swift -o outils/visages
swiftc -O natif/personne.swift -o outils/personne
swiftc -O natif/redresser.swift -o outils/redresser
(cd python/audio && uv sync --frozen)
(cd python/trois_d && uv sync --frozen)
(cd python/rythme && uv sync --frozen)

[ -d outils/TripoSR ] || git clone -q https://github.com/VAST-AI-Research/TripoSR.git outils/TripoSR
git -C outils/TripoSR checkout -q 107cefdc244c39106fa830359024f6a2f1c78871
# TripoSG (MIT), sans triposg/flashvdm : sa licence Tencent exclut l'Union européenne. Rude ne s'en sert pas.
if [ ! -d outils/TripoSG ]; then
  git clone -q --filter=blob:none --no-checkout https://github.com/VAST-AI-Research/TripoSG.git outils/TripoSG
  git -C outils/TripoSG sparse-checkout set --no-cone '/LICENSE' '/NOTICE' '/README.md' '/triposg/' '!/triposg/flashvdm/'
fi
git -C outils/TripoSG checkout -q a2fce33522cebc080247ad35ab811aeeedc19581

HF="python/audio/.venv/bin/hf"
for m in $(node -p "const m=require('./config/rude.json').modeles;[m.voix,m.voixFr,m.calage,m.musique,m.bruitage,m.trois_d].join(' ')"); do "$HF" download "$m"; done
"$HF" download facebook/dino-vitb16 config.json
"$HF" download "$(node -p "require('./config/rude.json').modeles.trois_d_fin")" --revision "$(node -p "require('./config/rude.json').modeles.trois_d_fin_revision")"
# Débruitage de la voix (rude nettoyer) : MossFormer2 (Apache 2.0), DeepFilterNet3 (MIT).
"$HF" download starkdmi/MossFormer2_SE_48K_MLX model_fp32.safetensors
"$HF" download mlx-community/DeepFilterNet-mlx v3/config.json v3/model.safetensors config.json

W=modeles/whisper/ggml-large-v3-turbo-q5_0.bin
[ -f "$W" ] || { curl -fL -o "$W.partiel" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$(basename "$W")" && mv "$W.partiel" "$W"; }
./bin/rude docteur

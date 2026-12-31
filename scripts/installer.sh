#!/bin/sh
# Réinstalle tout ce qui n'est pas dans git (outils, environnements, modèles, environ 24 Go), dans ce dossier.
# Sans danger si on le relance : ce qui est déjà là est gardé. Prérequis : les outils Apple (xcode-select --install),
# brew install node ffmpeg uv whisper-cpp ollama, et brew install --cask blender.
set -eu
cd "$(dirname "$0")/.."
RACINE="$(pwd -P)"
export UV_CACHE_DIR="$RACINE/.cache/uv" UV_PYTHON_INSTALL_DIR="$RACINE/outils/python"
export HF_HOME="$RACINE/modeles/hf" HF_HUB_DISABLE_TELEMETRY=1

# Tout vérifier avant le premier téléchargement, plutôt que d'échouer au milieu.
MANQUE=""
for c in node npm git curl ffmpeg ffprobe uv whisper-cli swiftc; do command -v "$c" >/dev/null 2>&1 || MANQUE="$MANQUE $c"; done
[ -z "$MANQUE" ] || { echo "Il manque :$MANQUE (voir les prérequis en tête de scripts/installer.sh)" >&2; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 26 ? 0 : 1)' || { echo "Node 26 au moins : brew upgrade node" >&2; exit 1; }
BLENDER="$(node -p "require('./config/rude.json').blender")"
[ -x "$BLENDER" ] || { echo "Blender absent ($BLENDER) : brew install --cask blender" >&2; exit 1; }
mkdir -p outils modeles/whisper projets

npm ci
# Atelier (images et clips) : le dossier voisin s'il existe, sinon le sous-module.
if [ ! -f ../atelier/src/providers/drawthings/client.ts ]; then
  git submodule update --init atelier
  (cd atelier && npm ci)
fi
for f in natif/*.swift; do swiftc -O "$f" -o "outils/$(basename "$f" .swift)"; done
(cd python/audio && uv sync --frozen)
(cd python/trois_d && uv sync --frozen)
(cd python/rythme && uv sync --frozen)

# Un clone interrompu n'est ni refait ni effacé d'office. Sans ce contrôle, git remonterait au dépôt de Rude.
incomplet() { echo "$1 n'est pas un clone complet (interrompu ?) : déplacez ce dossier ailleurs, puis relancez." >&2; exit 1; }
verifier_clone() { [ "$(git -C "$1" rev-parse --git-dir 2>/dev/null)" = .git ] || incomplet "$1"; }

[ -d outils/TripoSR ] || git clone -q https://github.com/VAST-AI-Research/TripoSR.git outils/TripoSR
verifier_clone outils/TripoSR
git -C outils/TripoSR checkout -q 107cefdc244c39106fa830359024f6a2f1c78871 || incomplet outils/TripoSR
# TripoSG (MIT), sans triposg/flashvdm : sa licence Tencent exclut l'Union européenne. Rude ne s'en sert pas.
if [ ! -d outils/TripoSG ]; then
  git clone -q --filter=blob:none --no-checkout https://github.com/VAST-AI-Research/TripoSG.git outils/TripoSG
fi
verifier_clone outils/TripoSG
# Posé à chaque passage : une installation interrompue juste après le clone ne doit pas tout extraire.
git -C outils/TripoSG sparse-checkout set --no-cone '/LICENSE' '/NOTICE' '/README.md' '/triposg/' '!/triposg/flashvdm/'
git -C outils/TripoSG checkout -q a2fce33522cebc080247ad35ab811aeeedc19581 || incomplet outils/TripoSG

HF="python/audio/.venv/bin/hf"
for m in $(node -p "const m=require('./config/rude.json').modeles;[m.voix,m.voixFr,m.calage,m.musique,m.bruitage,m.trois_d].join(' ')"); do "$HF" download "$m"; done
"$HF" download facebook/dino-vitb16 config.json
"$HF" download "$(node -p "require('./config/rude.json').modeles.trois_d_fin")" --revision "$(node -p "require('./config/rude.json').modeles.trois_d_fin_revision")"
# Débruitage de la voix (rude nettoyer) : MossFormer2 (Apache 2.0), DeepFilterNet3 (MIT).
"$HF" download starkdmi/MossFormer2_SE_48K_MLX model_fp32.safetensors
"$HF" download mlx-community/DeepFilterNet-mlx v3/config.json v3/model.safetensors config.json

W=modeles/whisper/ggml-large-v3-turbo-q5_0.bin
if [ ! -f "$W" ]; then
  curl -fL -o "$W.partiel" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$(basename "$W")"
  mv "$W.partiel" "$W"
fi

# Traduction de secours : le serveur Ollama doit tourner.
MODELE="$(node -p "require('./config/rude.json').ollama.modeleTraduction")"
if command -v ollama >/dev/null 2>&1 && ollama list >/dev/null 2>&1; then ollama pull "$MODELE"
else echo "Ollama arrêté ou absent : lancez-le puis « ollama pull $MODELE »" >&2; fi
# Draw Things (images, clips) s'installe à la main, avec ses modèles : docteur dit s'il répond.
./bin/rude docteur

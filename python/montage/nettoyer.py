"""Débruitage d'une voix par un modèle (mlx-audio), par tranches : la mémoire ne dépend pas de la durée.

Entrée (stdin) : {entree (WAV 48 kHz mono), sortie (WAV 48 kHz mono), modele: "deepfilternet" | "mossformer2"}.
Sortie : {echantillons}. Le fichier rendu a exactement la longueur de l'entrée.
"""

import gc
import json
import os
import sys
import tempfile
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
os.environ.setdefault("HF_HOME", str(RACINE / "modeles" / "hf"))
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

HZ = 48000
TRANCHE_S = 30
RECOUVREMENT_S = 1


def charger(nom):
    """Rend une fonction tableau 48 kHz -> tableau débruité."""
    import numpy as np

    if nom == "deepfilternet":
        from mlx_audio.sts.models.deepfilternet import DeepFilterNetModel

        modele = DeepFilterNetModel.from_pretrained()
        return lambda x: np.asarray(modele.enhance_array(x), dtype=np.float32).reshape(-1)

    from huggingface_hub import hf_hub_download
    from mlx_audio.sts.models.mossformer2_se import MossFormer2SEModel

    # Le dépôt n'a ni config.json ni model.safetensors, que le chargeur attend : on les présente.
    poids = hf_hub_download("starkdmi/MossFormer2_SE_48K_MLX", "model_fp32.safetensors")
    dossier = Path(tempfile.mkdtemp(prefix="rude-moss-"))
    (dossier / "config.json").write_text("{}")
    (dossier / "model.safetensors").symlink_to(poids)
    modele = MossFormer2SEModel.from_pretrained(str(dossier))
    (dossier / "model.safetensors").unlink()
    (dossier / "config.json").unlink()
    dossier.rmdir()
    return lambda x: np.asarray(modele.enhance(x, chunked=False), dtype=np.float32).reshape(-1)


def main():
    reponse = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    demande = json.load(sys.stdin)

    import mlx.core as mx
    import numpy as np
    import soundfile as sf

    mx.set_cache_limit(int(0.5e9))
    debruiter = charger(demande["modele"])
    tranche, rec = TRANCHE_S * HZ, RECOUVREMENT_S * HZ
    rampe = np.linspace(0.0, 1.0, rec, dtype=np.float32)

    with sf.SoundFile(demande["entree"]) as entree, \
            sf.SoundFile(demande["sortie"], "w", samplerate=HZ, channels=1, subtype="FLOAT", format="WAV") as sortie:
        total = entree.frames
        debut, queue = 0, None
        while debut < total:
            entree.seek(debut)
            x = entree.read(tranche + rec, dtype="float32")
            # Les modèles veulent au moins quelques dizaines de millisecondes : on complète puis on recoupe.
            y = debruiter(np.pad(x, (0, max(0, HZ - len(x)))))
            y = np.pad(y, (0, max(0, len(x) - len(y))))[: len(x)]
            if queue is not None:
                n = min(len(queue), len(y))
                y[:n] = queue[:n] * (1 - rampe[:n]) + y[:n] * rampe[:n]
            dernier = debut + tranche + rec >= total
            sortie.write(y if dernier else y[:tranche])
            if dernier:
                break
            queue = y[tranche:].copy()
            debut += tranche
            gc.collect()
            mx.clear_cache()
    json.dump({"echantillons": total}, reponse)
    reponse.flush()


if __name__ == "__main__":
    main()

"""Recale au mot des passages transcrits d'un long son, en un seul chargement du modèle.

Entrée (stdin) : {audio (WAV 16 kHz mono), modeleCalage, blocs: [{debut, fin, texte}]}.
Sortie : {blocs: [[{texte, debut, fin}]]}, temps comptés depuis le début du son.
Le calage lui-même vient de python/audio/generer.py.
"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "audio"))
import generer  # noqa: E402  (règle aussi HF_HOME et le mode hors ligne)


def main():
    reponse = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    demande = json.load(sys.stdin)

    import soundfile as sf

    modele = generer.charger_calage(demande["modeleCalage"])
    rendus = []
    with sf.SoundFile(demande["audio"]) as son:
        for i, bloc in enumerate(demande["blocs"]):
            # Un bloc à la fois en mémoire : le rush peut durer des heures.
            son.seek(int(bloc["debut"] * son.samplerate))
            audio = son.read(int((bloc["fin"] - bloc["debut"]) * son.samplerate), dtype="float32")
            try:
                mots = generer.caler(modele, audio, bloc["texte"], len(audio) / son.samplerate)
            except Exception as e:  # un passage rebelle garde les temps de whisper
                generer.dire(f"calage impossible pour le bloc {i} : {e}")
                mots = []
            rendus.append([{"texte": m["texte"], "debut": round(m["debut"] + bloc["debut"], 3),
                            "fin": round(m["fin"] + bloc["debut"], 3)} for m in mots])
            if i % 20 == 19:
                generer.liberer()
    json.dump({"blocs": rendus}, reponse, ensure_ascii=False)
    reponse.flush()


if __name__ == "__main__":
    main()

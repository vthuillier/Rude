"""Rythme d'un son : tempo, temps, attaques et énergie par bande.

Entrée : {"wav": chemin d'un WAV mono} en JSON sur stdin. Sortie : un JSON sur la sortie standard.
Le WAV vient de ffmpeg : Python n'a aucun format à décoder.
"""

import json
import sys

import librosa
import numpy as np
import soundfile

CADENCE = 60  # valeurs d'enveloppe par seconde ; aussi le pas d'analyse
SEUIL_SILENCE = 1e-3  # crête, -60 dBFS
DUREE_MINI_TEMPO = 2.0  # secondes : en dessous, un tempo ne veut rien dire
BANDES = {"volume": (0, None), "graves": (20, 250), "mediums": (250, 4000), "aigus": (4000, None)}


def enveloppes(y, hz, pas, images):
    """Énergie de chaque bande, de 0 à 1, à CADENCE valeurs par seconde."""
    puissance = np.abs(librosa.stft(y, n_fft=1024, hop_length=pas)) ** 2
    frequences = librosa.fft_frequencies(sr=hz, n_fft=1024)
    brutes = {
        nom: np.sqrt(puissance[(frequences >= bas) & (frequences < (haut or hz))].sum(axis=0))[:images]
        for nom, (bas, haut) in BANDES.items()
    }
    repere = lambda e: max(float(np.percentile(e, 99.5)), 0.5 * float(e.max()))
    general = repere(brutes["volume"])
    # Une bande quasi vide reste basse : sans ce plancher, son seul bruit monterait à 1.
    return {nom: np.clip(e / max(repere(e), 0.05 * general, 1e-9), 0, 1) for nom, e in brutes.items()}


def analyser(wav):
    y, hz = soundfile.read(wav, dtype="float32")
    duree = len(y) / hz
    pas = hz // CADENCE
    images = int(np.ceil(duree * CADENCE))
    vide = {"duree": round(duree, 3), "cadence": CADENCE, "tempo": 0, "temps": [], "attaques": []}
    if not len(y) or float(np.abs(y).max()) < SEUIL_SILENCE:
        return {**vide, "enveloppes": {nom: [0] * images for nom in BANDES}}
    # Un son plus court que la fenêtre d'analyse est complété par du silence.
    if len(y) < 2048:
        y = np.pad(y, (0, 2048 - len(y)))

    force = librosa.onset.onset_strength(y=y, sr=hz, hop_length=pas)
    maximum = float(force.max())
    attaques = []
    if maximum > 0:
        for i in librosa.onset.onset_detect(onset_envelope=force, sr=hz, hop_length=pas):
            if i / CADENCE < duree:
                attaques.append({"t": round(i / CADENCE, 3), "force": round(float(force[i]) / maximum, 3)})

    temps, tempo = [], 0.0
    if duree >= DUREE_MINI_TEMPO and maximum > 0:
        _, trouves = librosa.beat.beat_track(onset_envelope=force, sr=hz, hop_length=pas, units="time")
        temps = [float(t) for t in trouves if t < duree]
        # librosa place souvent un temps une image après l'attaque : on le ramène dessus.
        if attaques:
            proches = [min((a["t"] for a in attaques), key=lambda a: abs(a - t)) for t in temps]
            temps = [a if abs(a - t) <= 0.035 else t for a, t in zip(proches, temps)]
        if len(temps) >= 2:
            # Tiré des temps trouvés : l'estimation de librosa est arrondie à une image entière.
            ecarts = np.diff(temps)
            milieu = np.median(ecarts)
            tempo = 60 / float(ecarts[np.abs(ecarts - milieu) <= 0.2 * milieu].mean())
        else:
            temps = []

    return {
        **vide,
        "tempo": round(tempo, 1),
        "temps": [round(t, 3) for t in temps],
        "attaques": attaques,
        "enveloppes": {nom: [round(float(v), 3) for v in e] for nom, e in enveloppes(y, hz, pas, images).items()},
    }


if __name__ == "__main__":
    json.dump(analyser(json.load(sys.stdin)["wav"]), sys.stdout, allow_nan=False)

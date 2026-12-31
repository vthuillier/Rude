"""Rythme d'un son : tempo, temps, attaques et énergie par bande.

Entrée : {"wav": chemin d'un WAV mono} en JSON sur stdin. Sortie : un JSON sur la sortie standard.
Le WAV vient de ffmpeg : Python n'a aucun format à décoder.
Le son et ses spectres sont lus par blocs, pour que la mémoire ne suive pas la durée (tout d'un coup : 1,4 Go pour 10 min).
Chaque bloc recouvre ses voisins d'une fenêtre : les valeurs sont celles d'un calcul d'un seul tenant.
"""

import json
import sys

import librosa
import numpy as np
import soundfile

CADENCE = 60  # valeurs d'enveloppe par seconde ; aussi le pas d'analyse
SEUIL_SILENCE = 1e-3  # crête, -60 dBFS
DUREE_MINI_TEMPO = 2.0  # secondes : en dessous, un tempo ne veut rien dire
BLOC = 4096  # images d'analyse traitées à la fois
BANDES = {"volume": (0, None), "graves": (20, 250), "mediums": (250, 4000), "aigus": (4000, None)}


class Son:
    """Le WAV lu à la demande, prolongé de silence des deux côtés."""

    def __init__(self, wav):
        self.fichier = soundfile.SoundFile(wav)
        self.hz, self.longueur = self.fichier.samplerate, self.fichier.frames

    def lire(self, debut, n):
        y = np.zeros(n, dtype="float32")
        de, a = max(debut, 0), min(debut + n, self.longueur)
        if a > de:
            self.fichier.seek(de)
            y[de - debut:a - debut] = self.fichier.read(a - de, dtype="float32")
        return y

    def puissances(self, n_fft, pas, longueur):
        """Spectre de puissance par blocs : celui de `librosa.stft` centré sur un son de `longueur` échantillons."""
        images = 1 + longueur // pas
        for i in range(0, images, BLOC):
            m = min(BLOC, images - i)
            morceau = self.lire(i * pas - n_fft // 2, (m - 1) * pas + n_fft)
            yield i, np.abs(librosa.stft(morceau, n_fft=n_fft, hop_length=pas, center=False)) ** 2


def enveloppes(son, longueur, pas, images):
    """Énergie de chaque bande, de 0 à 1, à CADENCE valeurs par seconde."""
    frequences = librosa.fft_frequencies(sr=son.hz, n_fft=1024)
    morceaux = {nom: [] for nom in BANDES}
    for _, puissance in son.puissances(1024, pas, longueur):
        for nom, (bas, haut) in BANDES.items():
            morceaux[nom].append(np.sqrt(puissance[(frequences >= bas) & (frequences < (haut or son.hz))].sum(axis=0)))
    brutes = {nom: np.concatenate(m)[:images] for nom, m in morceaux.items()}
    repere = lambda e: max(float(np.percentile(e, 99.5)), 0.5 * float(e.max()))
    general = repere(brutes["volume"])
    # Une bande quasi vide reste basse : sans ce plancher, son seul bruit monterait à 1.
    return {nom: np.clip(e / max(repere(e), 0.05 * general, 1e-9), 0, 1) for nom, e in brutes.items()}


def force_des_attaques(son, longueur, pas):
    """`librosa.onset.onset_strength`, avec un spectre mel calculé par blocs."""
    mel = librosa.filters.mel(sr=son.hz, n_fft=2048, fmax=son.hz / 2)
    spectre = np.empty((len(mel), 1 + longueur // pas), dtype="float32")
    for i, puissance in son.puissances(2048, pas, longueur):
        spectre[:, i:i + puissance.shape[1]] = mel @ puissance
    return librosa.onset.onset_strength(S=librosa.power_to_db(spectre), sr=son.hz, hop_length=pas)


def tempo_estime(force, hz, pas):
    """`librosa.feature.tempo`, avec un tempogramme moyenné par blocs au lieu d'être gardé entier."""
    largeur = int(librosa.time_to_frames(8.0, sr=hz, hop_length=pas))
    n = len(force)
    marge = np.pad(force, largeur // 2, mode="linear_ramp", end_values=0)
    fenetre = librosa.filters.get_window("hann", largeur, fftbins=True)[:, None]
    somme = np.zeros(largeur)
    for i in range(0, n, BLOC):
        m = min(BLOC, n - i)
        cadres = librosa.util.frame(marge[i:i + m + largeur - 1], frame_length=largeur, hop_length=1)
        somme += librosa.util.normalize(librosa.autocorrelate(cadres * fenetre, axis=-2), norm=np.inf, axis=-2).sum(axis=1)
    return librosa.feature.tempo(tg=(somme / n)[:, None], sr=hz, hop_length=pas)


def analyser(wav):
    son = Son(wav)
    hz = son.hz
    duree = son.longueur / hz
    pas = hz // CADENCE
    images = int(np.ceil(duree * CADENCE))
    vide = {"duree": round(duree, 3), "cadence": CADENCE, "tempo": 0, "temps": [], "attaques": []}
    crete = max((float(np.abs(son.lire(i, min(BLOC * pas, son.longueur - i))).max()) for i in range(0, son.longueur, BLOC * pas)), default=0)
    if crete < SEUIL_SILENCE:
        return {**vide, "enveloppes": {nom: [0] * images for nom in BANDES}}
    # Un son plus court que la fenêtre d'analyse est complété par du silence.
    longueur = max(son.longueur, 2048)

    force = force_des_attaques(son, longueur, pas)
    maximum = float(force.max())
    attaques = []
    if maximum > 0:
        for i in librosa.onset.onset_detect(onset_envelope=force, sr=hz, hop_length=pas):
            if i / CADENCE < duree:
                attaques.append({"t": round(i / CADENCE, 3), "force": round(float(force[i]) / maximum, 3)})

    temps, tempo = [], 0.0
    if duree >= DUREE_MINI_TEMPO and maximum > 0:
        _, trouves = librosa.beat.beat_track(onset_envelope=force, sr=hz, hop_length=pas, units="time", bpm=tempo_estime(force, hz, pas))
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
        "enveloppes": {nom: [round(float(v), 3) for v in e] for nom, e in enveloppes(son, longueur, pas, images).items()},
    }


if __name__ == "__main__":
    json.dump(analyser(json.load(sys.stdin)["wav"]), sys.stdout, allow_nan=False)

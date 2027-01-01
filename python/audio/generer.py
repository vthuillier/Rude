"""Voix, calage, musique et bruitages. Une tâche par processus, pour rendre la mémoire en sortant.

Entrée : une demande JSON sur stdin. Sortie : un JSON sur la sortie standard ; tout le reste va sur stderr.
Un refus attendu rend {"erreur": …, "aide": …} ; une panne fait sortir avec un code non nul.

  voix     {langue, modeleCalage, morceaux: [{texte, paires, voix, modele, reference?, style?, graine, sortie}]}
           -> {frequence, morceaux: [{mots}]} : un WAV par morceau, la coupe et l'assemblage sont dans src/generation/
           (reference : {audio, texte}, extrait d'un locuteur natif et ce qu'il y dit ; `modele` est alors un Qwen3-TTS Base)
  calage   {audio, texte, langue, modeleCalage}                                -> {duree, mots}
  musique  {sortie, prompt (en anglais), duree, graine, modele}                -> {duree, frequence, crete}
           (crete : avant mise à niveau ; le fichier est ramené à -1 dBFS)
  bruitage idem musique
"""

import gc
import json
import os
import re
import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
# Avant tout import : les bibliothèques lisent ces variables à leur chargement.
os.environ.setdefault("HF_HOME", str(RACINE / "modeles" / "hf"))
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

LANGUES = {
    "fr": "french", "en": "english", "de": "german", "it": "italian", "pt": "portuguese",
    "es": "spanish", "ja": "japanese", "ko": "korean", "ru": "russian", "zh": "chinese",
}
MARGE_S = 0.05  # silence gardé au début et à la fin
CALAGE_MAX_S = 300.0
CRETE = 0.89  # -1 dBFS


class Refus(Exception):
    def __init__(self, message, aide=None):
        super().__init__(message)
        self.aide = aide


def dire(message):
    print(message, file=sys.stderr, flush=True)


def liberer():
    import mlx.core as mx

    gc.collect()
    mx.clear_cache()


def ecrire_wav(chemin, audio, frequence):
    import soundfile as sf

    sf.write(chemin, audio, frequence, subtype="PCM_16", format="WAV")


# ---------------------------------------------------------------- texte

def mots_du_texte(texte):
    """Mots tels qu'écrits. Une ponctuation isolée (« ! », « : », « % ») reste avec son mot."""
    mots, avant = [], ""
    for brut in texte.split():
        if any(c.isalnum() for c in brut):
            mots.append(avant + brut)
            avant = ""
        elif brut in ("«", "(", "[", "“", "—", "–") or not mots:
            avant += brut + " "
        else:
            mots[-1] += " " + brut
    return mots


def ordonner(mots, duree):
    """Temps croissants, sans chevauchement, dans le fichier ; un mot sans durée en reçoit une petite."""
    n = len(mots)
    plancher = min(0.04, duree / max(1, n))
    debut_min = 0.0
    for i, mot in enumerate(mots):
        debut = min(max(mot["debut"], debut_min), duree - plancher * (n - i))
        suivant = mots[i + 1]["debut"] if i + 1 < n else duree
        fin = min(max(mot["fin"], debut + plancher), max(suivant, debut + plancher))
        fin = min(fin, duree - plancher * (n - i - 1))
        mot["debut"], mot["fin"] = round(max(0.0, debut), 3), round(fin, 3)
        debut_min = mot["fin"]
    return mots


# ---------------------------------------------------------------- voix

def rogner(audio, frequence):
    """Coupe les silences du début et de la fin, en gardant MARGE_S de chaque côté."""
    import numpy as np

    pas = max(1, int(frequence * 0.01))
    n = len(audio) // pas
    if n == 0:
        return audio
    energie = np.sqrt(np.mean(audio[: n * pas].reshape(n, pas) ** 2, axis=1))
    seuil = max(float(energie.max()) * 0.02, 1e-3)
    actifs = np.flatnonzero(energie > seuil)
    if len(actifs) == 0:
        return audio
    marge = int(MARGE_S * frequence)
    morceau = audio[max(0, actifs[0] * pas - marge): min(len(audio), (actifs[-1] + 1) * pas + marge)].copy()
    fondu = min(int(0.008 * frequence), len(morceau) // 2)
    if fondu:
        rampe = np.linspace(0.0, 1.0, fondu, dtype=morceau.dtype)
        morceau[:fondu] *= rampe
        morceau[-fondu:] *= rampe[::-1]
    return morceau


def synthetiser(demande):
    """Écrit un WAV par morceau. Les morceaux arrivent découpés ; un modèle à la fois en mémoire."""
    import mlx.core as mx
    import numpy as np
    from mlx_audio.tts.utils import load_model

    mx.set_cache_limit(int(0.5e9))  # sinon le cache MLX garde plusieurs Go après chaque décodage
    langue = LANGUES[demande["langue"]]
    morceaux = demande["morceaux"]
    frequence, fait = 0, 0
    for nom in sorted({m["modele"] for m in morceaux}):
        modele = load_model(nom)
        frequence = modele.sample_rate
        for m in (m for m in morceaux if m["modele"] == nom):
            fait += 1
            dire(f"voix {fait}/{len(morceaux)}")
            reference = m.get("reference")
            if reference:
                # Voix française native : le modèle Base reprend le timbre et l'accent d'un enregistrement de corpus.
                from mlx_audio.utils import load_audio

                timbre = {"ref_audio": load_audio(reference["audio"], sample_rate=frequence), "ref_text": reference["texte"]}
            else:
                voix = m["voix"]
                connues = [v.lower() for v in modele.get_supported_speakers()]
                if voix.lower() not in connues:
                    raise Refus(f"Voix inconnue : {voix}", f"Voix : {', '.join(connues)}")
                timbre = {"voice": voix, "instruct": m.get("style") or None}
            texte = m["texte"]
            # Le modèle part parfois en boucle : on borne, et on retente avec une autre graine.
            plafond = max(200, len(texte) * 3)
            duree_max = len(texte) * 0.17 + 4.0
            for essai in range(3):
                mx.random.seed(int(m["graine"]) + essai * 1000)
                resultats = list(modele.generate(
                    text=texte, **timbre,
                    lang_code=langue, max_tokens=plafond, split_pattern="", verbose=False,
                    # Décodage au fil de l'eau : même son, bien moins de mémoire que d'un bloc.
                    stream=True, streaming_interval=2.0,
                ))
                if not resultats:
                    continue
                audio = np.concatenate([np.asarray(r.audio, dtype=np.float32) for r in resultats])
                audio = rogner(audio, frequence)
                if 0.2 < len(audio) / frequence <= duree_max:
                    break
                dire(f"durée anormale ({len(audio) / frequence:.1f} s), nouvel essai")
            else:
                raise Refus(f"La voix n'a pas su dire : « {texte[:80]} »", "Reformuler ce passage ou changer de graine.")
            ecrire_wav(m["sortie"], audio * min(1.0, 0.99 / max(float(np.abs(audio).max()), 1e-6)), frequence)
        del modele
        liberer()
    return frequence


# ---------------------------------------------------------------- calage

def charger_calage(nom):
    from mlx_audio.stt.utils import load_model

    return load_model(nom)


def caler(modele, audio, texte, duree, paires=None):
    """audio : chemin ou tableau à 16 kHz. Les mots rendus sont ceux du texte d'origine.
    paires : [affiché, dit] quand ce qui est prononcé n'est pas ce qui s'écrit."""
    mots = [a for a, _ in paires] if paires else mots_du_texte(texte)
    if not mots:
        return []
    proc = modele.aligner_processor
    # Un mot d'origine peut donner plusieurs unités d'alignement (idéogrammes) ou un texte nettoyé.
    unites = [proc.tokenize_space_lang(d) for d in ([d for _, d in paires] if paires else mots)]
    plat = " ".join(u for us in unites for u in us)
    elements = list(modele.generate(audio=audio, text=plat, language="english"))
    if len(elements) != sum(len(us) for us in unites):
        raise RuntimeError(f"calage : {len(elements)} unités rendues pour {sum(len(u) for u in unites)}")
    rendus, i = [], 0
    for mot, us in zip(mots, unites):
        premier, dernier = elements[i], elements[i + len(us) - 1]
        i += len(us)
        rendus.append({"texte": mot, "debut": float(premier.start_time), "fin": float(dernier.end_time)})
    return ordonner(rendus, duree)


def vers_16k(audio, frequence):
    import numpy as np
    from scipy.signal import resample_poly
    from math import gcd

    d = gcd(16000, frequence)
    return resample_poly(audio, 16000 // d, frequence // d).astype(np.float32)


def tache_voix(demande):
    import soundfile as sf

    if demande["langue"] not in LANGUES:
        raise Refus(f"Langue non prise en charge par la voix : {demande['langue']}", f"Langues : {', '.join(LANGUES)}")
    frequence = synthetiser(demande)  # le modèle de voix sort de la mémoire avant le calage
    calage = charger_calage(demande["modeleCalage"])
    rendus = []
    for m in demande["morceaux"]:
        audio, f = sf.read(m["sortie"], dtype="float32")
        rendus.append({"mots": caler(calage, vers_16k(audio, f), m["texte"], len(audio) / f, m["paires"])})
    return {"frequence": frequence, "morceaux": rendus}


def tache_calage(demande):
    import numpy as np
    import soundfile as sf

    audio, frequence = sf.read(demande["audio"], dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)
    duree = len(audio) / frequence
    if duree > CALAGE_MAX_S:
        raise Refus(f"Son trop long pour le calage : {duree:.0f} s, maximum {CALAGE_MAX_S:.0f} s", "Découper le son.")
    modele = charger_calage(demande["modeleCalage"])
    return {"duree": round(duree, 3), "mots": caler(modele, vers_16k(np.asarray(audio), frequence), demande["texte"], duree)}


# ---------------------------------------------------------------- musique et bruitages

def tache_son(demande):
    import mlx.core as mx
    import numpy as np
    from mlx_audio.music.utils import load_model

    modele = load_model(demande["modele"])
    duree = float(demande["duree"])
    if not 0 < duree <= modele.max_duration:
        raise Refus(f"Durée demandée : {duree:g} s ; ce modèle va jusqu'à {modele.max_duration} s au maximum")
    # generate() écrête à ±1 avant de rendre le son. On décode nous-mêmes (réglages par défaut de
    # generate : 8 pas, sans guidage) pour ramener la crête sous la saturation sans rien couper.
    # Méthode interne de mlx-audio 0.6.13 : à revoir si la version change.
    latents = modele._sample(demande["prompt"], duree, 8, int(demande["graine"]), 1.0, None)
    audio = modele.decoder.decode(latents.astype(mx.float32))[0, : round(duree * modele.sample_rate)]
    audio = np.asarray(audio, dtype=np.float32)
    if not np.isfinite(audio).all():
        raise RuntimeError("Stable Audio 3 a rendu des valeurs non finies")
    crete = float(np.abs(audio).max())
    if crete < 1e-3:
        raise Refus("Le modèle n'a rendu que du silence", "Décrire le son autrement, en anglais, ou changer de graine.")
    audio = audio * (CRETE / crete)
    fondu = min(int(0.02 * modele.sample_rate), len(audio) // 4)
    if fondu:
        rampe = np.linspace(0.0, 1.0, fondu, dtype=np.float32).reshape((-1,) + (1,) * (audio.ndim - 1))
        audio[:fondu] *= rampe
        audio[-fondu:] *= rampe[::-1]
    ecrire_wav(demande["sortie"], audio, modele.sample_rate)
    return {"duree": round(len(audio) / modele.sample_rate, 3), "frequence": modele.sample_rate,
            "crete": round(crete, 3)}


TACHES = {"voix": tache_voix, "calage": tache_calage, "musique": tache_son, "bruitage": tache_son}


def main():
    # La vraie sortie standard est mise de côté : les bavardages, même natifs, tombent sur stderr.
    reponse = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    demande = json.load(sys.stdin)
    try:
        tache = TACHES.get(demande.get("tache"))
        if tache is None:
            raise Refus(f"Tâche inconnue : {demande.get('tache')}")
        resultat = tache(demande)
    except Refus as e:
        resultat = {"erreur": str(e), "aide": e.aide}
    json.dump(resultat, reponse, ensure_ascii=False)
    reponse.flush()


if __name__ == "__main__":
    main()

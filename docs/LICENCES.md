# Licences

Rude est sous [GNU GPL version 3](../LICENSE), comme [Atelier](https://github.com/vthuillier/atelier), dont il importe le code. La licence porte sur le code : elle ne s'étend pas aux vidéos produites.

Gardent leur propre licence :

- les voix de `python/audio/voix/` (CC BY 4.0, ci-dessous) ;
- les polices de `polices/` (SIL OFL 1.1, et Apache 2.0 pour Permanent Marker), textes dans `polices/licences/` ;
- les modèles téléchargés par `scripts/installer.sh` ou par Draw Things, absents du dépôt : vérifier la licence de chacun avant un usage commercial.

## Voix françaises (`python/audio/voix/`)

Chaque voix est un extrait de quelques secondes d'un corpus public ; le modèle Qwen3-TTS Base (Apache 2.0) en reprend le timbre et l'accent. Les trois corpus sont sous [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.fr) : usage commercial permis, avec attribution.

| Fichier | Source | Modifications |
|---|---|---|
| `antoine.wav` | CML-TTS français (OpenSLR 146), extrait `928_486_000075-0001`, version nettoyée par ai-coustics distribuée dans [kyutai/tts-voices](https://huggingface.co/kyutai/tts-voices) | mono 24 kHz |
| `louis.wav` | même source, extrait `4482_3103_000063-0001` | mono 24 kHz |
| `claire.wav` | SIWIS French Speech Synthesis Database (Yamagishi, Honnet, Garner, Lazaridis), extrait `neut_parl_s01_0015`, via [Rcarvalo/siwis-fr-24k](https://huggingface.co/datasets/Rcarvalo/siwis-fr-24k) | mono 24 kHz |

CML-TTS est tiré de lectures LibriVox (domaine public).

**Crédit à placer avec une vidéo qui utilise ces voix** : « Voix de synthèse d'après les corpus CML-TTS et SIWIS (CC BY 4.0). »

Ce sont des voix de synthèse qui imitent des lecteurs bénévoles : ne pas les présenter comme ces personnes, ni leur faire dire de propos trompeurs.

## Bibliothèques d'animation et de rythme

Aucun crédit à placer dans les vidéos.

| Bibliothèque | Licence | Usage |
|---|---|---|
| anime.js 5 | MIT | animations des calques `code` |
| librosa | ISC | `rude rythme` |
| three.js | MIT | `rude effet` |
| webgpu (Dawn) | BSD 3 clauses (paquet annoncé MIT) | accès au GPU pour `rude effet` |

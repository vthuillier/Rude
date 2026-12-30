# Voix française : à écouter

Les fichiers 1 à 6 disent le même texte, au même volume (-20,7 LUFS) :
« Alors, on tourne quoi, maintenant ? Les sous-titres suivent chaque mot, et se traduisent. En moins d'une minute, ce petit studio transforme une simple idée en vidéo, et tout reste sur votre ordinateur. »

| Fichier | Voix, modèle | Licence | Dérapages mesurés | Dans Rude |
|---|---|---|---|---|
| 0_AVANT | aiden, deux phrases de la démo actuelle | Apache 2.0 | les deux phrases dérapent | |
| 1_antoine | homme, Qwen3-TTS 1.7B Base, extrait CML-TTS | Apache 2.0 + CC BY 4.0 | 0 sur 29 | **par défaut** |
| 2_claire | femme, même modèle, extrait SIWIS | Apache 2.0 + CC BY 4.0 | 0 sur 29 | `--voix claire` |
| 3_louis | homme grave, même modèle, extrait CML-TTS | Apache 2.0 + CC BY 4.0 | 0 sur 29 | `--voix louis` |
| 4_Kyutai | homme (même locuteur qu'antoine), Kyutai TTS 1.6B | CC BY 4.0 | 0 sur 13 | non intégré |
| 5_Chatterbox | homme (même locuteur qu'antoine), Chatterbox v3 | MIT | 0 sur 29 (5 sur 29 avec deux autres extraits) | non intégré |
| 6_AVANT | aiden sur ce texte-ci | Apache 2.0 | 8 sur 29 (cette prise-ci ne dérape pas) | `--voix aiden` |

**Ce que mesure « dérapage »** : une phrase française lue en partie avec des sons anglais, repérée par reconnaissance de phonèmes.
Sur 70 enregistrements de Français natifs : aucun. Les chiffres viennent de 29 phrases d'essai, pas du texte ci-dessus.

**Ce qu'elle ne mesure pas** : un accent léger (le « r », la mélodie, la couleur des voyelles), le naturel, l'agrément.
Aucune machine n'a « écouté » ces voix : c'est ton oreille qui tranche.

## Changer la voix

- Pour une vidéo : `./bin/rude voix <projet> --texte "…" --fichier v1 --voix claire`
- Par défaut : dans `src/generation/son.ts`, `VOIX_PAR_DEFAUT = { fr: 'antoine', … }`, remplacer `antoine` par `claire` ou `louis`.

Les voix françaises ne suivent pas `--style` : leur ton est celui de l'extrait d'origine.

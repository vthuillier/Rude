# Sous-titres

Dans `projet.json` : `"sousTitres": { "fichier": "soustitres/fr.json", "style": { … } }`. Regarder avec `rude apercu` avant de rendre.

## Choisir un modèle

| Modèle | Ce qu'on voit | Quand |
|---|---|---|
| `karaoke` (défaut) | 3 mots, le mot dit grossit et change de couleur | Short dynamique |
| `mot` | Un mot à la fois, très gros | Accroche, rythme rapide |
| `classique` | Lignes entières, contour | Lecture calme |
| `boite` | Pastille de couleur qui glisse sous le mot dit | Short, ton moderne |
| `bandeau` | Lignes sur un cartouche sombre | Interview, explication, image chargée |
| `apparition` | Les mots arrivent un par un et restent | Récit, liste, chute |
| `remplissage` | La couleur remplit chaque mot au rythme de la voix | Chanson, voix lente |
| `neon` | Lueur colorée | Fond sombre : nuit, tech, jeu |

```json
{ "modele": "boite", "fond": "#7c3aed", "couleurActive": "#ffffff" }
{ "modele": "bandeau", "fond": "rgba(8,10,16,0.74)", "lignesMax": 2 }
{ "modele": "apparition", "entree": "montee", "motsParLigne": 4 }
{ "modele": "remplissage", "couleurActive": "#ffe14d" }
{ "modele": "neon", "couleurActive": "#22d3ee" }
{ "modele": "karaoke" }
{ "modele": "mot", "couleur": "#ffffff" }
{ "modele": "classique", "y": 0.82 }
```

## Réglages communs

```json
{ "accents": { "mots": ["gratuit", "intelligence artificielle"], "couleur": "#22e58a" },
  "entree": "rebond", "lignesMax": 1, "equilibre": true,
  "positions": [{ "de": 4.2, "a": 7, "y": 0.3 }] }
```

- `accents` : accents, casse et article élidé ignorés (« été » colore « L'Été »).
- `entree` : `aucune`, `fondu`, `rebond`, `montee`, rejouée à chaque écran.
- `lignesMax` : un écran trop haut est découpé en plusieurs.
- `equilibre` : pas de « de », « le », « et » en fin d'écran. Déjà actif pour les cinq nouveaux modèles.
- `positions` : hauteur pendant un passage (`de`, `a` en secondes du montage), pour dégager un visage ou un titre.

## Commandes

```sh
rude importer-sous-titres p --fichier film.srt --langue fr
rude corriger p --source soustitres/fr.json --remplacer "clode=Claude" --decaler 0.2   # ancienne version : fr-avant.json
rude relire p                       # vitesse, durée, chevauchements, trous, mots inconnus de la voix
                                    # mot à mot (tous les modèles sauf classique et bandeau) : vitesse (30 car./s) et durée ne sont que des `avertissements`
                                    # un mot voulu par `corriger` n'est plus « inconnu » ; `soustitrer` tient un mot isolé 0,7 s s'il y a la place
rude exporter p --source soustitres/fr.json --format srt|vtt|ass|txt
rude chapitres p --titres chapitres.json   # [{"t":0,"titre":"Intro"},{"mot":"ensuite","titre":"La suite"},…]
```

Chapitres : le premier à 0:00, 3 au moins, 10 s au moins chacun.

## Doubler

```
rude doubler demo --vers en --textes lignes.json        # → projet demo-en
```

Part des sous-titres (`rude soustitrer` d'abord) et écrit une copie du projet : voix de synthèse dans la nouvelle langue (`aiden` hors français, `--voix` pour une autre ; jamais de voix clonée), sous-titres recalés dans `soustitres/en.json`. Le projet d'origine ne change pas.

- `lignes.json` : un texte par segment, comme pour `traduire`. Sans `--textes`, Ollama traduit (secours).
- Les segments d'une même phrase sont dits d'un seul souffle. Chaque réplique commence comme l'originale et peut déborder un peu dans le silence qui suit (1,5 s au plus).
- Trop longue, elle est accélérée jusqu'à 1,15. Au-delà, `ok: false` et un `conseil` donne le nombre de caractères à viser : raccourcir ces textes et relancer **la même commande**. Seules les répliques changées sont redites, et les retouches faites dans la copie (textes traduits) restent. Après une modification du montage d'origine, repartir avec `--nom`.
- Restent à la main : calques `texte`, textes et `quand('mot')` des calques `code` (la réponse les signale).
- Une vidéo où l'on parle a tout son son coupé, ambiance comprise, et les lèvres ne suivent pas.
- Vérifier chaque voix : `rude analyser demo-en --source medias/doublage-en-01.wav` (`ecartsTexte`), puis écouter.

# Sorties : rendu, déclinaisons, miniature, GIF, extraits

```sh
rude rendre p [--qualite brouillon|standard|haute|archive] [--codec h264|hevc|prores] [--transparent]
rude decliner p --formats short,youtube,carre [--brouillon]
rude vignette p --t auto                      # planche des images les plus nettes et claires
rude vignette p --t 3.2 --texte "Un *mot* fort" [--style choc|bandeau|epure] [--format youtube|short] [--place gauche|droite|haut|bas]
rude vignette p --source medias/a.png --texte "…"
rude gif p --de 2 --a 5 [--largeur 480] [--format gif|webm|mp4|webp] [--ips 15]
rude extraire p --source medias/a.mov (--image --t 3 | --son [--de 2 --a 5] | --de 2 --a 5)
rude apercu p --auto 12                       # le milieu de chaque plan
```

## Qualité et codec

| | h264 (défaut) | hevc | prores (.mov, son PCM) |
|---|---|---|---|
| brouillon (demi-taille) | VideoToolbox | VideoToolbox | Proxy |
| standard | x264 crf 18 | x265 crf 21 | 422 |
| haute | crf 16, slow | crf 18 | 422 HQ |
| archive | crf 12, slow, AAC 320k | crf 14, slow | 4444 sans alpha |

`--transparent` : ProRes 4444 avec alpha, `fond` non peint. Un plan qui couvre tout le cadre reste opaque : retirez-le (ou `rude dupliquer` avant). Les modes de `fusion` n'ont rien sur quoi agir dans le vide.

## Pièges

- `--sortie medias/… | rendus/… | soustitres/… | analyses/…` écrit dans le projet (jamais par-dessus un média) ; tout autre chemin relatif part du dossier courant.
- Sans visage, `vignette` pose le texte à côté du sujet (saillance Apple Vision, `natif/saillance.swift`).
- `decliner` : `recadrage` liste les médias `couvrir` dont un format perd bien plus que le format du projet (au moins 30 %, et 20 points de plus).
- `decliner` garde les mêmes fractions dans tous les formats : regarder `rendus/<p>-formats.png` et `horsCadre`. Les calques `code` n'y sont pas vérifiés.
- `vignette --texte` retire les textes du montage, les habillages `code` posés sur un plan, et les sous-titres. `*mot*` = couleur d'accent. Le résultat le dit (`retires`, `avertissement`).
- Avec un visage (`visage: true`), le texte se place à côté (horizontal) ou au-dessus/en dessous (vertical) ; l'image est décalée, au besoin agrandie jusqu'à 1,4 : la netteté baisse d'autant. `--t auto` met les visages nets devant ; les yeux fermés ne sont pas détectés.
- `webp` demande un ffmpeg avec `libwebp_anim` (absent sur ce Mac).

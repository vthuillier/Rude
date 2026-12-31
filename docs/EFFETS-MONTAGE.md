# Effets de montage, directement dans `projet.json`

Sans écrire de module `code`. Longueurs en fractions du petit côté du cadre, temps en secondes. (Pour les particules et les shaders : `EFFETS.md`.)

## Passages (`entree`, `sortie`)

```json
"entree": { "effet": "file-gauche", "duree": 0.4 }
```

| Effet | Ce qu'on voit | Quand |
|---|---|---|
| `iris` | un cercle s'ouvre depuis le centre du calque | dévoiler un détail, fin de séquence |
| `volets` | huit bandes verticales s'ouvrent | changement de chapitre |
| `zoom-flou` | arrive en grand avec un flou de zoom | accent sur une révélation |
| `rotation` | pivote en grandissant | sticker, objet |
| `glitch` | tranches décalées, rouge et bleu séparés | rupture, ton « tech » ; court (0.3) |
| `file-gauche`, `file-droite` | panoramique filé (sens du mouvement) | enchaîner deux plans avec énergie |

Filé entre deux plans : faites-les se chevaucher de `duree`, avec `sortie` sur le premier et `entree` sur le second, **même effet, même durée** : ils glissent d'un seul bloc. Les anciens effets (`fondu`, `zoom`, `rebond`, `flou`, `glisser-*`, `balayage-*`) restent.

## Secousse d'un calque

```json
"secousse": { "force": 0.02, "frequence": 10, "amorti": 4 }
```
Sur un impact (avec un bruitage). `amorti` 0 : tremble tout le long ; 4 : s'éteint en une demi-seconde. Un calque qui couvre le cadre est agrandi d'autant : pas de bord vide.

## Images et vidéos

```json
{ "type": "video", "source": "medias/interview.mov", "fondFlou": true }
```
`fondFlou` : une vidéo horizontale dans un format vertical, entière, sur elle-même floutée et assombrie. Remplit la boîte `largeur` × `hauteur` du calque.

```json
{ "type": "video", "source": "medias/face.mov", "x": 0.72, "y": 0.66, "largeur": 0.4, "hauteur": 0.22,
  "arrondi": 0.04, "contour": { "couleur": "#ffffff", "epaisseur": 0.008 },
  "ombre": { "couleur": "rgba(0,0,0,0.6)", "flou": 0.03, "dy": 0.015 } }
```
Incrustation (picture-in-picture). Le contour est à l'extérieur et suit le cadre (`arrondi`, ovale), pas une transparence. L'ombre suit la transparence : elle détache aussi un personnage détouré.

- `"miroir": true` : retourne l'image (regard vers le texte). Les textes filmés s'inversent aussi.
- `"rogner": { "gauche": 0.2, "droite": 0.2, "haut": 0, "bas": 0.1 }` : parts de la source retirées (bandeau, bord parasite). `camera` et `cadre` visent ce qui reste.
- `"masque": "ellipse"` : médaillon ovale (boîte carrée pour un rond).
- `"masque": { "source": "medias/pinceau.png" }` : découpe par une image, son alpha s'il y en a, sinon sa luminance (blanc = visible), étirée à la taille du média.

## Textes

```json
{ "type": "texte", "texte": "Le secret :\nla régularité", "debut": 0, "duree": 3,
  "degrade": { "angle": 90, "couleurs": ["#ffe259", "#ff4d6d"] },
  "lueur": { "couleur": "#00e5ff", "rayon": 0.03 },
  "accents": { "mots": ["régularité"], "couleur": "#ffe14d" },
  "espacement": 0.004, "animation": "rebond", "sortieAnimee": true }
```
- `degrade` : sur tout le bloc. `lueur` : néon, sur fond sombre. `accents` : le mot qui porte l'idée (casse et ponctuation ignorées, « l'argent » répond à « argent »).
- `animation` : `rebond` (les mots tombent et rebondissent), `flou` (les mots se font nets), `vague` (les lettres ondulent en continu), `surligne` (un marqueur passe derrière le texte).
- `surligne` : sans `accents`, ligne par ligne ; avec, seulement ces mots (des mots voisins d'une ligne partagent un trait). `surligneur` change la couleur du marqueur (jaune), `cadence` la durée d'un trait (0.35). Gardez `couleur` claire : le texte ne change de couleur que sous la partie déjà couverte, en `accents.couleur`, sinon noir ou blanc selon le marqueur.
- `sortieAnimee: true` : mots ou lettres repartent en cascade avant la fin du calque (avec `surligne`, le marqueur se retire d’abord).

## Formes : montrer quelque chose

```json
{ "type": "forme", "forme": "ellipse", "x": 0.55, "y": 0.35, "largeur": 0.5, "hauteur": 0.2, "rotation": -6,
  "contour": { "couleur": "#ff2d55", "epaisseur": 0.012 }, "trace": [{ "t": 0, "v": 0 }, { "t": 0.6, "v": 1, "courbe": "douce" }],
  "debut": 2, "duree": 2 }
```
Entoure en se dessinant. Avec `trace`, c’est le trait qui se dessine : `couleur` ne remplit (en fondu) que si un `contour` est aussi donné ; sans `contour`, elle sert au trait.

- `ligne`, `fleche` : du milieu gauche au milieu droit de la boîte ; orienter avec `rotation`. `hauteur` = taille de la pointe. Épaisseur : `contour.epaisseur` (0.012).
- `triangle`, `etoile` (`cotes` branches, 5), `polygone` (`cotes`, 6). Pour un rond ou un carré : `hauteur` = `largeur` × largeur du cadre / hauteur du cadre.

## Tout le cadre (`effets`, à la racine)

Appliqués après les calques ; les sous-titres restent nets et par-dessus. Toute dose accepte un nombre ou des clés (temps depuis le début de la vidéo).

```json
"effets": {
  "secousse": { "force": [{ "t": 2, "v": 0 }, { "t": 2.05, "v": 0.02 }, { "t": 2.6, "v": 0 }] },
  "etalonnage": { "temperature": 0.3, "contraste": 0.2, "lut": "medias/film.cube" },
  "grain": 0.3, "aberration": 0.3, "scintillement": 0.3,
  "flash": { "couleur": "#ffffff", "force": [{ "t": 4, "v": 0 }, { "t": 4.05, "v": 0.9 }, { "t": 4.3, "v": 0 }] },
  "bandes": { "ratio": 2.39, "force": [{ "t": 0, "v": 0 }, { "t": 0.8, "v": 1, "courbe": "douce" }] }
}
```
- `secousse` : impact, explosion, basse qui tombe. `flash` : transition sur un temps fort.
- `etalonnage` : une même couleur sur tout, habillage compris. Pour un seul rush, préférer l'`etalonnage` du calque.
- `grain`, `scintillement`, `aberration` : matière « pellicule » ou VHS ; rester sous 0.5.
- `bandes` : `ratio` largeur/hauteur de l'image visible. 2.39 en 16:9 ; en 9:16, 0.75 (2.39 ne laisserait qu'un quart du cadre).

## Coût par image (1080×1920, Mac de développement)

| Effet | ms en plus |
|---|---|
| `iris`, `volets` | < 1 |
| `file-*` / `zoom-flou` / `glitch` (le temps du passage) | 8 / 11 / 20 |
| `effets.etalonnage` | 15 à 23 selon la charge |
| `effets.bloom` | 10 |
| `grain`, `aberration` (les deux) | 5, 4 (7) |
| `secousse`, `fondFlou` | 3 |
| masque par image | 4 |
| le reste | 1 ou moins |

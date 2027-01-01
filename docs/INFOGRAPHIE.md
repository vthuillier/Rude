# Infographies animées (`rude/infographie`)

Un calque `code` qui compose cartes, icônes, texte, jauges et traits dans un monde en 2,5D, filmé par une caméra.

## Quand s'en servir

- Vidéo explicative : listes, étapes, comparaisons, chiffres, fausse fenêtre où l'on tape.
- Panneau à côté d'un visage (`fond: false`).
- Pas pour : un sujet en volume (`modele3d`, `scene3d`), des particules ou un shader (`effet`), un simple titre (calque `texte`).

Exemple complet : `exemples/infographie.mjs`. Sur la machine de Valentin, hors de git : `projets/essai-infographie/film.mjs` (19 s calées sur la voix) et `projets/essai-panneau/` (visage décalé).

## Un module

Exécuté tel quel, avec `voix.wav` et sa fiche `voix.wav.json` dans `medias/`.

```js
import { cascade, infographie, quand } from 'rude/infographie';

const mot = quand(import.meta.url, 'medias/voix.wav.json');
const [couper, illustrer, idees] = [mot('couper'), mot('illustrer'), mot('idées')];

const fiche = (x, nom, t) => ({
  type: 'carte', x, y: -60, l: 420, h: 300, debut: t,
  etats: [{ t, duree: 0.25, actif: 1, echelle: 1.06 }, { t: t + 0.6, duree: 0.3, actif: 0, echelle: 1 }],
  enfants: [{ type: 'texte', texte: nom, taille: 56, graisse: 700 }],
});

export const dessiner = infographie(import.meta.url, {
  derive: true,
  camera: [{ t: idees - 0.6, duree: 0.9, x: 1900, zoom: 1.15 }],
  elements: [
    ...cascade([{ type: 'texte', texte: 'Deux gestes', y: -360, taille: 80 }], { debut: 0.2 }),
    fiche(-260, 'Couper', couper),
    fiche(260, 'Illustrer', illustrer),
    { type: 'jauge', y: 240, l: 940, debut: couper, etats: [{ t: couper, duree: illustrer - couper, valeur: 1 }] },
    { type: 'compteur', y: 340, taille: 70, apres: ' %', debut: couper, etats: [{ t: couper, duree: illustrer - couper, valeur: 100 }] },
    { type: 'icone', nom: 'reveil', rendu: 'tuile', taille: 190, x: 0, y: 400, profondeur: 0.8, flou: 3, opacite: 0.6, flotte: 12 },
    {
      type: 'dessin', x: 1900, l: 700, h: 700, opacite: 0, debut: idees - 0.5,
      etats: [{ t: idees, duree: 0.4, opacite: 1 }],
      dessiner: (ctx) => {
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 350);
        g.addColorStop(0, 'rgba(255,214,102,0.55)');
        g.addColorStop(1, 'rgba(255,150,40,0)');
        ctx.fillStyle = g;
        ctx.fillRect(-350, -350, 700, 700);
      },
    },
    { type: 'icone', nom: 'ampoule', rendu: 'tuile', taille: 320, x: 1900, debut: idees, entree: { type: 'jaillit', depuis: [1900, 0] } },
  ],
});
```

```json
{ "id": "demo", "type": "code", "module": "demo.mjs", "debut": 0, "duree": 16 }
```

## Unités et caméra

- Origine au centre, x vers la droite, y vers le bas, `1` = 1/1080 du petit côté. En 16:9 : x de -960 à 960, y de -540 à 540. Le brouillon et le 1080p donnent le même dessin.
- `camera` : clés `{ t, duree, x, y, zoom, rotation }`. `t` est le **départ** du trajet (pas son arrivée), `duree` vaut 1 s par défaut, `duree: 0` saute. Une valeur absente reste inchangée. `derive: true` ajoute un léger flottement.
- Au zoom `z`, on voit `1920 / z` sur `1080 / z` unités : un titre près du bord sort du cadre pendant une plongée.
- Une visite : poser chaque scène à 1900-2300 unités de la précédente et déplacer la caméra. Faire partir le trajet 0,5 à 0,7 s avant le mot, pour que la scène soit là quand on la nomme.
- `profondeur` : positive = plus loin (glisse moins vite, paraît plus petit), négative = devant. À la distance `d = 1/zoom + profondeur`, l'élément est grossi de `1/d`. Pour qu'il paraisse à `(X, Y)` du centre quand la caméra est en `(cx, cy)` au zoom 1 : `x = cx + X * (1 + p)`, `y = cy + Y * (1 + p)`, et sa taille est divisée par `1 + p`.

## Éléments et clés

Communes : `id, x, y, profondeur, echelle, rotation, opacite, flou, debut, fin, entree, depuis, sens, sortie, etats, flotte`.

| `type` | Clés propres | Animables dans `etats` en plus |
|---|---|---|
| `carte` | `l, h, style ('sombre'\|'claire'), enfants, actif` | `actif` (bord orange, fond réchauffé) |
| `fenetre` | `titre, l, h, style, enfants, actif` | `actif` |
| `icone` | `nom` (icône dessinée) ou `source` (image), `rendu, couleur, accent, taille, tuile, trace, pixels, actif` | `pixels, actif, trace` |
| `texte` | `texte, taille, graisse, couleur, accent, alignement, largeurMax, interligne, frappe` (lettres par seconde) | |
| `compteur` | `valeur, decimales, avant, apres` et les clés de style du texte | `valeur` |
| `jauge` | `l, h, valeur` (0 à 1), `verticale, couleur` | `valeur` |
| `trait` | `points, trace, fleche, pointille, couleur, accent, epaisseur` | `trace` |
| `coche` | `trace, taille, couleur` | `trace` |
| `groupe` | `enfants` | |
| `dessin` | `dessiner(ctx, { t, age }), l, h` | |

- Tous les états (`etats`) acceptent `t, duree` (0,5 s), `courbe`, `x, y, echelle, rotation, opacite, flou`.
- `entree` : `apparait` (défaut), `jaillit` (part de `depuis`), `glisse` (`sens`), `aucune`. Forme longue : `{ type, duree, depuis, sens }`. `sortie` : `fondu` (défaut, à `fin`) ou `aucune`.
- Un enfant est placé par rapport à son parent. Sans `debut`, il arrive avec lui ; avec un `debut`, il a sa propre entrée.
- `couleur` : une couleur CSS, ou `texte`, `texteDoux`, `accent`, `ok`, `alerte`. Elles s'adaptent aux cartes claires.
- `cascade(elements, { debut, pas })` décale une série. `theme` change les couleurs et la police.
- Une clé inconnue ou un nombre invalide arrête le rendu avec un message.

## Blocs composés

Des éléments comme les autres (clés communes, `etats`, enfants d'une carte), qui se mettent en page seuls. Valeurs d'exemple :

| `type` | Clés propres (défaut) | Exemple |
|---|---|---|
| `barres` | `valeurs, etiquettes, l (760), h (440), avancement, enAvant` (rang dès 1)`, max, decimales, avant, apres, couleur` | `{"type":"barres","valeurs":[12,45,87],"etiquettes":["2024","2025","2026"],"enAvant":3,"apres":" k"}` |
| `courbe` | `valeurs, etiquettes, l (820), h (440), avancement, min, max, decimales, avant, apres, couleur` | `{"type":"courbe","valeurs":[3,8,6,22,41],"apres":" %"}` |
| `anneau` | `valeur` (0 à 1) ou `parts` `[{nom, valeur, couleur?}]`, `texte, taille (380), epaisseur, avancement` | `{"type":"anneau","valeur":0.73,"texte":"terminé"}` |
| `camembert` | `parts` `[{nom, valeur ≥ 0, couleur?}]`, `taille (420), avancement` ; pourcentages de somme 100 | `{"type":"camembert","parts":[{"nom":"Vidéo","valeur":60},{"nom":"Son","valeur":40}]}` |
| `classement` | `items` `[{nom, valeur}` ou `{nom, valeurs: [une par période], couleur?}]`, `periodes, nombre` (premiers montrés)`, duree` (s par période, 1.4)`, enAvant` (rang dans `items`)`, l (940), h, avancement, decimales, avant, apres, couleur` | `{"type":"classement","periodes":[2024,2025],"items":[{"nom":"A","valeurs":[10,40]},{"nom":"B","valeurs":[30,35]}]}` |
| `comparaison` | `noms` et `valeurs` (deux), `enAvant` (1 ou 2 : 2)`, rapport` (`false` : sans « × 3,3 »)`, l (900), avancement, decimales, avant, apres, couleur` | `{"type":"comparaison","noms":["Avant","Après"],"valeurs":[1200,3900],"apres":" €"}` |
| `code` | `code, langage` (`js ts python shell json`)`, titre, l (940), taille (32), frappe, enAvant` (lignes)`, actif` | `{"type":"code","langage":"ts","code":"const a = 1;","frappe":30,"enAvant":[1]}` |
| `terminal` | `lignes` (`"$ …"` : commande tapée ; sinon sortie ; ou `{texte, t, couleur}`)`, titre, l (940), taille (30), frappe (28), invite` | `{"type":"terminal","lignes":["$ rude rendre demo","Terminé en 12 s"]}` |
| `bulles` | `messages` `[{texte, cote: "gauche"\|"droite", t?}]`, `l (680), h, taille (36), pas (1.3), points` | `{"type":"bulles","messages":[{"texte":"Prêt ?","cote":"droite"},{"texte":"Oui !"}]}` |
| `telephone` | `h (900), l, source, style, enfants` | `{"type":"telephone","source":"medias/capture.png"}` |
| `navigateur` | `l (1100), h (700), url, source, style, enfants` | `{"type":"navigateur","url":"rude.local","enfants":[{"type":"texte","texte":"Accueil"}]}` |
| `chronologie` | `etapes` (noms ou `{nom, detail, date}`)`, verticale, l (1500), h, avancement, temps` | `{"type":"chronologie","etapes":["Tourner","Monter","Publier"]}` |
| `tableau` | `colonnes, lignes` (`true`/`false` → coche, croix)`, l (1000), taille, enAvant` (colonne dès 1)`, pas, temps, style` | `{"type":"tableau","colonnes":["","Rude"],"lignes":[["Gratuit",true]],"enAvant":2}` |
| `liste` | `items, numeros, l (860), taille (46), pas (0.6), temps, couleur` | `{"type":"liste","numeros":true,"items":["Filmer","Publier"]}` |
| `citation` | `texte, auteur, role, l (920), taille (54)` | `{"type":"citation","texte":"Choisir ce qui reste.","auteur":"Valentin"}` |

- Valeurs négatives : `barres` descend sous le zéro (en rouge), `classement` part à gauche, `comparaison` montre la taille en rouge. `courbe` demande au moins deux valeurs.
- `classement` sans `periodes` ni `valeurs` : des barres horizontales triées.
- `barres`, `courbe`, `anneau`, `camembert`, `classement`, `comparaison`, `chronologie` se dessinent seuls à partir de `debut`. Donner `avancement` (0 à 1) ou l'animer dans `etats` pour régler soi-même.
- `temps` (secondes, comme `t` des états) cale chaque ligne de `liste` et `tableau`, chaque étape de `chronologie`, sur la voix : `temps: [mot('couper'), mot('illustrer')]`. Même rôle : `t` des `messages` et des `lignes` de terminal.
- `code` (avec `frappe`), `terminal`, `tableau` grandissent avec leur contenu, ancrés en haut. `enAvant` de `code` s'allume à la fin de la frappe, ou selon `etats: [{ t, actif: 1 }]`.
- Une ligne de code trop longue réduit toute la police : couper les lignes au-delà de 50 caractères en vertical.
- `telephone`, `navigateur` : les `enfants` sont placés par rapport au centre de l'écran et rognés. `source` est une image (couvre l'écran).
- En 9:16, `chronologie` prend `verticale: true` ; les blocs larges se réduisent par `echelle` (largeur utile : 1000 unités).
- Exemple : `exemples/habillage-blocs.mjs`. Pour un titre, un bandeau, un écran de fin sans module : `docs/HABILLAGE.md`.

## Caler sur les mots

- `quand(import.meta.url, 'medias/voix.wav.json')` rend `mot('idées', { n, apres, decalage })`, en secondes. Il accepte une fiche de voix ou des sous-titres. Un mot introuvable arrête le rendu et propose les mots proches.
- Les temps de l'infographie comptent depuis le début du calque : si le calque ne commence pas à 0, passer `{ origine: debutDuCalque }` à `quand`.
- Mot répété (« vidéos ») : `apres: mot('moins')`.
- Écran vide pendant un trajet : montrer des emplacements estompés (`opacite: 0.5`) dès l'arrivée, puis leur contenu au mot (`debut` sur les enfants, état `opacite: 1` sur la carte).
- `apparait` est lisible environ 0,1 s après `debut`. Pour une première image non vide, donner au premier élément un `debut` négatif (`mot('monter') - 0.3`).
- Vérifier : `rude apercu` à chaque mot + 0,15 s. Un élément à l'heure mais hors champ ne compte pas.

## Visage décalé avec panneau

La vidéo glisse à droite, un dégradé couvre la gauche, puis une infographie transparente (`fond: false`) s'affiche. Calques de `projets/essai-panneau/projet.json` (prise 1920x1080, 6 s, personnage au centre ; module : `panneau.mjs`) :

```json
[
  {"id": "prise", "type": "video", "source": "medias/marche.mov", "debut": 0, "duree": 6, "cles": {"x": [{"t": 0, "v": 0.5}, {"t": 0.7, "v": 0.5}, {"t": 1.4, "v": 0.72, "courbe": "douce"}, {"t": 4.9, "v": 0.72}, {"t": 5.6, "v": 0.5, "courbe": "douce"}]}},
  {"id": "nuit", "type": "forme", "forme": "rectangle", "debut": 0.7, "duree": 4.9, "largeur": 0.58, "hauteur": 1, "x": -0.067, "degrade": {"angle": 0, "couleurs": ["#050c19", "#050c19", "#050c19", "rgba(5,12,25,0)"]}, "cles": {"x": [{"t": 0, "v": -0.067}, {"t": 0.7, "v": 0.29, "courbe": "douce"}, {"t": 4.2, "v": 0.29}, {"t": 4.9, "v": -0.067, "courbe": "douce"}], "opacite": [{"t": 0, "v": 0}, {"t": 0.2, "v": 1}, {"t": 4.7, "v": 1}, {"t": 4.9, "v": 0}]}},
  {"id": "panneau", "type": "code", "module": "panneau.mjs", "debut": 0, "duree": 6}
]
```

- `x` d'un calque est son centre, en fraction de la largeur : 0,72 pousse la prise de 22 %. Vérifier où se trouve le visage sur toute la prise avant de choisir.
- Le dégradé glisse avec la vidéo et sa part opaque (trois premières couleurs) dépasse toujours le bord gauche de celle-ci, d'un bout à l'autre.
- `fond` du projet à la couleur du dégradé (`#050c19`) : aucun noir, même au bord.
- Les `cles` comptent depuis le début **du calque** : le dégradé commence à 0,7 s, ses temps sont décalés d'autant.
- Dans l'infographie, `x = (fraction - 0.5) * 1920` : la carte centrée à 0,24 est à `x: -500`.
- Une bannière basse se met du côté libre, pas sous la personne.

## Icônes dessinées

Sans générer d'image : une centaine d'icônes au trait, d'un même style (grille de 48). `./bin/rude icones [mots…] [--style trait|plein|tuile]` donne les noms et une planche à regarder. Plusieurs mots : toutes les icônes qui répondent à l'un d'eux, celles qui en réunissent le plus d'abord ; `motsSansResultat` nomme les mots sans icône.

```js
{ type: 'icone', nom: 'ampoule', rendu: 'tuile', taille: 220 }        // 'trait' (défaut), 'plein' ou 'tuile' (dégradé, relief, ombre)
{ type: 'icone', nom: 'alerte', taille: 160, couleur: 'alerte' }      // `accent: true` : orange du thème
{ type: 'icone', nom: 'coche', trace: 0, etats: [{ t: 2, trace: 1 }] } // tracé réglé, sur un mot par exemple
```

- Sans `trace`, l'icône se trace seule en 1,2 s à partir de `debut` ; `trace: 1` l'affiche d'emblée.
- `tuile: true` pose en plus la plaque sombre du thème (comme pour une image).
- Sans module : `rude:habillage/icone` (`docs/HABILLAGE.md`).

## Images détourées

Quand aucune icône dessinée ne convient : une image par icône, avec le même prompt commun, puis détourage.

```sh
./bin/rude image <projet> --prompt "a red alarm clock, single 3D icon, soft matte clay render, rounded chunky shapes, soft studio lighting, slight three-quarter angle, centered with margin, plain light grey background, no text, no letters" --fichier ico-reveil --format carre
./bin/rude detourer <projet> --image medias/ico-reveil.png --fichier reveil-net
```

- Regarder chaque résultat, sur fond sombre : il peut rester un liseré clair (c'est le cas de ce réveil), et « no text » n'empêche pas les chiffres d'un cadran.
- Le détourage supprime les morceaux détachés : préférer un objet d'un seul tenant.
- Une icône sombre disparaît sur une tuile sombre : la mettre dans une `carte` `style: 'claire'`.

## Lisibilité

- Sujets : sur un écran de téléphone, un élément principal fait au moins 700 unités de large ; zoom de caméra 1.05 à 1.15 sur la scène du moment.
- Pas de carte vide avant son mot : la faire arriver à son mot (`debut`), ou lui donner tout de suite son titre.
- Fond : le bleu nuit par défaut paraît noir après encodage. Pour l'éclaircir : `theme: { fond: ['#1a3563', '#0a1630'] }` (le défaut ne change pas, pour les vidéos existantes).

## Pièges

- `dessin` sans `l` et `h` : dès qu'il est flou ou transparent, tout le cadre est retraité. Les donner, centrés sur l'origine.
- `profondeur` ne vaut que pour un élément de premier niveau.
- `depuis` (entrée `jaillit`) vaut `[0, 0]` par défaut : au premier niveau, c'est le centre du monde. Dans une scène éloignée, donner `depuis: [x, y]` de cette scène, sinon l'élément traverse l'écran.
- Au premier niveau, ajouter à tous les `y` celui de la scène, pas seulement aux `x`.
- Pas de `Math.random()` ni d'état gardé entre deux images.

## Temps par image

Mesuré ici, temps au mur, encodage compris : environ 18 ms par image en 1920x1080 (19,2 s de film en 10 s), 8 ms en brouillon 960x540. Panneau sur vidéo, 1080p : environ 17 ms.

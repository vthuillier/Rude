# Personnages 3D animés

Un modèle de `rude modele3d` est une statue d'un seul bloc. `rude articuler` lui donne un squelette ; `rude scene3d --gestes` le fait bouger.

## 1. Placer les os

```sh
./bin/rude articuler <projet> --glb medias/renard.glb
```

Rend `rendus/os-renard.png` : face et profil, avec une graduation. Regarde l'image, lis les coordonnées, écris `squelette.json` dans le projet. Copie `exemples/squelette-renard.json` et corrige les nombres.

Repère : `z` vers le haut, visage vers `-y`, `x` vers la gauche du personnage (à droite sur l'image).

| Champ | Sens |
|---|---|
| `os.<nom>.de`, `a` | Articulation, puis bout de l'os : `[x, y, z]` |
| `parent` | Os qui l'entraîne. Un seul os n'en a pas : le bassin |
| `souplesse` | Demi-largeur du pli, 0.06 par défaut. Plus grand : plus rond |
| `zone` | Oreille, queue, jambe : rayon autour de l'os (et de ceux qui le suivent) qui bouge avec lui. À régler si un bout du corps suit à tort |
| `membres` | Bras soudés au corps, à décoller : leurs os dans l'ordre, et leur `rayon` (demi-épaisseur) |

```sh
./bin/rude articuler <projet> --glb medias/renard.glb --squelette squelette.json
```

Une vingtaine de secondes. Donne `medias/renard-articule.glb` ; l'original ne change pas.

## 2. Écrire les gestes

Un module `.mjs` du projet. À copier : `exemples/danse.mjs` (salut, danse sur le tempo, saut).

```js
export const ancres = ['pied.G', 'pied.D']; // restent au sol, les genoux se plient seuls
export const avance = true;                 // le corps avance de ce que les pieds posés reculent
export function pose({ t, p, duree, image, parametres, son, corps }) {
  return { bassin: { dz: -0.03 }, 'bras.G': { y: -78 }, tete: { x: 5, z: 10 } };
}
```

- `x`, `y`, `z` : degrés autour des axes du personnage au repos, en plus du mouvement du parent. `y` négatif écarte le bras gauche, `y` positif le droit ; `x` négatif envoie un bras vers l'avant ; `z` positif tourne vers sa gauche.
- `dx`, `dy`, `dz` : déplacement, dans l'unité du modèle. Utile pour le bassin et les ancres. Sur un os à parent, préfère les angles.
- **Pieds** : les jambes sont calculées depuis la place du pied (cinématique inverse). Un pied est « au sol » quand son `dz` est nul. Avec `export const avance = true`, un pied au sol ne bouge pas : ce qu'il recule dans le geste (`dy` positif), c'est le corps qui l'avance ; en l'air, l'élan est gardé. Une cible trop loin pour la jambe fait descendre le bassin juste assez. Le résultat de `scene3d` donne `pieds.glissement` (mesuré par Blender sur le squelette, en unités du modèle) et `pieds.parcours`.
- `--parametres '{"cap":60}'` tourne le personnage et son chemin : 0 face à la caméra, 90 de profil vers la droite de l'image. La caméra est fixe : un long trajet rend le personnage petit.
- `corps` : mensurations lues dans le `.glb` (`os` au repos, `jambe`, `hanche`, `bras`, `hauteur`) et `corps.viser(cote, cible, coude, doigts)`, qui rend les angles `bras`, `avantbras` et `main` amenant le poignet à `cible`, doigts vers la direction `doigts`. Écrivez les longueurs en part de `corps.jambe` ou `corps.bras` : le geste ira à un petit comme à un grand.
- Une ancre a besoin de deux os au-dessus d'elle. Pour un saut, donne le même `dz` au bassin et aux deux pieds.
- `son` : comme dans les calques `code`, avec `--son <id de piste>` (déjà passée par `rude rythme`) et `--debut`, seconde du montage où le plan commence.
- Le résultat dépend seulement des `infos` : pas de hasard, pas d'état gardé.

### Gestes prêts

Essayés sur deux personnages (le ciré, trapu ; un grand à longues jambes) ; os communs seulement (sans oreilles ni queue). Tous les paramètres sont en tête de fichier.

| Module (`exemples/geste-…`) | Geste | Paramètres utiles |
|---|---|---|
| `attendre.mjs` | respire, change de jambe d'appui, regarde à côté | `periode`, `curieux` |
| `marcher.mjs` | marche en avançant ; avec `--son`, un pas par temps | `cadence`, `pas`, `surPlace`, `cap` |
| `courir.mjs` | court, avec un temps en l'air | `cadence`, `pas`, `surPlace`, `cap` |
| `sauter.mjs` | élan, envol bras levés, réception amortie | `debut`, `hauteur`, `fois` |
| `accroupir.mjs` | s'accroupit puis se relève (pas de siège : pas de « s'asseoir ») | `debut`, `fin`, `profondeur` |
| `saluer.mjs` | salue de la main | `bras`, `debut`, `fin` |
| `pointer.mjs` | désigne quelque chose à côté et le regarde | `bras`, `hauteur`, `debut`, `fin` |
| `applaudir.mjs` | applaudit devant la poitrine | `cadence`, `ecart` |
| `hausser.mjs` | hausse les épaules, paumes ouvertes | `debut`, `fin` |
| `reflechir.mjs` | main au menton, regard ailleurs | `bras`, `menton`, `fin` |
| `repondre.mjs` | dit oui ou non de la tête | `reponse`, `fois` |

### Enchaîner

```sh
--gestes "geste-marcher.mjs,geste-saluer.mjs@1.6,geste-hausser.mjs@4"
```

Chaque module prend la suite à l'heure dite, en `fondu` secondes (0.6, réglable dans `--parametres`). Son `t` repart de 0 et sa `duree` est celle de son morceau. Les pieds qui changent de place font un petit pas l'un après l'autre : rien ne traîne au sol. Les paramètres sont communs à tous les modules (`cap`, `debut`…) : donnez-leur des valeurs qui conviennent à chacun.

## Visage : clignements et bouche

```sh
./bin/rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-attendre.mjs --visage visage.json --voix medias/voix.wav --duree 4
```

`visage.json` donne des ellipses vues de face (centre `x`, `z`, demi-axes `rx`, `rz`), lues sur l'image de `rude articuler` :

```json
{ "yeux": [{ "x": -0.047, "z": 1.807, "rx": 0.036, "rz": 0.034 }, { "x": 0.06, "z": 1.807, "rx": 0.036, "rz": 0.034 }],
  "bouche": { "x": 0.006, "z": 1.695, "rx": 0.052, "rz": 0.028 } }
```

- Paupières et bouche sont peintes au rendu sur la surface : aucune géométrie ajoutée, le `.glb` ne change pas. La couleur des paupières est relevée au-dessus des yeux (`"peau": "#rrggbb"` pour l'imposer).
- `yeux` seuls suffisent (personnage sans bouche). Les clignements viennent tout seuls, toutes les 3 s environ.
- `--voix` : un fichier, ou l'`id` d'une piste de `sons`. La bouche suit le volume, se ferme entre les mots de la fiche `.wav.json` et s'arrondit sur les « o » et « ou ». Ce n'est pas un calage phonème par phonème. `--debut` : seconde du montage (piste) ou de la voix (fichier) où le plan commence.
- Regardez de près un instant où les yeux sont fermés et un où la bouche est ouverte : une ellipse mal placée se voit tout de suite.

## 3. Regarder, puis rendre

```sh
./bin/rude scene3d <projet> --glb medias/renard-articule.glb --gestes danse.mjs --son musique --duree 9 --parametres '{"saut":7}' --t 0,1,3,7.2
./bin/rude scene3d <projet> --glb medias/renard-articule.glb --gestes danse.mjs --son musique --duree 9 --parametres '{"saut":7}'
```

`--qualite rapide --largeur 540 --hauteur 960` avec `--t` : 16 poses en 4 s environ. Le cadre contient tous les gestes. La caméra est fixe par défaut ; `--mouvement` reste possible.

## Limites

- Essayé sur deux personnages debout, bras le long du corps.
- Modèle articulé avant cette version : refaites `rude articuler` pour que les talons suivent les pieds.
- Jambes : `zone` sur les cuisses doit couvrir tout le bas du pantalon (0.18 pour un grand à pantalon ample ; les deux jambes s'arrêtent d'elles-mêmes à mi-chemin). Trop petite, un revers s'étire en pointe à l'accroupi.
- Accroupi à fond, de face, de longues jambes se lisent mal (genoux en boule) : préférez `"cap":60`.
- Bras levé à 90° et coude plié à 50° : plis propres. Au-delà, regarde de près.
- La coupe retire les miettes de maillage et rebouche les trous. Sur stderr, `nettoyage : … bords ouverts 12 -> 0` : s'il en reste, regarde de près la jonction des membres.
- Les zones cachées avant (dessous de bras, flancs) sont rebouchées en couleur unie.
- Visage : ni sourire ni sourcils ; la bouche peinte d'origine reste visible autour de la petite ouverture.
- Les gestes ne connaissent pas l'épaisseur du corps : avec un gros ventre ou de grosses mains, réglez `ecart` (applaudir) ou `menton` (réfléchir).

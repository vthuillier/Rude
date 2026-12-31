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
export function pose({ t, p, duree, image, parametres, son }) {
  return { bassin: { dz: -0.03 }, 'bras.G': { y: -78 }, tete: { x: 5, z: 10 } };
}
```

- `x`, `y`, `z` : degrés autour des axes du personnage au repos, en plus du mouvement du parent. `y` négatif écarte le bras gauche, `y` positif le droit ; `x` négatif envoie un bras vers l'avant ; `z` positif tourne vers sa gauche.
- `dx`, `dy`, `dz` : déplacement, dans l'unité du modèle. Utile pour le bassin et les ancres. Sur un os à parent, préfère les angles.
- Une ancre a besoin de deux os au-dessus d'elle. Pour un saut, donne le même `dz` au bassin et aux deux pieds.
- `son` : comme dans les calques `code`, avec `--son <id de piste>` (déjà passée par `rude rythme`) et `--debut`, seconde du montage où le plan commence.
- Le résultat dépend seulement des `infos` : pas de hasard, pas d'état gardé.

### Gestes prêts

Essayés sur le personnage en ciré ; os communs seulement (sans oreilles ni queue). Paramètres en tête de fichier.

| Module | Geste | Paramètres utiles |
|---|---|---|
| `exemples/geste-saluer.mjs` | salue de la main | `bras`, `debut`, `fin` |
| `exemples/geste-marcher.mjs` | marche sur place ; avec `--son`, un pas par temps | `cadence`, `hauteur`, `elan` |
| `exemples/geste-pointer.mjs` | désigne quelque chose à côté et le regarde | `bras`, `hauteur` (degrés), `debut`, `fin` |

## 3. Regarder, puis rendre

```sh
./bin/rude scene3d <projet> --glb medias/renard-articule.glb --gestes danse.mjs --son musique --duree 9 --parametres '{"saut":7}' --t 0,1,3,7.2
./bin/rude scene3d <projet> --glb medias/renard-articule.glb --gestes danse.mjs --son musique --duree 9 --parametres '{"saut":7}'
```

`--qualite rapide --largeur 540 --hauteur 960` avec `--t` : 16 poses en 4 s environ. Le cadre contient tous les gestes. La caméra est fixe par défaut ; `--mouvement` reste possible.

## Limites

- Essayé sur un seul personnage, debout, bras le long du corps.
- Bras levé à 90° et coude plié à 50° : plis propres. Au-delà, regarde de près.
- La coupe retire les miettes de maillage et rebouche les trous. Sur stderr, `nettoyage : … bords ouverts 12 -> 0` : s'il en reste, regarde de près la jonction des membres.
- Les zones cachées avant (dessous de bras, flancs) sont rebouchées en couleur unie.
- Visage figé : ni clignement, ni bouche.

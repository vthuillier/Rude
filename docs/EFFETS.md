# Écrire un effet three.js

`rude effet` rend un module JavaScript avec three.js, sur le GPU, sans navigateur. Pour les particules, les shaders, les fonds animés, les habillages transparents, et les scènes longues avec des modèles `.glb`. Le texte 3D et les gros plans soignés restent à `rude scene3d` (Blender).

```sh
# Aperçu de quelques instants : rendus/effet-<nom>.png
./bin/rude effet <projet> --script particules.mjs --duree 6 --t 0,1,3,5
# Vidéo : medias/<nom>.mp4, ou .mov avec --transparent
./bin/rude effet <projet> --script particules.mjs --duree 6 --parametres '{"mot":"SALUT","assemble":2}' --fichier intro
```

| Option | Rôle |
|---|---|
| `--script`, `--duree` | module du projet, durée en secondes (120 au plus) |
| `--transparent` | ProRes 4444 avec transparence, à poser par-dessus un autre calque. Lourd : 178 Mo pour 4 s de particules |
| `--son <id>`, `--debut <s>` | piste de `sons` à écouter, et seconde du montage où l'effet sera placé. Demande `rude rythme` sur la source |
| `--parametres '{…}'` | objet JSON transmis au module |
| `--echantillons 32` | flou de mouvement : chaque image moyenne N instants (obturateur à 180°), 1 à 64. 1 par défaut (net). 32 à 48 pour la version finale ; le temps de calcul suit |
| `--t 0,1,2` | aperçu de ces instants, sans créer de média ; damier = transparent |
| `--largeur`, `--hauteur`, `--ips` | ceux du projet par défaut |

La vidéo obtenue est un média ordinaire : un calque `video` dans `projet.json`. Si la piste, son `debut` ou son `depart` changent ensuite, l'effet est à refaire.

## Le module

```js
import * as THREE from 'three/webgpu';
import { color, positionLocal, sin, vec3 } from 'three/tsl';

export function creer({ largeur, hauteur, temps, parametres }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, largeur / hauteur, 0.1, 100);
  camera.position.z = 5;
  const matiere = new THREE.MeshBasicNodeMaterial();
  matiere.colorNode = color(parametres.couleur ?? '#ff8a3c').mul(sin(temps.mul(3)).mul(0.5).add(1));
  const boule = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 20), matiere);
  scene.add(boule);
  return { scene, camera, fond: '#05040d', bloom: { force: 0.4 }, poser: ({ t, son }) => { boule.rotation.y = t; } };
}
```

`creer(contexte)` peut être asynchrone. `contexte` contient :

| Champ | Contenu |
|---|---|
| `largeur`, `hauteur`, `ips`, `images`, `duree`, `transparent`, `parametres` | la demande |
| `temps` | uniforme en secondes, à utiliser dans les shaders |
| `additif(matiere)` | matière qui ajoute sa lumière sans masquer le fond. À préférer à `THREE.AdditiveBlending`, qui le noircit |
| `pointsDuTexte(mot, n, police?)` | `n` points répartis dans les lettres (`Float32Array` x, y, z ; largeur totale 1) ; `\n` pour plusieurs lignes |
| `toile(l, h, (ctx) => …)` | texture dessinée avec Skia : c'est ainsi qu'on met du texte net |
| `await image('medias/a.png')` | texture depuis une image du projet |
| `await modele('medias/a.glb')` | modèle 3D du projet, squelette compris ; chaque appel rend un objet indépendant, qui partage géométrie et matière |
| `sonA(t)` | son à un autre instant de l'effet ; `undefined` sans `--son` |
| `ombreContact({ x, y, z, taille, hauteur, force, flou })` | plan transparent à ajouter à la scène : ombre douce de ce qui approche du sol `y`, sur un carré de côté `taille`. Seuls les objets à `castShadow` (ceux de `modele` d'office) la projettent |
| `renderer` | le `WebGPURenderer` |

Il rend `{ scene, camera }`, et au choix :
- `poser({ t, p, image, son })` : appelé avant chaque image. `son` a les mêmes champs que `infos.son` d'un calque `code`.
- `bloom: { force, rayon, seuil }` : 0.4, 0.45 et 0.8 par défaut. Il s'ajoute à `effets.bloom` du projet : n'en garder qu'un.
- `fond` : couleur ou nœud TSL. Ignoré avec `--transparent`.

`three/webgpu`, `three/tsl`, `three/addons/…` et `rude/anime` s'importent directement, même si le projet est hors du dépôt.

## Règles et pièges

- L'image dépend seulement de `temps` et de `t` : ni horloge, ni `Math.random`, ni simulation pas à pas. Pour du hasard stable : `hash(instanceIndex.add(n))`.
- `uv()` d'un `fond` a son origine en haut à gauche.
- La courbe de tons (Khronos Neutral) adoucit les extrêmes : un blanc pur sort vers 240, un orange très sombre vire au rouge.
- Un plan presque noir est signalé par `rude rendre` comme image noire : prévoir une nébuleuse ou des étoiles.
- Une vidéo dont toutes les images sont identiques est refusée. Une erreur de shader ou de module arrête le rendu et cite le message de three.js.
- `modele` lit les textures incluses dans le `.glb` seulement. Les animations du fichier sont ignorées : anime l'objet ou ses os dans `poser`.
- Un matériau refait à la main perd le relief d'un modèle allégé : garder `m.material`, ou reprendre son `normalMap` avec sa `map`. Un modèle allégé avant l'export des tangentes est à refaire avec `rude alleger`.
- Un modèle fait 160 000 triangles. Pour l'afficher en grand nombre ou de loin : `rude alleger`, puis `THREE.InstancedMesh` avec sa géométrie et sa matière.

## Exemples

À copier dans le projet ; les paramètres sont décrits en tête de chaque fichier. Tous acceptent `--son` et `--transparent`.

| Module | Ce qu'on voit | Paramètres utiles |
|---|---|---|
| `effet-tunnel.mjs` | tunnel de traits et d'anneaux de lumière : transition, fond de titre | `couleurs`, `vitesse`, `virage` |
| `effet-confettis.mjs` | deux canons ou une pluie de confettis, à poser sur la vidéo | `mode`, `depart`, `nombre`, `couleurs` |
| `effet-meteo.mjs` | pluie ou neige en profondeur | `temps` (`pluie`, `neige`), `vent`, `fond` |
| `effet-synthwave.mjs` | grille, montagnes et soleil rétro | `grille`, `soleil`, `ciel`, `relief` |
| `effet-encre.mjs` | dégradé liquide ; en transparent, volutes d'encre | `couleurs` (quatre), `echelle`, `densite` |
- `exemples/particules.mjs` : point, explosion, galaxie, mot ; paramètres décrits en tête du fichier.
- `exemples/decor.mjs` : aurore et sol de points qui réagit aux graves et aux temps.

## Mesures (Mac mini M6, 1080x1920, 30 i/s)

| Rendu | Temps de calcul |
|---|---|
| 300 000 particules, bloom, 13,5 s de vidéo | environ 14 s |
| 300 000 particules, bloom, 6 s de vidéo | environ 3 s |
| Décor réactif, 5 s de vidéo | 2,6 s |
| Particules transparentes, 4 s de vidéo | 1,3 s |

## Entretien

Code : `src/generation/effet.ts` (demande, fiche) lance `src/effet/moteur.ts` dans un processus à part. `three` et `webgpu` ont une version exacte dans `package.json` : leur interface change souvent. Avant une mise à jour, relancer `test/effet.test.ts` et regarder un aperçu. Le moteur appelle `renderer._nodes.nodeFrame.update()`, une partie interne de three : sans elle, la vidéo est immobile.

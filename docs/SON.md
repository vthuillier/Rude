# Le son

## Champs d'une piste de `sons` (tous facultatifs)

```json
{ "id": "nappe", "role": "musique", "source": "medias/m.wav", "debut": 0,
  "cles": [{ "t": 0, "v": 0 }, { "t": 8, "v": 0 }, { "t": 10, "v": -12, "courbe": "douce" }] }
```

| Champ | Exemple | Effet |
|---|---|---|
| `cles` | `[{"t":0,"v":-20},{"t":2,"v":0}]` | dB **ajoutés** à `gain` ; `t` depuis le début de la piste |
| `vitesse` | `1.15` | 0.25 à 4, sans changer la hauteur ; `duree` reste en secondes du montage (précision : voir plus bas) |
| `hauteur` | `-3` | demi-tons (-24 à 24), sans changer la durée |
| `panoramique` | `-0.5` | -1 à gauche, 1 à droite |
| `filtre` | `"telephone"` | `telephone`, `radio`, `etouffe`, `grotte`, `echo` ; la queue d'un écho dépasse la fin de la piste |
| `attenuation` | `0.5` | musique et ambiance : part de la baisse sous la voix. 1 (défaut) = habituelle, 0.5 = moitié en dB, 0 = ne baisse pas |

Précision de `vitesse` et `hauteur`, mesurée sur des clics : ±10 ms aux réglages courants (vitesse 0.5 à 4, ±12 demi-tons), ±25 ms à 0.25 ou 24 demi-tons, jusqu'à 150 ms en cumulant les deux extrêmes. Pour un son à caler à l'image près, vérifier avec `rude apercu` et ajuster `debut`.

Le son d'un calque vidéo accepte `sonFiltre` et `sonCles` (mêmes valeurs ; `gain` obligatoire).
`rude soustitrer` et `infos.son` tiennent compte de `vitesse`.

## Bruitages par synthèse

```
rude sfx --liste
rude sfx demo --type whoosh --duree 0.6 --intensite 0.8 --graine 3 --fichier passage
```

Instantané, sans modèle, identique à graine égale. WAV stéréo 48 kHz, crête -3 dBFS : régler le volume par `gain` (autour de -14).
La réponse donne `pic`, l'instant le plus fort : pour le faire tomber à `T`, poser `"debut": T - pic`.
Terminer un `riser` sur la coupe (`debut = T - duree`), poser un `impact` à la coupe.
La synthèse a été vérifiée par la mesure seulement : écouter avant de livrer.

## Ponctuer d'un coup

```
rude ponctuer demo                        # un bruit adapté à chaque passage
rude ponctuer demo --type pop --gain -20 --remplacer
```

Pose une piste `sfx_<calque>` par entrée animée, sommet au milieu du passage. Sans `--type` :

| Entrée | Bruit |
|---|---|
| `glitch` | `glitch` |
| `glisser-*`, `zoom`, `zoom-flou`, `rotation`, `file-*` | `whoosh` |
| `balayage-*`, `volets` | `swoosh-papier` |
| `iris` | `whoosh-grave` |
| `rebond` | `pop` |
| `fondu`, `flou` | rien |

Jusqu'à quatre variantes par bruit, tour à tour (`medias/sfx-<type>-1.wav` à `-4`). `vinyle`, `vent` et `tic-tac` sont refusés : ils n'ont pas de coup à caler.
Deux entrées simultanées : un seul bruit. Relançable sans doublon. `--remplacer` ne retire que les pistes posées par `ponctuer` (id `sfx_<calque>` d'un calque présent, source `medias/sfx-<type>-n.wav`), puis les refait ; une piste ajoutée à la main reste, comme celle d'un calque supprimé depuis.

## Voir et mesurer

```
rude ondes demo --source medias/voix.wav --de 4 --a 9
rude mesurer demo --source medias/voix.wav
```

`ondes` écrit `rendus/<média>-ondes.png` : forme d'onde graduée (rouge : saturé), mots dessous (fiche ou analyse), temps du rythme si `rude rythme` a tourné. Au-delà d'une vingtaine de secondes, des mots manquent de place (`motsCaches`) : resserrer.
`mesurer` rend `volume` (LUFS), `crete` (dBTP), `plage` (LU), `bruit` (dBFS, `null` si rien ne permet de l'isoler), `silences` et un conseil par problème ; le conseil de bruit de fond ne vaut que pour des paroles (voix générée, ou son analysé).

## Musique et bruitages générés

`rude musique` rend `finUtile` : la musique peut se taire avant la durée demandée, et un avertissement le dit au-delà d'une seconde d'écart. Demander plus long puis couper par `duree` et `fonduSortie`, ou boucler. Un son entièrement muet est refusé.

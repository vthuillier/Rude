# Montage d'images sans parole

## D'un rush à un montage

```sh
rude reperer sortie --source medias/rush.mov            # puis Read sur la planche
rude monter-musique sortie --musique medias/m.wav --source medias/rush.mov --duree 30
rude apercu sortie --t 0,2,4,6                          # puis retoucher projet.json
```

**`reperer`** écrit `analyses/<média>.moments.json` et `.moments.png` (`#rang temps note`, début, milieu, fin de chaque moment). `--nombre` : moments montrés (20) ; `--duree` : longueur d'un moment (2 s). Il écarte le noir, le surexposé, le flou et le tremblé. La note mêle netteté, mouvement, exposition, son et couleur, et **les visages passent devant** (Apple Vision, une image par seconde ; bonus selon leur taille et leur nombre, `visages: n`). Le classement pénalise ce qui ressemble aux moments déjà pris : il ne suit donc pas exactement les notes. Elle ne sait pas ce qui est intéressant, **la planche décide** : un visage de dos ou à contre-jour peut manquer, une goutte sur l'objectif n'est pas détectée. Environ 30 s de calcul pour 10 min de 1080p.

**`monter-musique`** pose des calques `mm_001…` (son du rush à -12 dB) et la piste `mm_musique`. Coupes sur les temps, plans courts quand la musique monte, un moment à visages sur le temps fort et un autre au dernier plan (un seul : au dernier), sinon les meilleurs au début et sur le temps fort ; le reste dans l'ordre du tournage. `--rythme calme|normal|nerveux` (plans d'environ 4, 2, 1 s), `--depart` (où commencer dans le morceau, par défaut le premier temps), `--remplacer`. Plusieurs `--source` sont alternées. Aucun plan n'est plus long que sa source (à une image près) : avec des clips courts, les plans sont recoupés, et `avertissements` le dit.

Pour changer un plan : remplacer `source` et `depart` du calque, sans toucher `debut` ni `duree`.

## Rush parlé : ce que `derusher` retire

Les « euh », les faux départs (phrase suspendue ou bégayée puis reprise avec les mêmes premiers mots) et les redites (prise refaite : la dernière est gardée). Une répétition qui peut être voulue (« Il y a… Il y a… ») est **gardée** et marquée « répétition à vérifier » : à toi de trancher. « Très, très » n'est pas touché. Ces repères viennent d'`analyser` : un rush déjà analysé garde les anciens tant qu'on ne le relance pas.

Après `nettoyer`, inutile de refaire le plan : `rude assembler p --plan montages/rush.json --source medias/rush-nettoye.mov` (même rush et même durée exigés ; `nettoyer` donne la commande).

## Traiter un média

Chacun écrit un nouveau média dans `medias/`.

| Commande | Effet | À savoir |
|---|---|---|
| `stabiliser --force leger\|fort` | Vision mesure, la trajectoire est lissée ; recadrage de 5 ou 10 % par bord | Rend `secousseAvant` et `secousseApres`. Sans gain quand c'est la scène qui bouge (eau, sujet proche, caméra fixée au corps) : garder l'original |
| `ameliorer --bruit leger\|fort --nettete --ips 60` | hqdn3d, cas, images intermédiaires | Aucune IA. `--ips` est très long |
| `accelerer --cles "0:1,3:0.4,5:1" [--son couper]` | `temps de la source : vitesse` (0.1 à 10), transitions douces | Le son garde sa hauteur. Sous la cadence disponible, les images sont calculées : lent (une minute pour 6 s en 1080p), et les détails fins se déforment |

## Fondus après un dérushage

`rude assembler … --transitions fondu:0.2` : les plans se chevauchent, image et son. Le son passe alors par des pistes `voix` (les calques sont muets), et la vidéo raccourcit d'autant.

## Vidéos de téléphone

`importer` fabrique le média de travail : droit, SDR BT.709, cadence du projet, son à 48 kHz calé sur l'image.

- **HDR (HLG, PQ, 10 bits)** : converti par table (`src/montage/couleurs.ts`). Les couleurs sous 70 % du blanc de référence ressortent à l'identique ; au-dessus, les hautes lumières se tassent (le blanc de référence sort à 238).
- **Apple Log** (iPhone 15 Pro et suivants) : reconnu par AVFoundation (`natif/journal.swift`, ffprobe ne voit pas l'étiquette) et converti avec la courbe du livre blanc d'Apple ; blanc à 90 % clair, gris 18 % à 125. Le rendu des hautes lumières est le nôtre, pas la LUT d'Apple ; le noir absolu reste un peu relevé. Apple Log 2 n'est pas converti, seulement signalé.
- **120 et 240 im/s** : ramenées à la cadence du projet, mais `accelerer` et `ralentir` reprennent les images dans `originaux/`. `ralentiPossible` (résultat d'`importer`) est la vitesse la plus basse sans image inventée. `ralentir` s'arrête à 0,2 ; `accelerer` descend à 0,1. Ne marche pas sur un média retouché (`stabiliser`, `ameliorer`) : ralentir d'abord.
- **Plusieurs pistes son** : seule la première est gardée, et c'est dit (`pistesSon` dans la fiche).
- **`assembler --suivre-visage` à deux** : les deux visages sont gardés tant qu'ils tiennent dans le cadre (en 9:16 depuis du 16:9, rarement), sinon le principal. Un cadrage dure au moins 2 s. Qui parle n'est pas reconnu. Les analyses plus anciennes ne connaissent qu'un visage : relancer `analyser`.

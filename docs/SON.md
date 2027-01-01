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

## Voix off

```
rude voix demo --texte "Il pèse 250 Mo. [pause 0.8] Vraiment." --fichier voix [--voix claire] [--debit 0.9]
rude voix demo --texte "…texte corrigé…" --fichier voix --reprendre medias/voix.wav
```

**Pauses.** `[pause 0.6]` (0.05 à 10 s ; `[pause]` = 0.5) pose un silence de cette durée, jamais dit ni affiché. Il coupe la synthèse à cet endroit : au milieu d'une phrase, l'intonation retombe.
**Débit.** `--debit` de 0.75 à 1.3, sans changer la hauteur ; les pauses gardent leur durée.
**Reprise.** `--reprendre` écrit un nouveau son où seuls les morceaux changés sont redits (`reprise: {repris, redits}`). La coupe se fait aux phrases, par morceaux de 280 caractères au plus. Voix, style, débit et graine sont ceux de la prise reprise ; changer l'un des trois premiers redit tout.

### Prononciation

Un lexique remplace un mot par sa graphie à dire, pour la voix seulement : les mots calés et les sous-titres gardent le mot d'origine. `config/lexique.json` (vide au départ) vaut pour tous les projets, `<projet>/lexique.json` le complète et l'emporte.

```json
{ "GitHub": "guite-heube", "Nguyen": "n'gouyène" }
```

Mot entier ; un mot avec une majuscule après la première lettre (`IA`, `GitHub`) doit être écrit tel quel. Vérifier le résultat à l'oreille.

En français, ces lectures ratées par le modèle (mesurées par retranscription) sont réécrites d'office : `Mo` `Go` `Ko` `To` après un nombre, `min` après un nombre, `km/h`, `-5` (le signe se perdait), `n°`, `x3`, `@`, `https://` et les `/` d'une adresse. Nombres, dates, heures, euros, pourcentages, ordinaux, chiffres romains et sigles courants sont laissés au modèle, qui les lit bien. Pour un autre raté : le lexique.

### Contrôle à l'écoute

Chaque voix est retranscrite et comparée au texte. Un morceau où un mot manque est redit avec une autre graine, deux fois au plus ; ce qui reste est dans `avertissements`. Coût : 3 à 10 s par voix (attente du verrou non comprise), plus une synthèse par nouvel essai (environ 10 à 30 s). `--sans-controle` le saute.
Seul un mot entendu **en moins** compte : un mot mal prononcé, un nombre faux ou un mot remplacé par un autre passent. Le contrôle ne remplace pas l'écoute.

## Dialogue

```
rude dialogue demo --texte dialogue.txt --fichier echange [--enchainement 0.25] [--debit 1.1]
```

Une réplique par ligne, `voix: texte` (voix de `rude voix --liste`, `#` commente) ; ou en JSON `[{"voix":"claire","texte":"…","pause":0.8,"locuteur":"Léa","style":"…"}]`, `pause` étant le silence après la réplique. Les voix françaises (`antoine`, `claire`, `louis`) n'ont pas de style.
Un seul son, mis au même niveau d'une voix à l'autre ; la réponse donne `repliques` (locuteur, début, fin) et chaque mot de la fiche porte son `locuteur`. `rude soustitrer` ne mêle jamais deux locuteurs dans un écran ; pour les colorer :

```json
"sousTitres": { "fichier": "soustitres/fr.json", "style": { "locuteurs": { "claire": "#7dd3fc", "louis": "#fca5a5" } } }
```

Le mot en cours garde `couleurActive`. L'export ASS ignore ces couleurs.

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

Pose une piste `sfx_<calque>` par entrée animée, sommet au milieu du passage. Les habillages ont leur propre entrée : `pop` (icone, compteur, rebours, abonnement, reseaux, localisation), `whoosh` (nom, titre, fin, alerte, avant-apres), `swoosh-papier` (chapitre, citation, fleche) ; progression, spectre, generique, fond, cinetique et `depart: "pose"` restent muets. `ignores` liste chaque calque animé laissé muet : `{calque, raison}`. Sans `--type` :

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

## Une musique à la durée de la vidéo

```
rude ajuster-musique demo --source medias/musique.wav --duree 42
```

Écrit un nouveau WAV (`medias/musique-42s.wav`) à l'échantillon près, à poser à la place de l'ancien ; `projet.json` n'est pas touché.
Il raccourcit ou allonge en sautant d'un temps à un autre qui lui ressemble (harmonie, timbre, niveau, place dans la mesure), avec un fondu croisé de 30 ms juste avant le temps.
La vraie fin est gardée (`fin: "vraie"`) ; si la source s'arrête en plein élan, `fin: "fondu"`. Un peu du début peut être retiré (`coupeAuDebut`, secondes) pour tomber juste.

Chaque raccord est mesuré : `t` (seconde dans le résultat), `de` et `vers` (secondes dans la source), `ressemblance` (1 = identiques), `correlation` des formes d'onde, `creux` (dB, négatif = trou), `clic` (cassure rapportée à la source, 1 = aucune de plus), `ecartNiveau` (dB d'un temps au suivant), `ecartTempo` (% réécouté autour du raccord ; quelques pour cent sont le grain de la mesure).
**La mesure ne dit pas si la phrase musicale tient** : écouter autour de chaque `t`, surtout si un avertissement le signale.
Il faut un son avec des temps (12 au moins) ; sinon, `boucle`, `duree` et `fonduSortie`.

## Tempo irrégulier

`rude rythme` suit un morceau qui accélère, ralentit ou change de tempo (dès 12 s de son) et rend alors `variable: { min, max }` ; `tempo` n'est que le plus fréquent. Un changement est situé à quelques temps près, et le tempo peut toujours sortir double ou moitié.
L'analyse est jugée sur le contenu du son : copier un projet, même sans les dates, ne la périme pas. Une analyse plus ancienne, sans empreinte, suit encore la date du fichier ; relancer `rude rythme` la complète.

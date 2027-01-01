# Habillage prêt à poser (`rude:habillage/<nom>`)

Un calque `code` sans module à écrire : tout passe par `parametres`. `./bin/rude habillage --liste` donne chaque élément, ses paramètres et leurs valeurs par défaut.

```json
{ "id": "nom", "type": "code", "module": "rude:habillage/nom", "debut": 2, "duree": 4, "parametres": { "nom": "Valentin", "fonction": "Créateur de Rude" } }
```

- L'entrée et la sortie suivent `debut` et `duree` du calque : ne pas ajouter d'`entree` ni de `sortie`.
- En vertical, les bandeaux (`icone`, `nom`, `chapitre`, `reseaux`, `localisation`, `alerte`, `abonnement`) sont grossis de 20 %.
- `titre` (`plein`) et `fin` : dégradé animé de `fond` à `fond2`.
- Communs : `echelle`, `police`, `accent`, `couleur`, `fond` ; `x`, `y` (centre, fraction du cadre) pour les éléments placés, `null` = place par défaut dans la zone sûre (en vertical : hors des 12 % du haut et 20 % du bas).
- Deux éléments au même endroit au même moment se recouvrent : `nom`, `reseaux` (bas gauche) et `abonnement` (bas centre) se suivent, ou se déplacent par `x`, `y`.
- Un paramètre, un style ou un nom inconnu arrête `verifier` et le rendu en donnant les valeurs possibles.
- `rude verifier` signale un habillage ou un texte posé sur un visage (des yeux à la bouche) quand `analyses/<média>.json` existe déjà ; il n'analyse rien. Il se tait sous un calque `code` du projet (il ne sait pas ce qu'il cache), sur une vidéo floue, pâle, tournée, masquée ou à clés.
- Un signe qu'une police n'a pas, ou dessine faux (« ≠ » d'Anton), vient d'une police de secours (Poppins), partout : rien à régler.
- Exemple complet : `exemples/habillage-projet.json` (à copier en `projets/habillage/projet.json`).

`parametres` d'exemple, un par élément (`module` = `rude:habillage/` + nom) :

| Nom | Ce que c'est | `parametres` |
|---|---|---|
| `icone` | Icône dessinée qui se trace, avec légende ; `tuile`, `trait`, `plein`. Noms : `rude icones [mots]` | `{"nom":"ampoule","style":"tuile","legende":"Une bonne idée","taille":340}` |
| `nom` | Bandeau nom et fonction ; `bandeau`, `carte`, `ligne` | `{"nom":"Camille Durand","fonction":"Cheffe","style":"carte"}` |
| `titre` | Carton plein cadre ; `plein`, `bandes`, `minimal`, `contour` (transparent) | `{"titre":"Monter en dix minutes","surtitre":"Tutoriel","sousTitre":"Sans logiciel","style":"bandes"}` |
| `chapitre` | Numéro et intitulé, en haut à gauche | `{"numero":2,"total":5,"titre":"Couper les silences"}` |
| `progression` | Barre sur la durée du calque (le mettre sur toute la vidéo) ; `barre`, `segments` | `{"style":"segments","segments":5,"position":"bas"}` ou `{"marques":[12,30]}` |
| `rebours` | 3, 2, 1, mot ; une seconde par chiffre | `{"de":3,"fin":"Go !"}` |
| `compteur` | Nombre qui grimpe et libellé | `{"de":0,"a":12500,"apres":" €","libelle":"économisés","carte":true}` |
| `abonnement` | Bouton cliqué puis cloche ; `clic` en secondes (0 = à 40 %) | `{"texte":"S’abonner","apres":"Abonné","clic":1.5}` |
| `reseaux` | Pseudo et pictogramme générique ; `video`, `photo`, `message`, `son`, `web` | `{"pseudo":"@rude","texte":"Suis-moi","reseau":"photo"}` |
| `spectre` | Visualiseur ; `barres`, `cercle`, `onde`. **Demande `"son"` sur le calque et `rude rythme`** | `{"style":"barres","nombre":40,"hauteur":0.16}` |
| `citation` | Citation sur carte | `{"texte":"Choisir ce qui reste.","auteur":"Valentin","role":"monteur"}` |
| `generique` | Défile en entier pendant la durée du calque : prévoir 1 s par ligne au moins | `{"titre":"Merci","lignes":["Musique",["Montage","Claude"]]}` |
| `fin` | Écran de fin avec emplacements pour les vignettes de la plateforme | `{"titre":"Merci !","videos":["Vidéo suivante"],"abonner":"S’abonner"}` |
| `localisation` | Repère et lieu, en haut à gauche | `{"lieu":"Saint-Malo","detail":"Bretagne"}` |
| `alerte` | Bandeau en haut ; `attention`, `info`, `ok`, `erreur` | `{"genre":"ok","titre":"Exporté","texte":"Prêt à publier."}` |
| `fleche` | Flèche et cercle sur le point `x`, `y` ; `depuis` : `haut-gauche`, `bas`, `droite`… ; `cercle: 0` l'enlève | `{"x":0.62,"y":0.4,"depuis":"bas-gauche","texte":"Ici"}` |
| `avant-apres` | Deux images et un volet (4 s au moins) | `{"avant":"medias/a.png","apres":"medias/b.png","hauteur":0.5}` |
| `cinetique` | Texte cinétique : les mots dits deviennent l’image (section ci-dessous) | `{"style":"bloc","accents":["miniature"]}` |
| `fond` | Fond animé, à poser en premier ; `degrade`, `bokeh`, `grille`, `vagues`, `papier` (clair) | `{"style":"bokeh","couleurs":["#101f44","#3a1656"],"vitesse":1,"graine":2}` |

Pas de `loupe` : un calque `code` ne voit pas les calques du dessous (grossir : `cles.echelle` ou `cadre` de la vidéo).

Coût du dessin en 1080p (mesuré, hors encodage) : 1 à 2 ms pour les bandeaux, 3 à 7 ms pour les cartons et la citation, 7 à 20 ms pour les fonds (`degrade` le plus lourd).

## Texte cinétique (`cinetique`)

Les mots de la voix, composés en pages de typographie : chaque mot arrive quand il est dit, la page suivante chasse la précédente (glissé, rotation, plongée dans une lettre, fondu). Plein cadre, avec son fond.

```json
{ "id": "texte", "type": "code", "module": "rude:habillage/cinetique", "debut": 0, "duree": 28, "parametres": { "style": "bloc" } }
```

| Paramètre | Rôle |
|---|---|
| `voix` | D'où viennent les mots et leurs temps : `id` d'une piste de `sons`, son (`medias/voix.wav`, avec sa fiche ou son analyse) ou `soustitres/fr.json`. Vide : les pistes de rôle `voix`, sinon les sous-titres du projet |
| `texte` | Sans voix : un texte écrit, dit à un rythme de lecture |
| `style` | `bloc` (capitales condensées justifiées, orange et noir), `elegant` (empattements et petites capitales, crème et vert), `brut` (aplats inclinés, jaune et noir) |
| `couleur`, `accent`, `fond` | Vides : les couleurs du style. `fond: "transparent"` : texte ombré posé sur la vidéo |
| `accents` | Mots ou expressions à mettre en avant (en couleur, et en grand s'ils portent la page) ; sinon le plus long mot plein de chaque page |
| `police`, `echelle` | Police des gros mots ; `echelle` de 0,3 à 1 (le bloc remplit déjà la zone) |

- `duree` couvre toute la voix : le calque s'efface dans ses 0,35 dernières secondes.
- Pages de 1 à 6 mots, coupées sur la ponctuation et les pauses. Une transcription mal ponctuée donne des pages bancales : corrige les sous-titres et désigne-les par `voix`.
- Ne pas garder les sous-titres en plus (`sousTitres`) : `verifier` le signale.
- Rush filmé : la voix est dans la vidéo, donc `rude soustitrer`, puis `"voix": "soustitres/fr.json"`, et retirer `sousTitres` du projet.
- Exemple sans voix : `exemples/cinetique-projet.json`.

## Arrivée, place et chevauchements

- `depart` (tous les éléments) : `"anime"` (défaut) ou `"pose"`, déjà en place à la première image, sortie inchangée. À utiliser pour un `titre` d'accroche, sinon l'image 0 (et la miniature) est vide. Sans effet sur `generique` et `fond`.
- `rude habillage --liste` donne pour chaque élément sa boîte par défaut (fractions du cadre) en vertical et en horizontal ; `null` pour ceux qui couvrent tout (`fond`, `fin`, `generique`, `titre` hors `contour`) ou désignent un point (`fleche`). En code : `boiteHabillage(module, parametres, { largeur, hauteur })`.
- `rude verifier` signale deux habillages, un habillage et un texte, ou un habillage et les sous-titres au même endroit au même moment.
- `progression` passe par-dessus les cartons plein cadre et ce contrôle ne le signale pas : arrête-la avant l'écran de fin (`duree` = début de `fin` ou du `titre` final).

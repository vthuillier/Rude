# Habillage prêt à poser (`rude:habillage/<nom>`)

Un calque `code` sans module à écrire : tout passe par `parametres`. `./bin/rude habillage --liste` donne chaque élément, ses paramètres et leurs valeurs par défaut.

```json
{ "id": "nom", "type": "code", "module": "rude:habillage/nom", "debut": 2, "duree": 4, "parametres": { "nom": "Valentin", "fonction": "Créateur de Rude" } }
```

- L'entrée et la sortie suivent `debut` et `duree` du calque : ne pas ajouter d'`entree` ni de `sortie`.
- En vertical, les bandeaux (`nom`, `chapitre`, `reseaux`, `localisation`, `alerte`, `abonnement`) sont grossis de 20 %.
- `titre` (`plein`) et `fin` : dégradé animé de `fond` à `fond2`.
- Communs : `echelle`, `police`, `accent`, `couleur`, `fond` ; `x`, `y` (centre, fraction du cadre) pour les éléments placés, `null` = place par défaut dans la zone sûre (en vertical : hors des 12 % du haut et 20 % du bas).
- Deux éléments au même endroit au même moment se recouvrent : `nom`, `reseaux` (bas gauche) et `abonnement` (bas centre) se suivent, ou se déplacent par `x`, `y`.
- Un paramètre, un style ou un nom inconnu arrête `verifier` et le rendu en donnant les valeurs possibles.
- Exemple complet : `exemples/habillage-projet.json` (à copier en `projets/habillage/projet.json`).

`parametres` d'exemple, un par élément (`module` = `rude:habillage/` + nom) :

| Nom | Ce que c'est | `parametres` |
|---|---|---|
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
| `fond` | Fond animé, à poser en premier ; `degrade`, `bokeh`, `grille`, `vagues`, `papier` (clair) | `{"style":"bokeh","couleurs":["#101f44","#3a1656"],"vitesse":1,"graine":2}` |

Pas de `loupe` : un calque `code` ne voit pas les calques du dessous (grossir : `cles.echelle` ou `cadre` de la vidéo).

Coût du dessin en 1080p (mesuré, hors encodage) : 1 à 2 ms pour les bandeaux, 3 à 7 ms pour les cartons et la citation, 7 à 20 ms pour les fonds (`degrade` le plus lourd).

## Arrivée, place et chevauchements

- `depart` (tous les éléments) : `"anime"` (défaut) ou `"pose"`, déjà en place à la première image, sortie inchangée. À utiliser pour un `titre` d'accroche, sinon l'image 0 (et la miniature) est vide. Sans effet sur `generique` et `fond`.
- `rude habillage --liste` donne pour chaque élément sa boîte par défaut (fractions du cadre) en vertical et en horizontal ; `null` pour ceux qui couvrent tout (`fond`, `fin`, `generique`, `titre` hors `contour`) ou désignent un point (`fleche`). En code : `boiteHabillage(module, parametres, { largeur, hauteur })`.
- `rude verifier` signale deux habillages, un habillage et un texte, ou un habillage et les sous-titres au même endroit au même moment.
- `progression` passe par-dessus les cartons plein cadre et ce contrôle ne le signale pas : arrête-la avant l'écran de fin (`duree` = début de `fin` ou du `titre` final).

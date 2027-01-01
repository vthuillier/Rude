# Gabarits (`rude gabarit`)

Partir d'une vidéo déjà composée au lieu d'une page blanche. Le gabarit écrit un `projet.json` complet, en calques ordinaires (textes, images, formes, habillages) qu'on retouche ensuite à la main.

```sh
./bin/rude gabarit --liste                       # les types, avec un exemple de contenu chacun
./bin/rude gabarit top --type classement --contenu exemples/gabarit-classement.json --format short
./bin/rude apercu top --auto 8                   # regarder, puis retoucher ou relancer avec --remplacer
```

- Le projet est créé s'il n'existe pas (`short` par défaut). `--format short|youtube|carre|portrait` choisit le cadre ; la mise en page est refaite pour lui. **Pour un autre format, relancer le gabarit plutôt que `decliner`.**
- Un montage déjà rempli n'est jamais remplacé sans `--remplacer` (l'ancien reste dans `rude historique`). `--remplacer` refait tout : les retouches faites à la main sont perdues.
- La réponse contient les `conseils` de `rude verifier`.

## Contenu commun

| Clé | Rôle |
|---|---|
| `titre` | Titre de la vidéo (obligatoire sauf `citation` et `diaporama`) |
| `theme` | Ambiance (voir « Thèmes ») ; `nuit` par défaut |
| `accent`, `couleurs` | Couleur d'une marque et `[fond, fond2]`, en `#rrggbb`. L'accent et l'encre sont éclaircis ou assombris s'ils ne se lisent plus |
| `police` | Une famille de `polices/polices.json`, pour tous les textes (sinon celle du thème pour les titres) |
| `voix` | Son parlé. Les plans se calent sur les mots de `medias/<voix>.wav.json` ; sans fiche, la voix est transcrite |
| `musique` | Fond sonore, baissé s'il y a une voix |
| `sousTitres` | `true` ou `false`. Par défaut : seulement pour `audiogramme` et `diaporama` (les autres affichent déjà leur texte) |

Les médias sont des chemins du projet (`medias/x.png`) ou relatifs au fichier de contenu : ils sont alors copiés dans `medias/`.

## Types

| Type | Clés | Ce qu'on obtient |
|---|---|---|
| `classement` | `surtitre`, `elements` (3 à 5, **le n° 1 en premier** : `titre`, `detail`, `image` ou `icone`, `mot`), `conclusion` | Carton d'ouverture, puis du dernier au premier : numéro, image en carte, titre, détail ; barre de progression |
| `citation` | `texte`, `auteur`, `role`, `portrait`, `accents` (mots en couleur), `titre` (surtitre) | La phrase s'écrit mot à mot (au rythme de la voix), puis l'auteur |
| `avant-apres` | `avant`, `apres`, `libelleAvant`, `libelleApres`, `conclusion`, `mot` | Un volet découvre la seconde image ; `mot` : le mot de la voix qui le déclenche |
| `audiogramme` | `voix` (obligatoire), `surtitre`, `auteur`, `pochette` | Pochette, onde qui suit la voix, sous-titres karaoké, progression |
| `diaporama` | `photos` (2 à 30 : chemin, ou `{image, legende, mot}`), `surtitre`, `fin`, `musique` | Coupes sur les temps de la musique, six mouvements de caméra, fondus et filés |
| `annonce` | `surtitre`, `sousTitre`, `points` (**trois** : texte, ou `{titre, detail, icone, mot}`), `fin` (`titre`, `surtitre`, `detail`, `mot`) | Carton d'ouverture, trois cartes qui s'ajoutent, écran de fin |

## Thèmes

| `theme` | Fond, cartes, titres, passages |
|---|---|
| `nuit` | Bleu nuit et violet, accent orange, Poppins, fondus et filés |
| `papier` | Papier ligné clair, cartes blanches presque droites, serif |
| `contraste` | Noir, blanc et jaune vif, angles droits, Archivo Black, balayages |
| `pastel` | Dégradé rose et bleu clair, cartes blanches très rondes, zoom et iris |
| `neon` | Grille rétro, magenta, Bebas Neue, parasites |
| `nature` | Vert forêt, crème et or, serif, bokeh |

`icone` (noms : `rude icones`) remplace le numéro d'un point d'`annonce`, ou l'image d'un élément de `classement` (le rang reste).

En vertical, rien n'est posé dans les 12 % du haut ni les 20 % du bas, et aucun texte ne descend sous 2,3 % de la hauteur.

`diaporama` : le titre va dans la zone la plus calme de la première photo (Apple Vision ; en bas à défaut), les légendes au bas de la zone utile.

## Calage sur la voix

Pour chaque partie (élément, point, photo), dans l'ordre :

1. `mot` s'il est donné : l'instant où la voix le dit (mot ou suite de mots ; introuvable = erreur) ;
2. sinon, si la voix compte une phrase par partie (avec ou sans introduction et conclusion), le début de sa phrase ;
3. sinon le titre de la partie, retrouvé dans la voix ; à défaut, réparti entre ses voisines.

Écrire la voix avec **une phrase par partie** donne le meilleur résultat. La première partie qui commence tard laisse le temps au carton d'ouverture.

## Pièges

- `audiogramme` et `diaporama` lancent `rude rythme` (environnement `python/rythme`). Sans lui : pas d'onde, coupes régulières, et un `avertissements` dans la réponse.
- Un texte qui ne tient pas, même réduit, arrête la commande : raccourcir, ou passer une partie dans `detail`.
- `diaporama` : une photo couchée dans un cadre debout (ou l'inverse), ou trop petite, reste entière sur un fond flou (`fondFlou`). Pour recadrer quand même, retirer `fondFlou` et `cadrage` du calque.
- `avant-apres` : les deux images doivent avoir le même cadrage.
- Pas de bruitages : ajouter avec `rude ponctuer <projet>`.
- Une légende de `diaporama` peut passer sur un sujet qui remplit le bas de la photo : remonter son `y`.
- Les couleurs d'un thème sont écrites calque par calque : changer de thème, c'est relancer avec `--remplacer`.
- Retoucher les textes à la main : `largeurMax` et `taille` ont été ajustés au texte d'origine ; un texte bien plus long demande de les revoir (`rude verifier`).

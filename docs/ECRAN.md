# Démonstration à partir d'une capture d'écran

```sh
./bin/rude obs arreter demo --fichier ecran          # ou : rude importer demo capture.mov
./bin/rude monter-ecran demo --source medias/ecran.mov
```

La commande écrit des calques ordinaires dans `projet.json` (identifiants `ec_<média>_…`), à retoucher comme les autres : un fond (`forme`), l'ombre de la carte (`image`), la capture découpée en passages (`video`), au besoin des ondes de clic (`forme`) et le visage. La relancer les remplace ; `rude revenir` rend la version d'avant. Le format est celui du projet : pour un autre format, un autre projet (les calques d'un projet 16:9 ne se déclinent pas bien en 9:16, la caméra est calculée pour un cadre).

| Option | Effet |
|---|---|
| `--visage medias/moi.mov` | Caméra en médaillon rond. Les deux prises doivent commencer au même instant (sinon `rude extraire` pour les caler). Son de la caméra si la capture est muette |
| `--temps-morts couper` (défaut) | Retire ce où rien ne bouge et où l'on n'entend rien. `accelerer` : huit fois plus vite, muet. `garder` |
| `--zoom 2` | Grossissement le plus fort (défaut : 2 en 16:9, 2,4 en 1:1, 2,8 en 9:16). `1` : aucun zoom |
| `--ondes` | Onde à chaque clic repéré, seulement si le curseur est suivi |
| `--fond "#1e2a4a,#4a2d6b"` | Une couleur, ou un dégradé |

## Regarder avant de rendre

Read sur `analyses/<média>.ecran.jpg` : en vert l'action repérée, en gris ce qui clignote (ignoré), en rouge la vidéo qui joue (ignorée), en jaune le curseur. Puis `rude apercu` autour des instants rendus dans `zooms`.

## Retoucher la caméra

Les calques `ombre` et vidéo portent les mêmes clés `x`, `y`, `echelle` : le centre et la taille de la carte. Une clé modifiée sur l'un doit l'être sur les autres. Pour refaire tous les zooms, mieux vaut relancer avec `--zoom`.

## Comment l'action est repérée

Sans données de souris, dans l'image seule (10 images par seconde, 960 points de large) :

- ce qui change devient une action : frappe, fenêtre qui s'ouvre ; une grande surface ou un défilement laissent la vue large ;
- un curseur de texte ou une horloge (petites touches régulières au même endroit) et une vidéo qui joue sont écartés ;
- le curseur de la souris n'est retenu que s'il a vraiment traversé l'écran ; sinon rien n'en est déduit ;
- un clic : le curseur posé, puis un changement sous lui. Sans son ni données de souris, un clic sans effet visible n'existe pas ;
- la caméra ne bouge que si l'action sort du champ, au plus une fois toutes les 2,5 s, et cadre ensemble deux endroits visités tour à tour.

## Limites

- Essayé sur des captures dessinées (`test/donnees/captures-ecran.ts`), pas encore sur une vraie capture de macOS : regarder la planche est indispensable.
- Un curseur qui change de forme (texte, main) n'est suivi que sous sa forme la plus fréquente.
- Une longue saisie sur toute la largeur d'un écran en 9:16 fait avancer le cadre par paliers.
- Sans musique ni voix, `rude rendre` signale les silences : ajouter une piste `musique`.
- Un zoom grossit la capture : filmer en Retina ou agrandir le texte à l'écran donne un résultat plus net.

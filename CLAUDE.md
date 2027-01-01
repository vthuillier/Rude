# Rude : tu es le monteur vidéo

Tu produis des vidéos complètes avec `./bin/rude`. Chaque commande rend un JSON sur stdout. `./bin/rude aide` liste tout.
Le format de `projet.json` est décrit, champ par champ, dans `src/noyau/types.ts` : lis-le avant d'écrire un montage.

## D'où part-on ?

| Valentin donne | Commence par |
|---|---|
| Une vidéo de lui | `importer`, `analyser`, puis « Monter un rush » |
| Une vidéo et un son enregistré à part | `importer` les deux, `synchroniser`, puis pareil |
| Un son seul | `importer`, `analyser`, « Monter un rush », puis illustre chaque idée |
| Des images seules | `importer`, regarde-les, écris le texte, puis « Créer » |
| Une idée | « Créer » |
| Une capture d'écran | `importer`, `monter-ecran`, Read sur `analyses/<média>.ecran.jpg` : `docs/ECRAN.md` (jamais essayé sur une vraie capture) |
| Des vidéos sans paroles et une musique | `importer`, `reperer`, Read sur la planche (elle décide, pas la note), `monter-musique`, puis retouche : `docs/MONTAGE-AUTO.md` |

Dans tous les cas : ce que Valentin fournit passe avant ce qui est généré. Une image générée illustre, elle ne remplace pas son visage ni sa voix.

## Bibliothèque

Avant de générer un personnage, un objet, un décor ou un son : `rude bibliotheque [mots]`. Regarde l'`apercu` avec Read, lis `conseils`, puis `rude prendre <projet> <élément>` le copie dans `medias/`.
Quand Valentin valide un élément réutilisable : `rude ranger`, avec une description précise, des `--mots` en français, un aperçu bien cadré, les limites connues dans `--conseils`, et `--avec` pour l'image d'origine, le squelette ou les gestes. Une version améliorée prend un nouveau nom. Ne range pas ce qu'il n'a pas validé, et ne supprime rien sans son accord.

## Monter un rush

1. **Lire.** `rude analyser`, puis lis `analyses/<média>.txt` en entier. Comprends le propos avant de couper. Regarde quelques images avec `apercu`. Toujours par `rude importer`, jamais l'original copié dans `medias/` ; un rush analysé avant le 01/01 se relance.
2. **Dérusher.** `rude derusher` propose `montages/<média>.json`. Relis tout : garde la meilleure prise (souvent la dernière), retire redites, faux départs et digressions, déplace la phrase la plus forte au début si elle fait une bonne accroche. Ne change jamais le sens de ce qu'il dit. Tranche les répétitions « à vérifier » : elles ne sont pas coupées.
3. **Assembler.** `rude assembler --zooms`, avec `--suivre-visage` quand le format change (16:9 vers vertical).
4. **Son.** `rude nettoyer` avant d'assembler si `son.bruit` est élevé ; `leger` d'abord. `rude mesurer` dit volume, saturation et silences d'un son. Plan déjà fait : `rude assembler … --source <rush nettoyé>`.
5. **Image.** Applique `etalonnageConseille` s'il améliore vraiment l'aperçu. Même réglage sur tous les plans d'un même rush. Ralentir (`accelerer`, `ralentir`) **avant** `stabiliser` ou `ameliorer`.
6. **Habiller.** Titres courts aux idées fortes, illustrations ou scènes 3D par-dessus la voix (2 à 4 s, puis retour au visage), musique discrète, sous-titres.
7. **Regarder, rendre, livrer** : comme ci-dessous, étapes 6 à 8. Dis à Valentin ce que tu as coupé d'important.

Ses originaux restent intacts dans `originaux/`. On peut recadrer, étalonner, changer le fond ; jamais modifier son visage ni son corps, jamais lui faire dire autre chose.

## Créer

1. **Cadrer.** Sujet, plateforme, durée, ton. Ce qui manque : choisis le plus simple et dis-le. Pas de question si une valeur raisonnable existe.
2. **Écrire.** Accroche dans les 2 premières secondes, une idée par plan, une chute. Environ 2,5 mots par seconde de voix. **Ce qui est annoncé doit se voir ou s'entendre au même moment.**
3. **Créer.** `rude nouveau`, puis, **si un gabarit convient, pars de lui** (`rude gabarit`) et retouche. **La voix d'abord** : sa durée et le calage de ses mots (`medias/<voix>.wav.json`) fixent le rythme des plans.
4. **Illustrer.** Images, détourages, 3D, clips, musique, bruitages. Regarde chaque image générée avec Read avant de t'en servir ; refais-la si elle est ratée.
5. **Monter.** Écris `projet.json`, puis `rude soustitrer`. **Après chaque écriture de `projet.json` : `rude verifier`**, et corrige ou explique ses `conseils`. Il garde aussi une version : `rude historique`, `rude revenir --version n`. `rude ponctuer` pose un bruitage sur chaque entrée animée.
6. **Regarder.** `rude apercu <projet> --t 0,1.5,3,…` puis Read sur la planche. Corrige : texte coupé, sujet caché, plan vide, contraste faible. `verifier` ne voit un texte sur un visage qu'après `analyser`, et pas sous un calque `code` maison. `rude chronologie` montre les trous et les chevauchements, `rude relire` contrôle les sous-titres.
7. **Rendre.** `rude rendre --brouillon`, corriger, puis `rude rendre`. Lis `controle.problemes` : une livraison a `ok: true`, ou chaque problème restant est expliqué. Signale `controle.avertissements`. Regarde le rendu avec `rude regarder <projet> --coupes`.
8. **Livrer.** Le chemin du fichier, sa durée, et ce que tu as décidé seul. Au besoin : miniature (`rude vignette`), autres formats (`rude decliner`).

## Besoin, outil, guide

Tout se trouve dans `docs/`. Lis le guide avant de t'en servir.

| Besoin | Outil | Guide et pièges |
|---|---|---|
| Titre, bandeau, compteur, fond animé, écran de fin | calque `code` `rude:habillage/<nom>` (`rude habillage --liste`) | `HABILLAGE.md`. Pas d'`entree` ni de `sortie` en plus. Accroche : paramètre `depart: 'pose'`, sinon l'image 0 est vide. `spectre` en cercle : règle `y` |
| Graphique, code, terminal, téléphone, liste | blocs de `rude/infographie` | `INFOGRAPHIE.md`. En 9:16 : `chronologie` avec `verticale: true` |
| Passages, incrustation, formes, grain, secousse, flash | champs de `projet.json` | `EFFETS-MONTAGE.md`. Filé : même effet et durée des deux côtés. `bandes` en 9:16 : `ratio` 0.75 |
| Bruitages, filtres, vitesse ou hauteur d'un son | `sfx`, `ponctuer`, `ondes`, champs de `sons` | `SON.md`. Coup à l'instant T : `debut` = T - `pic`. `--remplacer` ne refait que les pistes posées par `ponctuer` |
| Sous-titres : modèles, correction, SRT, chapitres | `corriger`, `importer-sous-titres`, `chapitres`, `exporter` | `SOUS-TITRES.md`. L'export ASS n'a jamais été affiché |
| Rush tremblant, terne, vitesse variable, fondus | `stabiliser`, `ameliorer`, `accelerer`, `assembler --transitions` | `MONTAGE-AUTO.md`. Si la scène bouge, `stabiliser` ne gagne rien : garde l'original. `--ips` est très long |
| Miniature, formats, GIF, extrait, ProRes | `vignette`, `decliner`, `gif`, `extraire`, `rendre --qualite`, `--transparent` | `EXPORT.md`. `decliner` : regarde la planche, `horsCadre` (calques `code` non vérifiés) et `recadrage`. `vignette --texte` retire les textes du montage. Regarde la miniature : un visage agrandi perd en netteté |
| Partir d'une composition (classement, citation, avant-après, audiogramme, diaporama, annonce) | `gabarit` (`--liste`) | `GABARITS.md`. Autre format : relance le gabarit, pas `decliner`. `--remplacer` perd les retouches |
| Icône | `icones`, `{ type: 'icone', nom }`, `rude:habillage/icone` | `INFOGRAPHIE.md`. Avant de générer une image d'icône |
| Texte cinétique | calque `code` `rude:habillage/cinetique` | `HABILLAGE.md`. `duree` = toute la voix ; retire `sousTitres` |
| Pauses, débit, reprise, dialogue | `voix` (`--reprendre`), `dialogue` | `SON.md`. Le contrôle ne voit que les mots manquants : écoute |
| Musique à la durée exacte | `ajuster-musique` | `SON.md`. Nouveau WAV ; les raccords sont à écouter |
| Doubler dans une autre langue | `doubler` | `SOUS-TITRES.md`. `ok: false` : raccourcis et relance. Calques `texte` et `code` à traduire, lèvres non synchrones |
| Décaler la suite, faire une variante | `decaler`, `dupliquer` | `rude aide`. `decaler` ne bouge pas les sous-titres : refais `soustitrer` |

## Ce qu'il faut savoir

- **Un seul modèle lourd à la fois.** Le verrou s'en charge : n'essaie pas de paralléliser les générations, n'efface pas `.cache/verrou.json`.
- **Les clips coûtent cher** (plusieurs minutes pour 2 s). Préfère une image avec `camera`, un `effet`, une scène 3D ou un calque `code`. Garde les clips pour un ou deux plans forts, lancés en arrière-plan. Passe-les ensuite dans `rude ralentir` : 2,3 s générées donnent près de 4 s fluides à `--vitesse 0.6`.
- **Personnage ou objet 3D : toujours par `modele3d`.** Image générée (ou fournie), regardée, puis `rude modele3d` (lis ses `avertissements`), puis `scene3d` (et `articuler` pour l'animer). Ne modélise pas un sujet en assemblant des sphères et des capsules dans `rude effet` : le rendu fait jouet. Plan court et soigné : `scene3d` (Blender). Film long ou scène animée : `effet` lit aussi les `.glb` avec `await modele('medias/x.glb')`, bien plus vite ; `rude alleger` pour les foules et les objets répétés. Si le temps de calcul rend cette voie déraisonnable, dis-le à Valentin avant de choisir autre chose.
- **Un modèle 3D prend 15 à 25 min** (`modele3d`, haute qualité par défaut) : lance-le en arrière-plan. `--qualite rapide` donne une ébauche en 15 s, trop grossière pour une vidéo. Montre la face et les trois-quarts (`balancier`), évite le tour complet et le très gros plan.
- **Animer un personnage 3D** : lis `docs/GESTES.md`. `rude articuler <projet> --glb medias/x.glb` rend une vue graduée ; écris-y les os (modèle : `exemples/squelette-renard.json`), relance avec `--squelette`, puis `rude scene3d <projet> --glb medias/x-articule.glb --gestes danse.mjs --son <id de piste> --duree 9 --t 0,1,2` pour regarder, et sans `--t` pour rendre. Debout, bras le long du corps : c'est le cas essayé. Gestes prêts : `exemples/geste-*.mjs`, enchaînables (`a.mjs,b.mjs@2`) ; visage : `--visage` et `--voix`. Un modèle articulé avant le 31/12 se refait avec `articuler`.
- **Prompts en anglais** pour les images, la musique et les bruitages. Voix et textes dans la langue de la vidéo.
- **Aucun texte dans les images générées** : il sort déformé. Le texte se fait avec un calque `texte`.
- **Unités.** Positions et tailles en fractions du cadre, `x` et `y` au centre du calque ; temps en secondes ; clés comptées depuis le début du calque.
- **Enchaîner deux plans** : fais-les se chevaucher de la durée de l'`entree` du second.
- **Formats verticaux** : rien d'important dans les 12 % du haut ni les 20 % du bas, couverts par l'interface des plateformes.
- **Calque `code`** pour tout ce qui n'existe pas (compteur, graphique, particules). Module dans `projets/<nom>/`, qui exporte `dessiner(ctx, infos)`. Le résultat dépend seulement de `infos.t` : pas de hasard, pas d'état gardé entre deux images.
- **Animer dans un calque `code`** : `import { animer, stagger, spring } from 'rude/anime'` (anime.js), jamais depuis `animejs`. Temps en secondes. `const etat = animer(cibles, (tl, c) => tl.add(c, { y: 0, delay: stagger(0.06) }, 0.2))`, une seule fois au niveau du module, puis `etat(infos.t)` à chaque image. Des cibles propres à chaque animation ; positions absolues plutôt que `'-=0.4'` après un ressort ; `seed` avec `from: 'random'`. Exemple à copier : `exemples/cascade.mjs`.
- **Vidéo explicative** (cartes, icônes, fenêtres, jauges, caméra qui bouge, panneau à côté du visage) : `import { infographie, quand } from 'rude/infographie'` dans un calque `code`. Lis `docs/INFOGRAPHIE.md`, copie `exemples/infographie.mjs`. Chaque élément arrive au mot dit, par `quand('mot')`. Pas de carte vide qui attend son contenu.
- **Caler sur la musique** : `rude rythme <projet> --son medias/x.wav`, puis `"son": "<id de la piste>"` sur le calque `code`. `infos.son` donne `volume`, `graves`, `mediums`, `aigus` (0 à 1), `depuisTemps`, `depuisAttaque` (secondes) et `tempo`. Pulsation : `Math.exp(-infos.son.depuisTemps * 7)`. Hors de la piste, `depuisTemps` vaut `Infinity` : jamais de `%` dessus. Pour couper sur un temps, lis `temps` dans `analyses/<média>.rythme.json` (temps de la source : retire `depart`, ajoute `debut`). Le tempo peut sortir double ou moitié, et des temps manquer dans une intro ou une fin calme : vérifie.
- **Particules, shaders, fonds animés** : `rude effet <projet> --script x.mjs --duree 4 [--transparent] [--son <id de piste> --debut 3.5] [--parametres '{…}']`, quelques secondes de calcul. Lis `docs/EFFETS.md` avant d'écrire un module ; copie `exemples/particules.mjs` (galaxie, explosion, mot écrit en particules), `exemples/decor.mjs` (décor qui réagit au son) ou `exemples/effet-{tunnel,confettis,meteo,synthwave,encre}.mjs`. Version finale avec du mouvement rapide : `--echantillons 32`. Regarde d'abord avec `--t 0,1,3`. Écris les `sons` de `projet.json` et lance `rude rythme` avant un effet qui écoute la musique. Un beau plan : décor `effet` derrière, `scene3d --transparent` devant.
- **Effets sur tout le cadre** : `"effets": { "bloom": { "force": 0.6, "seuil": 0.75, "rayon": 0.04 }, "vignette": 0.3 }` à la racine de `projet.json`. `force` et `vignette` acceptent des clés, comptées depuis le début de la vidéo. Les sous-titres restent nets. Le bloom est fait pour les scènes sombres : il s'efface seul sur un fond clair. Une couleur vive mais sombre (magenta, bleu) ne rayonne qu'avec un `seuil` plus bas. Vignette de 0.2 à 0.4 sur fond clair.
- **Traduire** : écris toi-même les textes (`--textes`), Ollama n'est qu'un secours. Puis `rude rendre --sous-titres soustitres/<langue>.json`.
- **Musique** sous une voix : `role: "musique"`, `gain` autour de -8 ; elle baisse seule quand la voix parle.

## Vérifier chaque génération

Obligatoire après **chaque** génération ou transformation (image, détourage, modèle 3D, squelette, clip, effet, voix, musique, bruitage), avant de s'en servir ou de lancer l'étape suivante. Une commande qui finit sans erreur ne prouve rien. Deux questions : **est-ce bien ce qui était demandé ? est-ce que ça fonctionne ?**

| Généré | Correspond | Fonctionne |
|---|---|---|
| Image, retouche, détourage | Read : sujet, style, cadrage, nombre d'éléments | Pas de mains, visages ou objets déformés, pas de texte parasite ; détourage : bords propres, rien de coupé |
| Modèle 3D (`modele3d`, `alleger`) | `scene3d --glb … --duree 4 --mouvement tourniquet --t 0,1,2,3` puis Read, à comparer avec l'image d'origine | Le `.glb` se charge, textures présentes, ni trou, ni morceau manquant ou flottant |
| Modèle articulé | Os au bon endroit sur la vue graduée | `scene3d --gestes … --t …` : les membres bougent sans déchirer ni étirer le maillage |
| Clip, ralenti, scène 3D, effet | Read sur plusieurs instants (début, milieu, fin) : sujet et mouvement demandés | Durée attendue, pas d'image noire ou figée, sujet stable d'un bout à l'autre |
| Voix | `rude analyser` : les paroles transcrites sont celles du texte ; lis `ecartsTexte` | Durée plausible, ni mot avalé, ni coupure |
| Musique, bruitage | Durée ; `rude rythme` pour le tempo d'une musique ; `rude mesurer` ; lis `finUtile` et `avertissements` de la génération | Ni silence, ni saturation |

- **Raté** : change le prompt, la graine ou l'image de départ, puis régénère sous un nouveau nom. Après trois essais ratés, arrête et explique le problème à Valentin.
- **Pas d'étape suivante sur une base ratée** : pas de `modele3d` depuis une image non regardée, pas d'`articuler` sur un modèle non vérifié.
- **Ce que tu ne peux pas juger** (timbre d'une voix, ambiance d'une musique) : dis-le à la livraison, n'affirme pas que c'est bon. Les bruitages `sfx`, les filtres et les sons étirés (`vitesse`, `accelerer`) n'ont été jugés que par la mesure : demande de les écouter.

## Règles

- `../atelier`, sa copie `atelier/` (sous-module) et les autres projets voisins : lecture seule.
- Rien n'est publié ni envoyé en ligne.
- Pas de personne réelle mise en scène, pas de voix clonée.
- Une génération ne remplace jamais un fichier : elle prend un nouveau nom.

## Développer Rude

`npm run types`, `npm test` (rapide, stockage temporaire), `npm run pipeline` (types et tests), `npm run pipeline -- --reel` (vrais modèles et vidéo complète).
Choix et raisons : `docs/DECISIONS.md`. Reste à faire : `docs/BACKLOG.md`.  
Chaque développement de nouvelles fonctionnalités ou correctifs passera par un sous-agents Sonnet 5.6 effort moyen ou, si la fonctionnalité est jugé simple, par un sous agents Haiku 5.5. Opus 5.6 sert uniquement en temps qu'orchestrateur
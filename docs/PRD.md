# PRD : Rude, le studio vidéo piloté par Claude

Version 1, 30/12/2026. Source : `PROJECT.md`.

## Problème

Claude Code sait écrire, planifier et programmer, mais il ne sait pas produire une vidéo : il lui manque des outils pour créer les images, les voix, la musique, la 3D, puis tout assembler et vérifier le résultat.

## Objectif

Claude est d'abord un **monteur** : il part de ce que Valentin lui donne, et complète ce qui manque.

| Valentin fournit | Claude fait |
|---|---|
| Une vidéo de lui (image et son) | transcrit, retire silences, hésitations et prises ratées, recadre sur le visage, nettoie le son, étalonne, sous-titre, ajoute titres, illustrations et musique |
| Une vidéo et un son enregistré à part | synchronise les deux, puis pareil |
| Un son seul | coupe et nettoie la voix, puis crée toutes les images |
| Des images seules | écrit, crée la voix et la musique, anime les images |
| Une idée | crée tout |

Depuis une demande en français (« fais-moi un short de 30 s sur… »), Claude produit une vidéo prête à publier, entièrement sur ce Mac, et contrôle lui-même le résultat avant de le livrer.

## Utilisateur

Valentin, développeur full-stack et opérateur système. Il parle à Claude Code ; Claude utilise la commande `rude`. Il n'y a pas d'interface graphique : ce serait un second chemin à maintenir pour le même travail.

## Fonctions

| N° | Fonction | V1 |
|---|---|---|
| F1 | Projets vidéo multi-plateformes : 16:9, 9:16, 1:1, 4:5 | oui |
| F2 | Images générées, retouchées, détourées | oui |
| F3 | Clips vidéo générés (texte vers vidéo, image vers vidéo) | oui |
| F4 | Image vers modèle 3D, puis scène 3D animée | oui |
| F5 | Voix off multilingue, calage au mot près | oui |
| F6 | Musique et sons d'ambiance | oui |
| F7 | Sous-titres animés, incrustés et exportés en SRT et VTT | oui |
| F8 | Traduction des sous-titres | oui |
| F9 | Montage : calques, animations, transitions, mixage automatique | oui |
| F10 | Capture d'écran avec OBS | oui, après une autorisation macOS manuelle |
| F11 | Contrôle qualité automatique du fichier rendu | oui |
| F14 | Import de rushes : téléphone, HDR, vidéo tournée, cadence variable | oui |
| F15 | Analyse : paroles, silences, hésitations, plans, visages, son, couleurs | oui |
| F16 | Dérushage par le texte et assemblage, zooms, suivi du visage | oui |
| F17 | Nettoyage de la voix, synchronisation d'un son séparé | oui |
| F18 | Étalonnage, détourage vidéo d'une personne | oui |
| F19 | Animations calées sur le rythme et l'énergie d'un son | oui |
| F20 | Effets sur tout le cadre : bloom, vignette | oui |
| F21 | Particules, shaders et fonds animés sur le GPU | oui |
| F22 | Personnage 3D articulé, animé par des gestes, sur la musique | oui |
| F23 | Bibliothèque d'éléments validés, réutilisables d'un projet à l'autre | oui |
| F24 | Modèles 3D dans les scènes three.js, et copies légères pour les foules | oui |
| F12 | Doublage dans une autre langue avec recalage du montage | plus tard |
| F13 | Publication sur les plateformes | plus tard, jamais sans accord explicite |

## Contraintes

- Mac mini M6, 16 Go : **un seul modèle lourd à la fois**, chacun dans un processus qui se termine et rend sa mémoire.
- Tout ce qui est lourd est rangé dans ce dossier, sur le SSD externe.
- Rien n'est envoyé en ligne. Internet ne sert qu'à installer.
- `../atelier` est lu, jamais modifié.
- Les modèles doivent être accessibles sans compte et utilisables en France.

## Critères d'acceptation

1. `rude docteur` dit ce qui marche et ce qui manque.
2. Une commande par brique produit un vrai fichier exploitable.
3. Une vidéo de démonstration utilise toutes les briques, sauf OBS si l'autorisation manque.
4. Le rendu final passe le contrôle : durée, taille, images par seconde, volume, absence de noir ou de silence imprévu.
5. Un rush face caméra devient un montage propre : aucun mot coupé, son et image synchrones.
6. Les tests utilisent un stockage temporaire, jamais les vrais projets.

## Questions tranchées sans intervention

`PROJECT.md` demande de ne pas poser de question. Les choix et leurs raisons sont dans `DECISIONS.md`.

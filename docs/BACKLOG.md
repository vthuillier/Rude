# Backlog

État : [ ] à faire, [x] fait.

## Lot 0 : fondations
- [x] PRD, décisions, architecture
- [x] Dépôt git local, environnements isolés sur le SSD
- [x] Noyau : types, configuration, projets, validation, processus, verrou

## Lot 1 : briques
- [x] R1 Moteur de rendu : calques, animations, texte, sous-titres
- [x] R2 Mixage : voix prioritaire sur la musique, volume normalisé
- [x] G1 Images, retouches, clips via Atelier
- [x] G2 Voix et calage au mot
- [x] G3 Musique et bruitages
- [x] G4 Image vers 3D, scène Blender
- [x] L1 Transcription, sous-titres SRT et VTT
- [x] L2 Traduction
- [x] C1 Capture d’écran avec OBS : serveur WebSocket activé, vraie capture faite (image et son de l’ordinateur)
- [x] Q1 `rude docteur`, `rude controler`

## Lot 2 : assemblage
- [x] Commande `rude` complète
- [x] `CLAUDE.md` : guide du monteur
- [x] Pipeline `rude pipeline` : tests, briques réelles, vidéo complète
- [x] Vidéo de démonstration de bout en bout

## Lot 3 : retours de Valentin du 30/12/2026
- [x] V1 Voix française native, sans accent anglais
- [x] V2 Modèle 3D nettement plus fin
- [x] V3 Démo : une seconde voix doit s'entendre quand on l'annonce
- [x] M1 Importer vidéo, son et images de Valentin
- [x] M2 Analyser : paroles, silences, hésitations, plans, visages, son, couleurs
- [x] M3 Dérusher et assembler
- [x] M4 Nettoyer la voix, synchroniser un son séparé
- [x] M5 Cadre mobile, étalonnage, détourage vidéo
- [x] M6 Essai de chaque point de départ : vidéo, son seul, image seule, idée
- [x] M7 Première vraie vidéo de téléphone montée de bout en bout (horizontale, sans HDR)

## Lot 4 : animation (30/12/2026)
- [x] A1 `rude rythme` et `infos.son` dans les calques `code`
- [x] A2 Bloom et vignette sur tout le cadre
- [x] A3 anime.js dans les calques `code` (`rude/anime`)
- [x] A4 Prototype three.js comparé à Blender (`prototypes/three/`)
- [x] A5 Démo qui réunit les quatre (`projets/demo-rythme`)
- [x] A6 `rude effet` : three.js pour particules, shaders et fonds, avec transparence et écoute du son
- [x] A7 Démo `projets/demo-effets` : galaxie, mot en particules, renard Blender sur décor réactif
- [x] A8 `rude articuler` et `scene3d --gestes` : personnage 3D animé sur la musique (`projets/demo-renard`)

## Lot 5 : réutiliser et vérifier (31/12/2026)
- [x] R1 Bibliothèque : `rude ranger`, `bibliotheque`, `prendre`
- [x] R2 Modèles `.glb` dans `rude effet` (`modele`), et `rude alleger` pour les afficher en nombre
- [x] R3 `rude articuler` : contours suivis de face en face, miettes retirées, trous rebouchés
- [x] R4 Règle : vérifier chaque génération avant de s'en servir (`CLAUDE.md`)

## Lot 6 : vidéos explicatives (31/12/2026)
But : le style de la chaîne « Développeur Libre » : visage, cartes, icônes au rendu 3D, fenêtres, caméra qui bouge. Développé par des sous-agents Sonnet 5.6, relu et vérifié par Claude.
- [x] E1 Kit `rude/infographie` pour les calques `code` : carte, tuile et icône, texte, fenêtre, jauge, compteur, trait
- [x] E2 Caméra à clés avec profondeur : avancer, glisser, plonger dans un élément ; fond quadrillé en parallaxe
- [x] E3 Entrées et sorties : flou, montée, ressort, jaillissement, cascade ; mise en avant d'une carte, voisines estompées
- [x] E4 Caler un élément sur un mot dit, d'après la voix ou les sous-titres
- [x] E5 Visage décalé avec panneau à côté, bandeau en bas de l'écran
- [ ] E6 Série d'icônes d'un même style, détourées et vérifiées, à ranger dans la bibliothèque après accord de Valentin
- [x] E7 Essai de 19 s avec voix, validé par Valentin, et `docs/INFOGRAPHIE.md`
- [ ] E8 Essai sur un vrai rush de Valentin
- [ ] E9 Essai : cartes vides avant leur mot (8,3 s et 15,1 s), ampoule terne, sujets un peu petits ; fond du panneau trop noir
- [x] E10 Transcription : une phrase qui contient « sous-titrer » ou « abonnez-vous » n'est plus effacée

## Lot 7 : 3D avec personnages (31/12/2026)
Constats sur `lemon-tree` : textures peintes par IA ratées par endroits, une seule brillance par objet, flou à 12 sous-images, pas de lumière indirecte.
- [ ] P1 Choisir le moteur des scènes à personnages : même plan de 5 s (marche, geste, caméra) dans Blender et dans Unreal, comparés sur l'image, les mouvements, le temps de calcul et le pilotage sans interface. Unreal : installation et compte Epic par Valentin
- [x] P0 Unreal 5.9, Xcode 27.3 et cache sur le disque externe ; script Python lancé sans interface
- [ ] P2 Mouvements capturés (marche, course, danse) reportés sur nos squelettes, pieds qui ne glissent pas
- [ ] P3 Matières par zone : brillance et relief distincts pour le tissu, le métal, le caoutchouc
- [ ] P4 Refuser un modèle dont trop de surface n'a jamais été vue (voiture de `lemon-tree` : 59 %)
- [ ] P5 `rude effet` : relief des modèles allégés conservé, 32 à 48 sous-images, ombres de contact
- [ ] P6 Refaire trois plans de `lemon-tree` (voiture, chambre, foule) et comparer

## À vérifier
- [ ] Règle de vérification : l'éprouver sur une vraie génération de chaque type
- [ ] `rude articuler` sur un autre personnage que le renard (autres proportions, bras écartés)
- [ ] Calage sur la musique : regarder et écouter `demo-rythme` et `demo-effets` ; essayer un morceau au tempo irrégulier
- [ ] `rude rythme` sur un son très long : mémoire proportionnelle à la durée (1,4 à 1,8 Go pour 10 min)
- [ ] Voix françaises : écoute par Valentin (la mesure ne détecte pas un accent léger)
- [ ] Voix imitées de corpus publics : décider si la règle « pas de voix clonée » de `CLAUDE.md` les autorise, avec crédit CC BY
- [ ] Vraie vidéo HDR et vraie vidéo filmée à la verticale (essais fabriqués seulement)
- [ ] Détourage vidéo d'une vraie personne qui bouge
- [ ] Relancer le test des clips (`npm run pipeline -- --clip`) depuis les changements du lot 3
- [ ] `scripts/installer.sh` : jamais exécuté en entier

## Plus tard
- [ ] Personnages : clignement des yeux et bouche calée sur la voix
- [ ] Suivi du cadre sur deux visages (`cadreVisage` ne suit que le principal ; décalage réglé à la main dans `rush-tel`)
- [ ] 3D : gros plans plus nets, calcul plus court que 15 à 25 min
- [ ] Verrou : servir les demandes dans leur ordre d'arrivée
- [ ] Doublage avec recalage du montage
- [ ] Publication, avec accord explicite

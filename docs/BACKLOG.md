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

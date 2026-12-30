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
- [ ] C1 OBS : profil et pilotage prêts ; reste à activer le serveur WebSocket et à essayer une vraie capture d'écran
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

## À vérifier
- [ ] Voix françaises : écoute par Valentin (la mesure ne détecte pas un accent léger)
- [ ] Voix imitées de corpus publics : décider si la règle « pas de voix clonée » de `CLAUDE.md` les autorise, avec crédit CC BY
- [ ] Vraie vidéo HDR et vraie vidéo filmée à la verticale (essais fabriqués seulement)
- [ ] Détourage vidéo d'une vraie personne qui bouge
- [ ] Relancer le test des clips (`npm run pipeline -- --clip`) depuis les changements du lot 3
- [ ] `scripts/installer.sh` : jamais exécuté en entier

## Plus tard
- [ ] Suivi du cadre sur deux visages (`cadreVisage` ne suit que le principal ; décalage réglé à la main dans `rush-tel`)
- [ ] 3D : gros plans plus nets, calcul plus court que 15 à 25 min
- [ ] Verrou : servir les demandes dans leur ordre d'arrivée
- [ ] Doublage avec recalage du montage
- [ ] Publication, avec accord explicite

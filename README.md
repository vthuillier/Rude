# Rude

Studio vidéo local piloté par Claude Code. Tu décris la vidéo, Claude la fabrique sur ce Mac : images, 3D, voix, musique, sous-titres, montage, contrôle.

## S'en servir

```sh
cd /Volumes/SSD/Documents/Projets/Rude
claude
```

Puis demande, par exemple :

> Fais un short de 25 s sur les bases de Docker, ton décontracté, avec une baleine en 3D.

Claude suit `CLAUDE.md`. Les vidéos sont dans `projets/<nom>/rendus/`.

## Vérifier

```sh
./bin/rude docteur              # état de la machine
./bin/rude aide                 # toutes les commandes
npm run pipeline                # types et tests rapides
npm run pipeline -- --reel      # avec les vrais modèles
npm run pipeline -- --clip      # clips générés, plusieurs minutes
```

## Capture d'écran avec OBS

Une seule fois :

1. OBS fermé : `./bin/rude obs configurer --activer-serveur`. Active le serveur WebSocket d'OBS, protégé par ton mot de passe OBS ; il écoute aussi sur le réseau local.
2. À la première capture, autoriser OBS dans Réglages Système, Confidentialité et sécurité, Enregistrement de l'écran.

## Réinstaller

`scripts/installer.sh` retélécharge tout ce qui n'est pas dans git, environ 13 Go, dans ce dossier.

## Documents

`docs/PRD.md`, `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`, `docs/BACKLOG.md`. Format du montage : `src/noyau/types.ts`.

# Architecture

```
Valentin ─▶ Claude Code ─▶ rude (Node 26) ─┬─ generation/ ─▶ Atelier (import) ─▶ Draw Things
                                          │              ─▶ python/audio (mlx-audio)
                                          │              ─▶ python/trois_d (TripoSR) ─▶ Blender
                                          ├─ langue/     ─▶ whisper.cpp, Ollama
                                          ├─ capture/    ─▶ OBS (WebSocket)
                                          ├─ rendu/      ─▶ Skia ─▶ ffmpeg ─▶ MP4
                                          └─ controle/   ─▶ ffprobe, ffmpeg
```

## Dossiers

```
bin/rude            lanceur
config/rude.json    chemins, modèles, formats
src/cli.ts          commandes ; résultat en JSON sur stdout, progression sur stderr
src/noyau/          types, configuration, projets, validation, processus, verrou
src/rendu/          moteur d'images, texte, animations, mixage, encodage
src/generation/     images, clips, 3D, voix, musique, bruitages
src/langue/         transcription, sous-titres, traduction
src/capture/        OBS
src/controle/       état de la machine, contrôle du fichier rendu
python/audio/       environnement isolé : voix, musique, bruitages, calage
python/trois_d/     environnement isolé : image vers 3D
blender/            scène 3D animée
natif/              détourage Swift
polices/            polices libres
test/               tests, stockage temporaire
projets/<nom>/      projet.json, medias/, soustitres/, rendus/
modeles/, outils/, .cache/   lourds, hors de git
```

## Principes

1. **`projet.json` est la seule vérité du montage.** Le rendu n'en est qu'une lecture : même fichier, même vidéo.
2. **Positions et tailles en fractions du cadre** : le même montage se décline d'un format à l'autre.
3. **Un modèle lourd à la fois** : toute génération passe par `avecVerrou`, et le modèle Ollama est déchargé avant.
4. **Mémoire constante au rendu** : les images passent une par une de Skia à ffmpeg.
5. **Chaque média généré a sa fiche** `<fichier>.json` : prompt, graine, modèle, durée.
6. **Tests isolés** : `RUDE_PROJETS` déplace tout le stockage vers un dossier temporaire.

## Dépendances entre modules

`cli` dépend de tout ; `rendu`, `generation`, `langue`, `capture` et `controle` ne dépendent que de `noyau`.

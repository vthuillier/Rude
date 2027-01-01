# Architecture

```
Valentin ─▶ Claude Code ─▶ rude (Node 26) ─┬─ generation/ ─▶ Atelier (import) ─▶ Draw Things
                                          │              ─▶ python/audio (mlx-audio)
                                          │              ─▶ python/trois_d (TripoSR) ─▶ Blender
                                          │              ─▶ effet/ (three.js, WebGPU, processus à part)
                                          ├─ montage/    ─▶ natif/ (Swift), python/audio, python/rythme (librosa)
                                          ├─ langue/     ─▶ whisper.cpp, Ollama
                                          ├─ capture/    ─▶ OBS (WebSocket)
                                          ├─ rendu/      ─▶ Skia ─▶ ffmpeg ─▶ MP4
                                          └─ controle/   ─▶ ffprobe, ffmpeg
```

## Dossiers

```
bin/rude            lanceur
config/rude.json    chemins, modèles, formats
config/lexique.json prononciation commune aux projets
src/cli.ts          commandes ; résultat en JSON sur stdout, progression sur stderr
src/noyau/          types, configuration, projets, bibliothèque, validation, processus, verrou, historique, chronologie
src/rendu/          moteur d'images, texte, animations, effets, habillage, icônes, texte cinétique, mixage, encodage sur plusieurs fils, exports
src/montage/        rushes : import, analyse, coupe, nettoyage, repérage, montage sur musique, stabilisation, démonstration d'écran, gabarits et thèmes ; rythme, durée et forme d'onde d'un son
src/generation/     images, clips, 3D, voix et dialogues, musique, bruitages (modèle ou synthèse), gestes et visage 3D
src/effet/          moteur three.js de `rude effet`
src/langue/         transcription, sous-titres (correction, relecture, import, export, chapitres), traduction, doublage
src/capture/        OBS
src/controle/       état de la machine, contrôle du fichier rendu, vérification du projet, planches d'une vidéo
python/audio/       environnement isolé : voix, musique, bruitages, calage
python/trois_d/     environnement isolé : image vers 3D, séparation des membres
python/rythme/      environnement isolé : tempo, temps, énergie par bande
blender/            scène 3D animée, pose d'un squelette, allègement d'un modèle
natif/              outils Swift (Apple Vision) : détourage, visages, redressement, stabilisation, saillance, courbe Apple Log
polices/            polices libres
docs/               guides d'usage et notes du projet
exemples/           à copier dans un projet : calques `code`, habillage, effets three.js, gestes et squelette
atelier/            sous-module Atelier : images et clips, si `../atelier` n'existe pas
prototypes/         essais isolés, hors de `rude`
test/               tests, stockage temporaire
projets/<nom>/      projet.json, medias/, originaux/, analyses/, montages/, soustitres/, rendus/, .historique/
bibliotheque/<nom>/ element.json et fichiers d'un élément réutilisable, hors de git
modeles/, outils/, .cache/   lourds, hors de git
```

## Principes

1. **`projet.json` est la seule vérité du montage.** Le rendu n'en est qu'une lecture : même fichier, même vidéo.
2. **Positions et tailles en fractions du cadre** : le même montage se décline d'un format à l'autre.
3. **Un modèle lourd à la fois** : toute génération passe par `avecVerrou`, et le modèle Ollama est déchargé avant.
4. **Mémoire constante au rendu** : les images passent une par une de Skia à ffmpeg.
5. **Chaque média généré a sa fiche** `<fichier>.json` : prompt, graine, modèle, durée.
6. **Tests isolés** : `RUDE_PROJETS` et `RUDE_BIBLIOTHEQUE` déplacent les projets et la bibliothèque vers un dossier temporaire.

## Dépendances entre modules

`cli` dépend de tout. La règle : un dossier dépend de `noyau`. Les exceptions :

| Qui | Reprend | Pour |
|---|---|---|
| `rendu`, `generation` | `montage/rythme.ts` | les analyses de rythme |
| `rendu/exporter.ts` | `montage/visages.ts`, `generation/detourage-video.ts` | cadrer la miniature |
| `generation` | `montage/commun.ts`, `montage/importer.ts`, `montage/texte.ts`, `langue/whisper.ts` | sons, images d'origine, contrôle des voix |
| `langue/doubler.ts` | `generation/son.ts`, `montage/commun.ts` | dire les répliques |
| `montage/gabarits.ts` | `controle/verifier.ts`, `rendu`, `langue` | composer et vérifier un projet |
| `rendu/exporter.ts` | `controle/controle.ts` | contrôler chaque sortie |
| `controle/verifier.ts`, `regarder.ts` | `rendu` | préparer la scène, mesurer textes et sous-titres |
| `controle/docteur.ts` | `generation`, `capture` | dire ce qui est installé |
| `noyau/chronologie.ts` | `rendu/polices.ts` | dessiner la ligne de temps |
| `langue` | `rendu/soustitres.ts` | export ASS, comparaison des mots |
| `montage` | `rendu`, `langue`, `generation/detourage-video.ts` | polices, cadrage, mots, outils natifs |
| `effet/`, `generation/gestes.ts` | `rendu` | polices et `sonA` |

Les modules des calques `code` importent anime.js par `rude/anime`, résolu par `src/rendu/alias.ts`. `infos.son` est calculé à chaque image depuis l'analyse et l'instant, sans état : le rendu reste reproductible. Le même alias donne `rude/infographie` (`src/rendu/infographie.ts`) : cartes, icônes, fenêtres et caméra en 2,5D, guide dans `INFOGRAPHIE.md`. `rude rendre` ne lance jamais l'analyse ; il s'arrête avec la commande à lancer si elle manque ou si le son a changé.

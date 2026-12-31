<div align="center">

<img src="docs/images/banniere.webp" alt="Des milliers de particules s'assemblent pour écrire RUDE, le studio vidéo de ton Mac" width="100%">

# Rude

**Décris une vidéo. Claude la fabrique, sur ton Mac.**

Images, 3D, voix, musique, sous-titres, montage et contrôle qualité,<br>
réunis dans une seule commande pilotée par Claude Code.

![macOS](https://img.shields.io/badge/macOS-Apple_Silicon-0b0b1a?style=flat-square&logo=apple&logoColor=white)
![Node 26](https://img.shields.io/badge/Node-26-0b0b1a?style=flat-square&logo=nodedotjs&logoColor=5FA04E)
![TypeScript](https://img.shields.io/badge/TypeScript-7-0b0b1a?style=flat-square&logo=typescript&logoColor=3178C6)
![three.js](https://img.shields.io/badge/three.js-WebGPU-0b0b1a?style=flat-square&logo=threedotjs&logoColor=white)
![Blender](https://img.shields.io/badge/Blender-3D-0b0b1a?style=flat-square&logo=blender&logoColor=E87D0D)
![Claude Code](https://img.shields.io/badge/Claude_Code-pilote-0b0b1a?style=flat-square&logo=claude&logoColor=D97757)
![GPL-3.0](https://img.shields.io/badge/licence-GPL--3.0-e0407b?style=flat-square)

[Démos](#démos) · [Démarrer](#démarrer) · [Fonctions](#fonctions) · [Commandes](#commandes) · [Documentation](#documentation)

</div>

## Démos

Quatre extraits de vidéos produites par Rude. Leurs montages sont dans [`projets/`](projets).

<table>
  <tr>
    <td width="25%"><img src="docs/images/studio.webp" alt="Un renard astronaute sur une planète, avec les pistes son affichées" width="100%"></td>
    <td width="25%"><img src="docs/images/effets.webp" alt="Le renard en 3D devant des aurores et un relief de points lumineux" width="100%"></td>
    <td width="25%"><img src="docs/images/renard.webp" alt="Le renard en 3D danse puis saute sur une grille violette" width="100%"></td>
    <td width="25%"><img src="docs/images/rythme.webp" alt="Une galaxie de particules et un titre animés en rythme" width="100%"></td>
  </tr>
  <tr>
    <td align="center"><b>Tout le studio</b><br><a href="projets/demo"><code>demo</code></a></td>
    <td align="center"><b>Effets 3D</b><br><a href="projets/demo-effets"><code>demo-effets</code></a></td>
    <td align="center"><b>Personnage animé</b><br><a href="projets/demo-renard"><code>demo-renard</code></a></td>
    <td align="center"><b>Calé sur la musique</b><br><a href="projets/demo-rythme"><code>demo-rythme</code></a></td>
  </tr>
</table>

## Démarrer

Il faut un Mac Apple Silicon, [Homebrew](https://brew.sh), Node 26, les outils de développement Xcode et [Claude Code](https://claude.com/claude-code).

```sh
git clone --recurse-submodules https://github.com/vthuillier/Rude.git
cd Rude
brew install ffmpeg uv whisper.cpp blender ollama
scripts/installer.sh      # outils et modèles, environ 24 Go
./bin/rude docteur        # ce qui marche, ce qui manque
claude
```

Puis demande ta vidéo, en français :

> Fais un short de 25 s sur les bases de Docker, ton décontracté, avec une baleine en 3D.

Claude suit [`CLAUDE.md`](CLAUDE.md) : il écrit, génère, monte, regarde le résultat et le corrige. La vidéo arrive dans `projets/<nom>/rendus/`.

> [!IMPORTANT]
> Les images et les clips passent par [**Atelier**](https://github.com/vthuillier/atelier), inclus en sous-module, et par le serveur **Draw Things**, à installer avec ses modèles : [marche à suivre](https://github.com/vthuillier/atelier#démarrer). Sans lui, pas de `rude image`, `rude retoucher`, `rude clip`, ni de `rude modele3d` en haute qualité. Un dossier `../atelier` déjà présent est utilisé en priorité.

> [!NOTE]
> Rude est conçu pour un Mac mini M6 avec 16 Go de mémoire : un seul modèle lourd tourne à la fois. Le script d'installation n'a pas encore été exécuté en entier sur une machine neuve.

## Fonctions

| Tu donnes | Rude s'occupe de |
|---|---|
| 🎥 **Une vidéo de toi** | couper silences et prises ratées, recadrer, nettoyer le son, étalonner, sous-titrer, habiller |
| 🎙️ **Une vidéo et un son à part** | synchroniser les deux, puis monter |
| 🔊 **Un son seul** | nettoyer la voix, puis créer toutes les images |
| 🖼️ **Des images** | écrire le texte, créer la voix et la musique, animer |
| 💡 **Une idée** | tout créer |

- **Tous les formats** : 9:16, 16:9, 1:1 et 4:5.
- **3D** : une image devient un modèle, puis un personnage qui bouge.
- **Effets** : particules, shaders, bloom et vignette.
- **Son** : voix off calée au mot, musique, bruitages, mixage automatique.
- **Langues** : sous-titres animés, traduits, exportés en SRT et VTT.
- **Contrôle** : chaque rendu est vérifié avant livraison.

### Comment ça marche

```mermaid
flowchart LR
    A(["Ta demande"]) --> B["Claude Code"]
    B --> C["rude"]
    C --> D["Images · Clips"]
    C --> E["3D · Effets"]
    C --> F["Voix · Musique"]
    C --> G["Rushes · Sous-titres"]
    D & E & F & G --> H["projet.json"]
    H --> I["Rendu"]
    I --> J["Contrôle"]
    J --> K(["MP4"])
    J -. "à corriger" .-> B
```

Les modèles de génération et le rendu tournent sur le Mac. Claude Code, lui, passe par Internet : il reçoit la conversation et les images qu'il regarde.

## Commandes

`./bin/rude aide` les liste toutes. Chacune rend un JSON.

| Étape | Commandes |
|---|---|
| **Préparer** | `nouveau` `importer` `analyser` `synchroniser` `nettoyer` |
| **Réutiliser** | `bibliotheque` `ranger` `prendre` |
| **Monter un rush** | `derusher` `assembler` `visages` `detourer-video` |
| **Créer l'image** | `image` `retoucher` `detourer` `clip` `ralentir` |
| **Créer en 3D** | `modele3d` `alleger` `articuler` `scene3d` `effet` |
| **Créer le son** | `voix` `musique` `bruitage` `rythme` |
| **Sous-titrer** | `soustitrer` `traduire` `exporter` |
| **Livrer** | `verifier` `apercu` `rendre` `controler` |

<details>
<summary><b>Animer en rythme</b></summary>

<br>

```sh
./bin/rude rythme <projet> --son medias/musique.wav
```

Donne le tempo, les temps et l'énergie du son ; les calques `code` s'animent dessus. Exemples : [`projets/demo-rythme/`](projets/demo-rythme) et [`exemples/cascade.mjs`](exemples/cascade.mjs). Champs `effets` (bloom, vignette) et `son` : [`src/noyau/types.ts`](src/noyau/types.ts).

</details>

<details>
<summary><b>Vidéos explicatives</b></summary>

<br>

Cartes, icônes, fenêtres, jauges et caméra qui bouge, chaque élément calé sur le mot dit. Exemple : [`exemples/infographie.mjs`](exemples/infographie.mjs). Guide : [`docs/INFOGRAPHIE.md`](docs/INFOGRAPHIE.md).

</details>

<details>
<summary><b>Particules, shaders et fonds animés</b></summary>

<br>

```sh
./bin/rude effet <projet> --script particules.mjs --duree 6 --t 0,2,4   # aperçu
./bin/rude effet <projet> --script particules.mjs --duree 6             # vidéo
```

Rendu avec three.js sur le GPU. Guide : [`docs/EFFETS.md`](docs/EFFETS.md).

</details>

<details>
<summary><b>Personnages 3D animés</b></summary>

<br>

```sh
# 1. Vues graduées, pour placer les os
./bin/rude articuler <projet> --glb medias/a.glb

# 2. Modèle articulé
./bin/rude articuler <projet> --glb medias/a.glb --squelette squelette.json

# 3. Scène animée sur la musique
./bin/rude scene3d <projet> --glb medias/a-articule.glb --gestes danse.mjs --son musique --duree 9
```

Guide : [`docs/GESTES.md`](docs/GESTES.md).

</details>

<details>
<summary><b>Capture d'écran avec OBS</b></summary>

<br>

À faire une seule fois :

1. OBS fermé, lance `./bin/rude obs configurer --activer-serveur`. Cela active le serveur WebSocket d'OBS, protégé par ton mot de passe OBS ; il écoute aussi sur le réseau local.
2. À la première capture, autorise OBS dans Réglages Système, Confidentialité et sécurité, Enregistrement de l'écran.

Ensuite : `./bin/rude obs demarrer`, puis `./bin/rude obs arreter <projet> --fichier nom`.

</details>

## Développer

```sh
npm run pipeline                # types et tests rapides
npm run pipeline -- --reel      # avec les vrais modèles
npm run pipeline -- --clip      # clips générés, plusieurs minutes
```

## Documentation

| | |
|---|---|
| [Produit](docs/PRD.md) | objectif, fonctions, contraintes |
| [Architecture](docs/ARCHITECTURE.md) | dossiers et principes |
| [Décisions](docs/DECISIONS.md) | les choix et leurs raisons |
| [Effets](docs/EFFETS.md) | écrire un module three.js |
| [Gestes](docs/GESTES.md) | animer un personnage 3D |
| [Licences](docs/LICENCES.md) | ce qui est à créditer |
| [Backlog](docs/BACKLOG.md) | ce qui reste à faire |
| [Format du montage](src/noyau/types.ts) | `projet.json`, champ par champ |

## Licence

Rude est publié sous [GNU GPL version 3](LICENSE), comme Atelier. Tes vidéos restent à toi : la licence porte sur le code.

Les voix, les polices et les modèles gardent leur propre licence. Une vidéo qui utilise les voix françaises fournies doit les créditer : voir [`docs/LICENCES.md`](docs/LICENCES.md).

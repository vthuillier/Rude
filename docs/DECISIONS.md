# Décisions

Règle : à choix multiples, le plus simple l'emporte, avec la raison.

| Sujet | Choix | Pourquoi | Écarté |
|---|---|---|---|
| Interface | Commande `rude` + `CLAUDE.md` | Claude Code sait déjà lancer des commandes et lire des images | Serveur MCP, page web |
| Langage | TypeScript exécuté directement par Node 26 | Même pile qu'Atelier, aucun build | Rust (plus long à faire évoluer), tout Python (plus gourmand) |
| Assemblage | Canvas Skia (`@napi-rs/canvas`) envoyé à ffmpeg | Une image en mémoire à la fois, textes et animations libres, aucun navigateur | Remotion (réexaminé le 30/12/2026 : React et Chrome, remplacerait calques, sous-titres et mixage sans rien ajouter d'utile ici), filtres ffmpeg (le ffmpeg installé n'a ni `drawtext` ni `ass`) |
| Images et clips | Code d'Atelier importé en lecture seule | Mêmes modèles et réglages, prompt de Claude transmis tel quel, rien d'écrit chez Atelier | API HTTP d'Atelier (Qwen réécrirait les prompts) |
| Accès à Atelier | Sous-module `atelier/`, mais `../atelier` passe avant s'il existe | Un clone de Rude marche seul ; sur le Mac de Valentin, une seule copie et les réglages du pilote automatique | Copier le code (deux versions à tenir) ; sous-module seul (réglages perdus) |
| Licence | GPL-3.0 pour Rude et Atelier | Atelier contient les schémas de Draw Things, sous GPL-3.0, et Rude importe son code | MIT |
| Image vers 3D, forme | TripoSG, 1,5 milliard de paramètres | MIT, poids libres sans compte (8 Go), encodeur DINOv2 ; surfaces nettes ; 5,5 à 7,5 Go de mémoire en passant les réseaux un par un | TripoSR (surface bosselée, gardé comme mode « rapide »), Pixal3D et TRELLIS.2 (DINOv3, accord manuel de l'éditeur), Hunyuan3D (licence excluant l'Union européenne) |
| Image vers 3D, décodage de la surface | Extraction écrite pour Rude, grille 512 affinée près de la surface | Précision simple, tient en mémoire | Décodeur rapide FlashVDM fourni avec TripoSG (licence Tencent excluant l'Union européenne) et `diso` (non commercial) : jamais installés |
| Image vers 3D, texture | Image source projetée sous son angle retrouvé, puis quatre côtés peints par la retouche d'images et recalés, fondus en 4096 x 4096 | Le visage reste celui de l'image, aucun modèle en plus. Une vue peinte est refaite (3 essais) si sa silhouette ou ses couleurs déjà connues ne correspondent pas | Couleur par sommet (baveuse), modèles de texture 3D (réservés à la recherche ou sous licence restrictive) |
| Image vers 3D, projection et fusion | numpy, dans `python/trois_d` | Même calcul pour guider la retouche et pour cuire la texture, réglage fin des bords | Cuisson dans Blender (moins de contrôle sur les bords et les raccords) |
| Détourage | Apple Vision | Intégré à macOS, moins d'une seconde | rembg (modèle en plus) |
| 3D animée | Blender, moteur EEVEE ; Cycles en qualité « haute » | Déjà installé, meilleur contact au sol, 5 ambiances et 7 mouvements déjà écrits | three.js seul : prototype presque aussi beau et bien plus rapide (5,5 s contre 250 s pour 4 s de vidéo), mais il faudrait réécrire `blender/scene.py`. `rude effet` lit les `.glb` pour les scènes longues |
| Modèle affiché en nombre ou de loin | `rude alleger` : réduction dans Blender, couleur et relief recuits en texture | Un modèle fait 160 000 triangles ; Blender est déjà installé | |
| Particules et shaders | three.js (WebGPURenderer) dans Node par Dawn (`webgpu`), commande `rude effet` | MIT et BSD, vrai GPU, sans navigateur : 300 000 particules et halo, 6 s de vidéo en 3 s environ. Prototype et comparaison avec Blender : `prototypes/three/` | Chrome sans fenêtre (non essayé), particules dans Blender |
| Squelette d'un personnage | Os écrits à la main d'après une vue graduée ; bras décollés par coupe minimale (scipy) le long du sillon ; poids calculés par zones douces | Rien à installer ni à télécharger. La 3D générée soude les bras au corps : sans la coupe, lever un bras étire le torse | Coupe par un plan (essayée : elle ne suit pas le sillon). Squelette automatique par un modèle (non essayé) |
| Gestes | Module JavaScript `pose(infos)`, calculé avant Blender, une pose par image | Même forme que les calques `code` et les effets, même écoute du son ; pieds tenus au sol par cinématique inverse | Clés posées dans Blender |
| Forme de `rude effet` | Un média rendu à part, puis un calque `video` | Le montage reste rapide et sans GPU ; une panne de Dawn n'emporte pas le rendu (processus séparé) | Calque three.js rendu pendant le montage |
| Versions de three et webgpu | Exactes, en dépendances facultatives | Interface instable, et un appel à une partie interne de three ; Rude marche sans elles, sauf `rude effet` | Versions souples |
| Animations des calques `code` | anime.js 5, importé par `rude/anime` | MIT ; timelines, cascades et ressorts ; même résultat dans n'importe quel ordre d'images ; moins de 1 µs par image. L'alias marche aussi quand les projets sont hors du dépôt, et règle le moteur en secondes, sans minuteur | Tout écrire à la main |
| Rythme d'un son | librosa, environnement `python/rythme` séparé | Licence ISC, sans modèle à télécharger, 76 s de musique en 1,7 s. Séparé pour ne pas figer les versions de numpy des deux autres | Écrire la détection soi-même |
| Hors de la piste écoutée | `depuisTemps` vaut `Infinity`, pas 0 | 0 voudrait dire « un temps vient de tomber » : une pulsation resterait allumée | 0 |
| Bloom et vignette | Écrits avec Skia, `src/rendu/effets.ts`, avant les sous-titres | Environ 11 ms et moins de 1 ms par image en 1080x1920. Vrai seuil de clarté, et halo réduit quand plus de 8 % du cadre est clair, sinon l'image devient laiteuse | Bibliothèque WebGL |
| Mouvement par défaut d'un modèle | `balancier`, de -35° à +35° | Montre la face, la mieux connue ; le dos est inventé | `tourniquet`, qui passe par le dos |
| Voix | En français : Qwen3-TTS 1.7B Base 8 bits imitant un extrait de locuteur natif (corpus CC BY 4.0, `antoine`, `claire`, `louis`). Autres langues : Qwen3-TTS CustomVoice | Les voix CustomVoice, sans Français natif, lisaient des phrases françaises à l'anglaise (8 sur 29 pour `aiden`, 0 pour les trois voix retenues). Apache 2.0, déjà dans mlx-audio. Exception voulue à « pas de voix clonée » : lecteurs de corpus publics, jamais Valentin ni une personnalité | Chatterbox v3 (déraille avec certains extraits), Kyutai TTS 1.6B (aussi bon, mais bibliothèque en plus), Pocket TTS français et ZONOS3 (nombres ratés), Kokoro (une seule voix, intonation plate), VoiceDesign (voix différente à chaque texte), Libra-TTS (dérivé de CustomVoice, non essayé) |
| Calage des mots | Qwen3-ForcedAligner | Part du texte exact : aucune faute dans les sous-titres | Retranscrire la voix générée |
| Musique, bruitages | Stable Audio 3 small (`music` et `sfx`) | Même bibliothèque que la voix, 3,5 Go, rapide | ACE Music (10,5 Go) |
| Transcription | whisper.cpp large-v3-turbo q5 | Déjà installé, 0,6 Go | |
| Traduction | Claude d'abord, Ollama en secours | Claude traduit mieux et il est déjà là | |
| Capture | OBS par WebSocket intégré | Demandé ; Node a un client WebSocket natif | |
| Stockage | Un dossier et un `projet.json` par vidéo | Lisible, versionnable, sans base de données | SQLite |
| Bibliothèque | Un dossier par élément avec `element.json`, copié dans le projet à l'usage, hors de git | Un projet reste complet et ne change pas si l'élément évolue ; clones APFS, donc presque sans place | Lien vers un fichier commun (casse les anciens projets), base de données |
| Montage d'un rush | Original copié (clone APFS) dans `originaux/`, fichier de travail H.264 à cadence constante et son PCM dans `medias/` | Coupes à l'image près, synchro mesurée, original jamais touché | Monter directement sur le fichier du téléphone (cadence variable, HDR, rotation) |
| HDR vers SDR | Table `.cube` calculée dans `src/montage/couleurs.ts` | Le ffmpeg installé n'a ni zscale ni libplacebo ; correct et sans dépendance | Outil Swift AVFoundation, ffmpeg recompilé |
| Paroles d'un rush | whisper passage par passage, puis Qwen3-ForcedAligner ; « euh » effacés retrouvés au son | Les reprises ne sont pas fusionnées, les mots sont calés pour couper | whisper seul (temps imprécis) |
| Débruitage de la voix | MossFormer2 48 kHz, repli ffmpeg `afftdn` | Apache 2.0, sans compte, déjà pris en charge par mlx-audio | DeepFilterNet3 (gardé comme option, MIT) |

**Licence à connaître** : Stable Audio 3 est sous Stability AI Community License (usage commercial soumis à un plafond de revenus). À relire avant un usage commercial important.

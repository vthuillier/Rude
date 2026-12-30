# Décisions

Règle : à choix multiples, le plus simple l'emporte, avec la raison.

| Sujet | Choix | Pourquoi | Écarté |
|---|---|---|---|
| Interface | Commande `rude` + `CLAUDE.md` | Claude Code sait déjà lancer des commandes et lire des images | Serveur MCP, page web |
| Langage | TypeScript exécuté directement par Node 26 | Même pile qu'Atelier, aucun build | Rust (plus long à faire évoluer), tout Python (plus gourmand) |
| Assemblage | Canvas Skia (`@napi-rs/canvas`) envoyé à ffmpeg | Une image en mémoire à la fois, textes et animations libres, aucun navigateur | Remotion (Chrome, mémoire), filtres ffmpeg (le ffmpeg installé n'a ni `drawtext` ni `ass`) |
| Images et clips | Code d'Atelier importé en lecture seule | Mêmes modèles et réglages, prompt de Claude transmis tel quel, rien d'écrit chez Atelier | API HTTP d'Atelier (Qwen réécrirait les prompts) |
| Image vers 3D | TripoSR | MIT, 1,7 Go, sans compte, tient en mémoire | Pixal3D (24 Go, DINOv3 à accès manuel), TRELLIS.2 (testé sur 128 Go seulement), Hunyuan3D (licence à clauses territoriales) |
| Détourage | Apple Vision | Intégré à macOS, moins d'une seconde | rembg (modèle en plus) |
| 3D animée | Blender, moteur EEVEE | Déjà installé | three.js |
| Voix | Qwen3-TTS 1.7B CustomVoice 8 bits | Apache 2.0, français, voix prédéfinies, style réglable | Kokoro (une seule voix française), clonage (la voix de Valentin appartient à un autre service) |
| Calage des mots | Qwen3-ForcedAligner | Part du texte exact : aucune faute dans les sous-titres | Retranscrire la voix générée |
| Musique, bruitages | Stable Audio 3 small (`music` et `sfx`) | Même bibliothèque que la voix, 3,5 Go, rapide | ACE Music (10,5 Go) |
| Transcription | whisper.cpp large-v3-turbo q5 | Déjà installé, 0,6 Go | |
| Traduction | Claude d'abord, Ollama en secours | Claude traduit mieux et il est déjà là | |
| Capture | OBS par WebSocket intégré | Demandé ; Node a un client WebSocket natif | |
| Stockage | Un dossier et un `projet.json` par vidéo | Lisible, versionnable, sans base de données | SQLite |

**Licence à connaître** : Stable Audio 3 est sous Stability AI Community License (usage commercial soumis à un plafond de revenus). À relire avant un usage commercial important.

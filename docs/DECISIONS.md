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
| Image vers 3D, finesse des vues | Vues traitées en 2048, relues en cubique ; teinte et recalage mesurés en 1024 | L'image source et les vues font environ 1 Mpx, mais chaque recalage les relit : en 1024, coutures et boutons bavaient. Même durée. Arrêt avant la peinture si image et forme se recouvrent à moins de 85 % | Vues en plus (mesuré sur un personnage : +6 % puis +4 % de surface, sous les manches). TRELLIS.2 essayé : 4 min, mais yeux et coutures perdus, facettes, et DINOv3 sous licence Meta |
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
| Vidéos explicatives | Kit maison `rude/infographie` sur Skia, scène décrite par des données | Même moteur que le reste du montage, environ 10 ms par image en 1080p, éléments calés sur les mots dits, rien à installer | Unreal ou Blender : le style visé est de la 2,5D avec des icônes au rendu 3D, pas une scène en volume |
| Texte pendant un zoom | Lettres tracées en courbes | `fillText` sautait d'environ 2 px pendant un zoom lent ; il reste jusqu'à 0,6 px | Image du texte agrandie (non essayée) |
| Phrases inventées par whisper | Jeter seulement un passage fait en entier de formules connues | Chercher les mots n'importe où effaçait 18 s de voix pour un seul « sous-titrer » | « Abonnez-vous ! » isolé après un long silence reste jeté |
| Scènes 3D à personnages | En cours : Blender et Unreal 5.9 comparés sur le même plan | Unreal se pilote sans interface sur ce Mac (image d'essai en 63 s). Il demande Xcode et un compte Epic | |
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
| Contrôle des générations | Règle dans `CLAUDE.md` : Claude vérifie chaque média avant de s'en servir ; trois essais ratés au plus | Une commande sans erreur ne dit pas si le résultat correspond à la demande : il faut le regarder | Contrôle automatique dans `rude` : il verrait un fichier vide ou figé, pas un sujet raté |
| Montage d'un rush | Original copié (clone APFS) dans `originaux/`, fichier de travail H.264 à cadence constante et son PCM dans `medias/` | Coupes à l'image près, synchro mesurée, original jamais touché | Monter directement sur le fichier du téléphone (cadence variable, HDR, rotation) |
| HDR vers SDR | Table `.cube` calculée dans `src/montage/couleurs.ts` | Le ffmpeg installé n'a ni zscale ni libplacebo ; correct et sans dépendance | Outil Swift AVFoundation, ffmpeg recompilé |
| Paroles d'un rush | whisper passage par passage, puis Qwen3-ForcedAligner ; « euh » effacés retrouvés au son | Les reprises ne sont pas fusionnées, les mots sont calés pour couper | whisper seul (temps imprécis) |
| Débruitage de la voix | MossFormer2 48 kHz, repli ffmpeg `afftdn` | Apache 2.0, sans compte, déjà pris en charge par mlx-audio | DeepFilterNet3 (gardé comme option, MIT) |
| Nouveaux champs de `projet.json` | Tous facultatifs ; les anciens modèles de sous-titres sont rendus au pixel près | Un projet existant doit donner la même vidéo | Changer les valeurs par défaut |
| Hasard au rendu | `hasard()` de `rendu/animation.ts`, traînées en 4 passes doublées | Même image à chaque rendu | `Math.random` |
| Fond flou, ombre, contour | `fondFlou` implique contenir ; l'ombre suit la transparence, le contour suit le cadre | Un personnage détouré garde son ombre | Contour autour de la transparence |
| Sous-titres trop hauts | `lignesMax` découpe l'écran en plusieurs ; la pastille saute d'une ligne à l'autre | La taille du texte reste constante | Rétrécir le texte |
| Correction de sous-titres | `corriger` garde une copie `-avant` | On peut revenir en arrière | Écraser |
| Habillage | Modules internes `rude:habillage/<nom>` réglés par `parametres`, vérifiés avant le rendu | Rien à écrire ni à copier dans le projet | Des modules à copier ; une loupe (un calque `code` ne lit pas ce qui est dessous) |
| Bruitages de montage | Synthèse en TypeScript, identique à graine égale ; `attenuation` règle le taux du compresseur | Instantané, sans modèle | Générer chaque bruit avec Stable Audio |
| Fin du mixage | 10 s de silence ajoutées avant la compression sous la voix, puis recoupées | `sidechaincompress` perdait sa fin de tampon : mixage non reproductible, musique perdue |  |
| Conseils de `verifier` | Ils signalent sans bloquer | Un choix voulu ne doit pas arrêter le montage | Refuser le projet |
| Historique de `projet.json` | Instantané pris par les commandes (`verifier`, `apercu`, `rendre`, `decliner`, écritures de `rude`) | Claude écrit le fichier à la main ; lire ne doit rien écrire | Instantané à chaque lecture |
| Clignotements | Grille 16 x 9, règle WCAG | Un éclair local compte aussi | Moyenne de l'image entière |
| Repérage des moments | Une passe à 8 images/s en 384 px, mesurée en TypeScript | Rapide, sans modèle ; la planche décide | Modèle de jugement |
| Stabilisation | Apple Vision mesure, la trajectoire est lissée | Intégré à macOS | Filtre `deshake` |
| Son en vitesse variable | Étirement écrit pour Rude | `atempo` piloté donnait une durée fausse | `atempo` |
| Verrou | Des tickets donnent l'ordre d'arrivée ; `verrou.json` reste la seule exclusion | Premier arrivé, premier servi | Un serveur d'attente |
| Rythme d'un son long | Analyse par blocs, résultats équivalents | Pour 10 min : 1,37 Go avant, 439 Mo après |  |
| Modèle 3D peu vu | Signaler quand plus de 40 % de la surface n'a jamais été vue, sans refuser | Claude regarde et décide | Refuser le modèle |
| Flou de mouvement et relief | `--echantillons` moyenne en lumière linéaire ; `alleger` exporte les tangentes | Flou juste ; le relief recuit se lit dans `effet` |  |
| Rendu | Son mixé pendant le dessin ; transparent = ProRes 4444 | Gain mesuré sur deux montages, sans toucher à l'image | |
| Saut dans une vidéo | Même origine que la lecture continue, puis un nombre entier de secondes | `apercu` et `--de` montrent les images du rendu complet (187 sauts faux sur 480 avant). Un cas restait (18 sur 23 sur un fichier), corrigé par `-fps_mode passthrough` | Saut direct à l'instant voulu |
| Repérage des moments | Les gens avant le paysage (visages vus par Apple Vision) ; variété jugée sur la place des tons chauds | Le paysage seul fait un souvenir pauvre | Juger sur la clarté seule |
| Analyse d'une voix générée | `analyser` rend `ecartsTexte` et ne réécrit jamais la fiche | Le texte voulu et le calage de la voix font foi, la transcription se trompe | Remplacer la fiche par la transcription |
| Verrou et tickets périmés | Un ticket sans signe de vie depuis 30 s est retiré ; un verrou illisible depuis 10 s est repris ; l'heure de démarrage du processus est comparée | Après un redémarrage, un pid peut être celui d'un autre programme | Se fier au pid seul |
| Icônes | Tracés écrits pour Rude ; en « plein », seuls les traits posés sur une forme sont évidés ; clé `rendu`, car `style` dit déjà sombre ou claire | Aucune dépendance, un seul style | Bibliothèque d'icônes, images générées |
| Gabarits | Ils écrivent des calques ordinaires ; autre format : on relance | Tout se retouche à la main | Un module `code` par gabarit |
| Thèmes | Des données ; le contraste est tenu par des tests | Un texte reste lisible avec une couleur de marque | Un code par thème |
| Texte cinétique | Un habillage, mise en page sans hasard sur l'encre réelle des lettres | Rien de neuf dans `projet.json` | Un nouveau type de calque |
| Images de HDR et d'Apple Log | Apple Log reconnu par AVFoundation et converti ; Apple Log 2 seulement signalé | ffprobe ne voit pas l'étiquette |  |
| Ralenti d'une prise 120 ou 240 im/s | `accelerer` et `ralentir` reprennent les images dans `originaux/` | Pas de média haute cadence à garder dans `medias/` | Un média de travail à haute cadence |
| Analyse de rythme périmée | Jugée sur une empreinte du contenu ; la date ne sert qu'aux anciennes analyses | Copier un projet ne la périme pas | La date seule |
| Tempo variable | Adopté seulement s'il est nettement meilleur | Un morceau régulier ne doit pas bouger | Toujours suivre les variations |
| Musique à la durée | Sauts entre temps qui se ressemblent, fondu de 30 ms | Ni tempo ni hauteur changés | Étirer le son |
| Doublage | Une voix par phrase, accélérée jusqu'à 1,15 au plus ; au-delà, `ok: false` | Au-delà la voix presse trop : mieux vaut raccourcir le texte | Accélérer sans limite, recaler le montage |
| Contrôle du son rendu | Même règle que le mixage (`sonAttendu`) | Le contrôle ne doit pas attendre un son que le mixage ne pose pas | Regarder seulement `sons` |
| Gestes 3D | Le corps avance seulement si le module le demande (`avance`) | Les gestes existants ne bougent pas | Avancer toujours |
| Visage 3D | Paupières et bouche peintes au rendu par un shader | Le `.glb` reste intact | Géométrie ajoutée au modèle |
| Matières par zone | Non faites | Pas nécessaire pour cette campagne |  |
| Voix : coupe et pauses | Coupe, pauses et assemblage en TypeScript ; seules les lectures ratées, mesurées, sont réécrites | Testable sans modèle ; le modèle lit bien le reste | Réécrire tous les nombres et sigles |
| Voix : contrôle et reprise | Retranscription par défaut (`--sans-controle` la saute) ; reprise seulement sur demande | Un mot avalé se voit sans écoute ; un son n'est jamais remplacé | Reprendre seul une prise précédente |
| Démonstration d'écran | Image seule ; curseur retenu seulement s'il a traversé l'écran ; carte agrandie ; caméra au plus toutes les 2,5 s | Pas de données de souris ; une caméra calme | Suivre tout ce qui bouge, cadre fixe |
| Rendu réparti | Deux fils à partir de 300 images (8 cœurs et 12 Go au moins), un tronçon chacun, raccordés sans réencodage (remplace le choix « pas de segments parallèles ») | 26 à 29 % plus court quand le dessin domine, rien en 1080p60 (x264 occupe déjà les cœurs) ; mêmes images avant encodage, même son | Un seul encodeur nourri par plusieurs fils : chacun redécode tout, moins de 20 % de gain. Un troisième fil : plus de mémoire pour presque rien |

**Licence à connaître** : Stable Audio 3 est sous Stability AI Community License (usage commercial soumis à un plafond de revenus). À relire avant un usage commercial important.

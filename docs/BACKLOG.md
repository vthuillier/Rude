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
- [x] A5 Démo qui réunit les quatre
- [x] A6 `rude effet` : three.js pour particules, shaders et fonds, avec transparence et écoute du son
- [x] A7 Démo des effets : galaxie, mot en particules, renard Blender sur décor réactif
- [x] A8 `rude articuler` et `scene3d --gestes` : personnage 3D animé sur la musique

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
- [x] E9 Exemple `exemples/infographie.mjs` corrigé : cartes vides avant leur mot, fond trop noir (fond éclairci dans l'exemple seulement). Conseils de lisibilité dans `INFOGRAPHIE.md`
- [x] E10 Transcription : une phrase qui contient « sous-titrer » ou « abonnez-vous » n'est plus effacée

## Lot 7 : 3D avec personnages (31/12/2026)
Constats sur `lemon-tree` : textures peintes par IA ratées par endroits, une seule brillance par objet, flou à 12 sous-images, pas de lumière indirecte.
- [ ] P1 Choisir le moteur des scènes à personnages : même plan de 5 s (marche, geste, caméra) dans Blender et dans Unreal, comparés sur l'image, les mouvements, le temps de calcul et le pilotage sans interface. Unreal : installation et compte Epic par Valentin
- [x] P0 Unreal 5.9, Xcode 27.3 et cache sur le disque externe ; script Python lancé sans interface
- [ ] P2 Mouvements capturés (marche, course, danse) reportés sur nos squelettes, pieds qui ne glissent pas
- [ ] P3 Matières par zone : brillance et relief distincts pour le tissu, le métal, le caoutchouc
- [x] P4 Signaler un modèle dont plus de 40 % de la surface n'a jamais été vue (avertissement, pas de refus)
- [x] P5 `rude effet` : relief des modèles allégés conservé, `--echantillons` jusqu'à 64, ombres de contact
- [ ] P6 Refaire trois plans de `lemon-tree` (voiture, chambre, foule) et comparer

## Lot 8 : outils paufinés (31/12/2026)
- [x] Image : nouveaux passages, secousse, incrustation, habillage des textes, formes tracées, effets de cadre
- [x] Sous-titres : cinq modèles, import SRT et VTT, correction, relecture, chapitres, export ASS et texte
- [x] Son : réglages par piste, `sfx`, `ponctuer`, `ondes`, `mesurer` ; mixage redevenu reproductible
- [x] Habillage : `rude:habillage/<nom>` et blocs composés de l'infographie
- [x] Montage sans paroles : `reperer`, `monter-musique`, `stabiliser`, `ameliorer`, `accelerer`, fondus d'`assembler`
- [x] Contrôle : conseils de `verifier`, `regarder`, `chronologie`, `historique`, `revenir`, `decaler`, `dupliquer`
- [x] Sorties : qualités et codecs, transparence, `decliner`, `vignette`, `gif`, `extraire`, `apercu --auto`
- [x] Fiabilité et 3D : verrou en file, rythme par blocs, avertissements de `modele3d`, flou et ombres d'`effet`, nouveaux exemples

## Lot 9 : nuit du 31/12/2026 au 01/01/2027
- [x] Icônes dessinées, `rude:habillage/icone`, camembert, classement, comparaison
- [x] Gabarits et thèmes (`rude gabarit`), texte cinétique, démonstration d'écran (`monter-ecran`)
- [x] Voix : pauses, débit, reprise, dialogues, lexique, contrôle par retranscription ; `doubler`
- [x] Musique à la durée exacte (`ajuster-musique`), tempo variable, analyse jugée sur le contenu
- [x] Rushes : redites et faux départs, `assembler --source`, vrais ralentis, Apple Log, deux visages
- [x] Personnages : marche qui avance, gestes prêts et enchaînés, clignement et bouche
- [x] Rendu sur plusieurs fils ; saut dans une vidéo corrigé (`-fps_mode passthrough`)

## À vérifier
- [ ] Voix, dialogues et raccords de musique : jamais écoutés
- [ ] Gestes 3D et visage : jamais vus en mouvement ; pas de geste « s'asseoir »
- [ ] `monter-ecran` : jamais essayé sur une vraie capture
- [ ] Vrai fichier iPhone HDR ou Apple Log : aucun essayé ; courbe Apple Log non comparée au livre blanc ; noir Apple Log à 9/255
- [ ] Gris du rendu à -1 ou -2 niveaux (swscale) : non corrigé, cela changerait les vidéos existantes
- [ ] Accroupi vu de face : les genoux d'un grand personnage se déforment
- [ ] Matières par zone : non faites
- [ ] Modèles articulés avant le 31/12 : à refaire avec `rude articuler`
- [ ] Habillage : la barre de progression n'est pas détectée sur les cartons plein cadre
- [ ] Miniature : le texte mord un peu sur le sujet quand une image portrait est recadrée en horizontal
- [ ] Écoute humaine : bruitages `sfx` et `ponctuer`, filtres, `vitesse`, `hauteur`, son étiré par `accelerer`
- [ ] Export ASS : jamais affiché (le ffmpeg installé n'a pas libass)
- [ ] Passages, filé et glitch : à juger en mouvement par Valentin
- [ ] `stabiliser` : essayé sur une vidéo fabriquée ; aucun gain sur le rush de jet-ski
- [ ] Anciens modèles `*-leger.glb` : à refaire avec `rude alleger` (tangentes)
- [ ] Règle de vérification : l'éprouver sur une vraie génération de chaque type
- [x] `rude articuler` sur d'autres personnages que le renard (le ciré, un grand à longues jambes) ; bras écartés non essayés
- [x] Calage sur la musique au tempo irrégulier : essayé sur des morceaux fabriqués seulement
- [x] `rude rythme` sur un son très long : analyse par blocs (10 min : 439 Mo au lieu de 1,37 Go)
- [ ] Voix françaises : écoute par Valentin (la mesure ne détecte pas un accent léger)
- [ ] Voix imitées de corpus publics : décider si la règle « pas de voix clonée » de `CLAUDE.md` les autorise, avec crédit CC BY
- [ ] Vraie vidéo HDR et vraie vidéo filmée à la verticale (essais fabriqués seulement)
- [ ] Détourage vidéo d'une vraie personne qui bouge
- [ ] Relancer le test des clips (`npm run pipeline -- --clip`) depuis les changements du lot 3
- [ ] `scripts/installer.sh` : corrigé, mais jamais exécuté en entier sur une machine vierge

## Plus tard
- [x] Personnages : clignement des yeux et bouche qui suit la voix
- [x] Suivi du cadre sur deux visages (`assembler --suivre-visage`, géométrie seule)
- [ ] 3D : gros plans plus nets, calcul plus court que 15 à 25 min
- [x] Verrou : servir les demandes dans leur ordre d'arrivée
- [x] Doublage (`rude doubler`) : répliques calées sur les créneaux d'origine
- [ ] Doublage avec recalage du montage
- [ ] Publication, avec accord explicite

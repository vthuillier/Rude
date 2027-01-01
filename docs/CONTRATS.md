# Contrats entre modules

Signatures attendues par `src/cli.ts`. Types dans `src/noyau/types.ts`. Tout échec attendu lève `ErreurRude`.

```ts
// src/rendu/index.ts
rendre(nom, { sortie?, brouillon?, format?, de?, a?, sousTitres?, qualite?: 'brouillon' | 'standard' | 'haute' | 'archive', codec?: 'h264' | 'hevc' | 'prores', transparent?, fils? }): Promise<{ fichier, duree, images, largeur, hauteur, sonAttendu, secondesDeCalcul }>   // fils : choisi selon la durée et la machine
encoderTroncon(montage, troncon, suite)                                    // un tronçon, dans un fil
// src/rendu/fils.ts
nombreDeFils(images), decouper(premiere, derniere, fils), lancerTroncons(troncons): { fini, faites(), arreter() }
// src/rendu/audio.ts : la même règle pour le mixage et le contrôle
sonAttendu(montage): boolean
destination(nom | undefined, demandee | undefined, parDefaut): string      // « medias/, rendus/, soustitres/, analyses/ » : dans le projet ; refuse un média, un original ou un projet.json existant
// src/rendu/scene.ts
new Scene(montage, { transparent? })
instantsAuto(projet: Projet, nombre): number[]                             // milieu de chaque plan, 1 à 60
// src/rendu/exporter.ts
controlerRendu(fichier, attendu, { transparent? })                         // controler, adapté au codec
decliner(nom, formats: string[], { brouillon? }): Promise<{ planche, rendus }>   // rendus : + horsCadre, recadrage, ok, problemes
vignette(nom, { t?: number | 'auto', texte?, style?: 'choc' | 'bandeau' | 'epure', format?, source?, place?: 'gauche' | 'droite' | 'haut' | 'bas', sortie? })   // « auto » : planche de choix ; rend aussi visage?, place?, retires?, avertissement?
cadrer(bl, bh, W, H, visage | null, place?): { image, zone?, place? }      // image décalée pour écarter le visage du texte
calmer(carte, l, h, W, H): { zone, place } | null                          // sans visage : zone la moins saillante
gif(nom, { de, a, largeur?, format?: 'gif' | 'webp' | 'webm' | 'mp4', ips?, sortie? }): Promise<{ fichier, duree, largeur, octets, taille }>
extraire(nom, { source, image?, son?, t?, de?, a? }): Promise<Media>
// src/rendu/habillage.ts ; guide : docs/HABILLAGE.md
preparerHabillage(projet, module, parametres?, ecoute?): Promise<dessiner>   // « rude:habillage/<nom> », reconnu par cheminMedia
catalogue(): { usage, boite, elements: { nom, description, parametres, choix, boite }[] }   // choix.depart : « anime » ou « pose »
boiteHabillage(module, parametres?, { largeur, hauteur }): { g, d, haut, bas } | null   // place occupée, sans dessiner
// src/rendu/icones.ts : tracés maison
dessinerIcone(ctx, nom, { style?: 'trait' | 'plein' | 'tuile', taille, couleur?, accent?, trace? })
chercherIcones(mots): string[], plancheIcones(noms, fichier, style?, colonnes?), catalogueIcones(mots, style?)
// src/rendu/cinetique.ts
motsDuCalque(projet, voix, contexte), paginer(mots), composer(mots, options, L, H), passages(pages, style), dessinerCinetique(ctx, pages, trajet, style, t, L, H, pose?)
// src/rendu/blocs.ts : blocs de l'infographie
enPourcents(valeurs): number[]                                             // entiers de somme 100
BLOCS[type]: { cles, etats?, verifier(e, echec), dimensions(n, theme), dessiner(ctx, n, outils, pose, t) }
apercu(nom, temps: number[], { format?, sortie? }): Promise<{ fichier }>   // 1 temps = 1 image, plusieurs = planche légendée

// src/rendu/anime.ts, importé par `rude/anime` ; réexporte aussi tout anime.js
animer(cibles, (tl, cibles) => void, reglages?): (t: number) => cibles     // secondes ; cibles modifiées sur place
// src/rendu/infographie.ts, importé par `rude/infographie` ; éléments et clés : docs/INFOGRAPHIE.md
infographie(import.meta.url, { theme?, fond?, camera?, derive?, elements }): dessiner   // clé ou type inconnu : ErreurRude dès la construction
quand(import.meta.url, fichier, { origine? }): (terme, { n?, apres?, decalage? }?) => secondes   // fiche de voix ou sous-titres
cascade(elements, { debut?, pas? }): Element[]
// src/rendu/effets.ts
creerEffets(effets, cadre, lut?): (ctx, t) => void                         // tous les effets de cadre
// src/rendu/etalonnage.ts
lutRapide(lut): (pixels) => void
// src/rendu/animation.ts : le seul « hasard » du rendu, reproductible
hasard(a, b?): number                                                      // 0 à 1
tremblement(t, force, frequence?, graine?): { x, y }
// src/rendu/rythme.ts
sonA(rythme, attaques: number[], piste, t): InfosSon                       // t : secondes du montage

// src/generation/atelier.ts
genererImage(nom, { prompt, fichier, format?, qualite?: 'standard' | 'photo-rapide' | 'photo', graine? }): Promise<Media>
retoucherImage(nom, { prompt, images: string[], fichier, graine? }): Promise<Media>
genererClip(nom, { prompt, image?, secondes?, fichier, graine?, format? }): Promise<Media>
detourer(nom, { image, fichier? }): Promise<Media>
etatAtelier(): Promise<{ ok, detail }>

// src/noyau/bibliotheque.ts ; bibliotheque/<nom>/{element.json, fichiers}, hors de git
chercher(termes?: string[]): { nom, genre, description, mots, conseils?, joints, apercu? }[]
ranger(projet, { source, nom, description, mots?, conseils?, apercu?, avec?: string[] }): Element & { dossier }   // ne remplace jamais
prendre(projet, nom): Media & { joints: Record<string, string>, conseils? }   // joints : nom d'origine -> chemin dans le projet

// src/generation/trois_d.ts
modele3d(nom, { image, fichier?, resolution?, qualite?: 'haute' | 'rapide', description?, graine? }): Promise<Media & { avertissements? }>   // .glb ; donner resolution choisit « rapide » ; avertissements aussi dans la fiche
scene3d(nom, { glb?, texte?, script?, duree, mouvement?, ambiance?, fond?, transparent?, largeur?, hauteur?, ips?, fichier?, qualite?: 'rapide' | 'standard' | 'haute', zone?: [haut, bas], gestes?, son?, debut?, parametres?, instants?: number[] }): Promise<Media | { fichier }>   // instants : aperçu PNG ; module de gestes : docs/GESTES.md
alleger(nom, { glb, faces?, texture?, fichier? }): Promise<Media>   // copie légère, détails recuits
articuler(nom, { glb, squelette?, fichier? }): Promise<Media | { fichier, bas, haut }>   // sans squelette : vues graduées

// src/generation/effet.ts ; module attendu : docs/EFFETS.md
effet(nom, { script, duree, transparent?, son?, debut?, parametres?, largeur?, hauteur?, ips?, fichier?, echantillons?, instants?: number[] }): Promise<Media | { fichier }>   // instants : aperçu PNG ; echantillons : 1 à 64
// scene3d accepte aussi visage?, voix? et rend pieds?: { glissement, parcours }
// src/generation/gestes.ts
calculerGestes(nom, { glb?, gestes?, son?, debut?, parametres? }, images, ips): Promise<Gestes>   // gestes : « a.mjs,b.mjs@2 »
mesurerCorps(glb?): Corps                                                  // corps.viser(cote, cible, coude, doigts)
// src/generation/visage.ts
calculerVisage(nom, { visage, voix?, debut? }, images, ips): Promise<VisageAnime>
// src/effet/ombres.ts, donné au module d'effet sous le nom `ombreContact`
ombreContact({ x?, y?, z?, taille?, hauteur?, force?, flou? })

// src/generation/sfx.ts ; guide : docs/SON.md
synthetiser({ type, duree?, intensite?, graine? }): { g, d, duree, pic }
sfx(nom, { type, duree?, intensite?, graine?, fichier? }): Media & { pic }   // pour caler à T : debut = T - pic
ponctuer(nom, { type?, gain?, remplacer? }): { ajoutes, ignores: { calque, raison }[], retires?, sources }   // pistes sfx_<calque> ; habillages compris

// src/generation/son.ts
genererVoix(nom, { texte, voix?, langue?, style?, fichier, graine?, debit?, reprendre?, controle? }): Promise<VoixDite>   // la fiche contient `mots` et `morceaux` ; [pause 0.6] dans le texte
genererDialogue(nom, { texte: fichier, fichier, langue?, enchainement?, debit?, reprendre?, controle? }): Promise<VoixDite>   // chaque mot porte son locuteur
type VoixDite = Media & { avertissements?, reprise?: { repris, redits }, repliques?: { locuteur, debut, fin }[] }
// src/generation/voix.ts : calcul sans modèle (lexique, lectures, pauses, assemblage)
lireLexique(nom), diction(texte, lexique, langue), lirePauses(texte), decouperTexte(texte, anciens?), lireDialogue(contenu), assembler(bouts, hz, avant?), motsPerdus(voulus, entendu), formeEntendue(voulu, entendu, lexique?, langue?)
genererMusique(nom, { prompt, duree, fichier, graine? }): Promise<Media & { finUtile?, avertissements? }>   // finUtile : le son se tait là
genererBruitage(nom, { prompt, duree, fichier, graine? }): Promise<Media & { finUtile?, avertissements? }>
VOIX: Record<string, string>                                                   // nom -> description

// src/langue/index.ts
transcrire(nom, { source, langue?, fichier? }): Promise<{ fichier, segments, ancien? }>   // ancien : copie de la version remplacée
sousTitrerProjet(nom): Promise<{ fichier, segments, ancien? }>     // depuis le calage des voix, sans retranscrire
traduire(nom, { vers, source?, textes?: string[] }): Promise<{ fichier, segments, ancien? }>
exporter(nom, { source, format: 'srt' | 'vtt' | 'ass' | 'txt' }): Promise<{ fichier }>
importerSousTitres(nom, { fichier, langue? }): Promise<{ fichier, segments, ancien? }>
corriger(nom, { source, remplacer?: string[], decaler? }): Promise<{ fichier, ancien, remplacements, introuvables, decalage? }>
chapitres(nom, { titres, source? }): Promise<{ fichier, texte }>
relire(nom, { source? }): Promise<{ ok, fichier, voixComparee, problemes, avertissements }>
// src/langue/whisper.ts
ecouter(source, langue?, { sansVerrou? }): Promise<{ langue, mots }>       // sansVerrou : la génération le tient déjà
// src/langue/doubler.ts
doubler(nom, { vers, textes?: string[], voix?, projet? }): Promise<{ projet, dossier, langue, voix, ok, sousTitres, repliques, avertissements?, aVerifier }>

// src/capture/obs.ts
configurerObs(), etatObs(), demarrerCapture(), arreterCapture(nom, fichier): Promise<Media>

// src/controle/docteur.ts
docteur(): Promise<{ ok, points: { nom, ok, detail, aide? }[] }>
// src/controle/controle.ts
controler(fichier, attendu?): Promise<{ ok, mesures, problemes: string[], avertissements: string[] }>   // attendu.extrait : --de, --a ; les avertissements ne refusent pas
// src/controle/verifier.ts : conseille sans bloquer
verifier(nom): Promise<{ ok, duree, calques, sons, conseils: string[] }>
// src/controle/regarder.ts
regarder(fichierOuProjet, { source?, nombre?, de?, a?, t?: number[], coupes?, sortie? })   // rend aussi fichiers? (plusieurs planches) et note?
// src/noyau/historique.ts ; <projet>/.historique, 50 versions au plus
instantaner(dossier), historique(dossier), revenir(dossier, n)
// src/noyau/chronologie.ts
chronologie(nom, { sortie? }): Promise<{ fichier, texte, duree, lignes }>
decaler(nom, { aPartir, de, groupe? }): { deplaces, ids, duree, avertissements? }
dupliquer(nom, { vers, format? }): { projet, dossier, avertissements? }

// src/montage/ : partir de ce que Valentin fournit
importer(nom, fichiers: string[]): Promise<(Media & { genre: 'video' | 'son' | 'image', original: string, ralentiPossible? })[]>
imagesOriginales(nom, media, image, travail): Promise<{ chemin, ips } | null>   // reprises dans originaux/ par accelerer et ralentir
analyser(nom, { source, langue?, contexte? }): Promise<{ analyse: string, texte: string, resume, ecartsTexte?: { manquants, ajoutes, changes } }>   // contexte : noms propres ; ecartsTexte : voix générée seulement
derusher(nom, { source, rythme?: 'naturel' | 'serre' }): Promise<{ plan: string, garde, retire, passages }>
assembler(nom, { plan, debut?, zooms?: boolean, suivreVisage?: boolean, transitions?: string, remplacer?: boolean, source?: string }): Promise<{ calques, sons, duree }>   // transitions : « fondu:0.2 »
nettoyerSon(nom, { source, force?: 'leger' | 'fort', fichier? }): Promise<Media & { conseil? }>
synchroniser(nom, { video, audio, fichier? }): Promise<Media & { decalage, confiance }>
analyserRythme(nom, source): Promise<{ fichier, tempo, temps, duree, reutilise }>   // src/montage/rythme.ts ; temps = nombre de temps
lireRythme(nom, source): Rythme                         // lève ErreurRude si l'analyse est absente ou périmée
// guide : docs/MONTAGE-AUTO.md
reperer(nom, { source, nombre?, duree? })                                  // analyses/<média>.moments.json et planche
monterMusique(nom, { musique, sources: string[], duree?, rythme?: 'calme' | 'normal' | 'nerveux', depart?, remplacer? })   // ids mm_
stabiliser(nom, { source, force?: 'leger' | 'fort', fichier? }): Promise<Media & { secousseAvant, secousseApres }>
ameliorer(nom, { source, bruit?: 'leger' | 'fort', nettete?, ips?, fichier? }): Promise<Media>
accelerer(nom, { source, cles: string, son?: 'etirer' | 'couper', fichier? }): Promise<Media & { avertissements? }>
// src/montage/ajuster-musique.ts
ajusterMusique(nom, { source, duree, fichier? }): Promise<{ source, chemin, duree, fin: 'vraie' | 'fondu', coupeAuDebut, tempo, raccords, avertissements?, note }>
// src/montage/gabarits.ts ; guide : docs/GABARITS.md
gabarit(nom, { type, contenu, format?, remplacer? }): Promise<{ projet, type, format, duree, calques, sons, conseils, avertissements?, suite }>
listeGabarits(), ajuster(texte, regle, format), phrases(mots), caler(mots, parties)
// src/montage/themes.ts
THEMES, contraste(a, b), lisibleSur(couleur, fonds, seuil?), surCouleur(fond), derriere(style, fonds, accent)
// src/montage/ecran.ts ; guide : docs/ECRAN.md
analyserEcran(fichier, source): Promise<AnalyseEcran>
monterEcran(nom, { source, visage?, zoom?, tempsMorts?: 'couper' | 'accelerer' | 'garder', ondes?, fond? })   // calques ec_<média>_…
// src/montage/ondes.ts
ondes(nom, { source, de?, a? })                                            // image de la forme d'onde
mesurer(nom, { source })                                                   // volume, crete, plage, bruit, silences, conseils
// src/montage/visages.ts
visages(chemin): Promise<Analyse['visages']>            // natif/visages.swift
cadreVisage(visages, { depart, duree, source: {largeur,hauteur}, cadre: {largeur,hauteur}, zoom? }): CleCadre[]
// src/generation/detourage-video.ts
detourerVideo(nom, { source, depart?, duree?, fichier? }): Promise<Media>   // natif/personne.swift, .mov avec transparence

// <cache>/verrou.json (src/noyau/verrou.ts)
{ pid, tache, depart, depuis }   // depart : démarrage du processus (ps) ; depuis : prise du verrou, en ms

type Media = { source: string /* relatif au projet */, chemin: string, duree?, largeur?, hauteur? }
```

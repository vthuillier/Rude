# Contrats entre modules

Signatures attendues par `src/cli.ts`. Types dans `src/noyau/types.ts`. Tout échec attendu lève `ErreurRude`.

```ts
// src/rendu/index.ts
rendre(nom, { sortie?, brouillon?, format?, de?, a? }): Promise<{ fichier, duree, images, largeur, hauteur, secondesDeCalcul }>
apercu(nom, temps: number[], { format?, sortie? }): Promise<{ fichier }>   // 1 temps = 1 image, plusieurs = planche légendée

// src/rendu/anime.ts, importé par `rude/anime` ; réexporte aussi tout anime.js
animer(cibles, (tl, cibles) => void, reglages?): (t: number) => cibles     // secondes ; cibles modifiées sur place
// src/rendu/infographie.ts, importé par `rude/infographie` ; éléments et clés : docs/INFOGRAPHIE.md
infographie(import.meta.url, { theme?, fond?, camera?, derive?, elements }): dessiner   // clé ou type inconnu : ErreurRude dès la construction
quand(import.meta.url, fichier, { origine? }): (terme, { n?, apres?, decalage? }?) => secondes   // fiche de voix ou sous-titres
cascade(elements, { debut?, pas? }): Element[]
// src/rendu/effets.ts
creerEffets(effets, cadre): (ctx, t) => void                               // bloom, puis vignette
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
modele3d(nom, { image, fichier?, resolution?, qualite?: 'haute' | 'rapide', description?, graine? }): Promise<Media>   // .glb ; donner resolution choisit « rapide »
scene3d(nom, { glb?, texte?, script?, duree, mouvement?, ambiance?, fond?, transparent?, largeur?, hauteur?, ips?, fichier?, qualite?: 'rapide' | 'standard' | 'haute', zone?: [haut, bas], gestes?, son?, debut?, parametres?, instants?: number[] }): Promise<Media | { fichier }>   // instants : aperçu PNG ; module de gestes : docs/GESTES.md
alleger(nom, { glb, faces?, texture?, fichier? }): Promise<Media>   // copie légère, détails recuits
articuler(nom, { glb, squelette?, fichier? }): Promise<Media | { fichier, bas, haut }>   // sans squelette : vues graduées

// src/generation/effet.ts ; module attendu : docs/EFFETS.md
effet(nom, { script, duree, transparent?, son?, debut?, parametres?, largeur?, hauteur?, ips?, fichier?, instants?: number[] }): Promise<Media | { fichier }>   // instants : aperçu PNG

// src/generation/son.ts
genererVoix(nom, { texte, voix?, langue?, style?, fichier, graine? }): Promise<Media>   // la fiche contient `mots`
genererMusique(nom, { prompt, duree, fichier, graine? }): Promise<Media>
genererBruitage(nom, { prompt, duree, fichier, graine? }): Promise<Media>
VOIX: Record<string, string>                                                   // nom -> description

// src/langue/index.ts
transcrire(nom, { source, langue?, fichier? }): Promise<{ fichier, segments }>
sousTitrerProjet(nom): Promise<{ fichier, segments }>     // depuis le calage des voix, sans retranscrire
traduire(nom, { vers, source?, textes?: string[] }): Promise<{ fichier, segments }>
exporter(nom, { source, format: 'srt' | 'vtt' }): Promise<{ fichier }>

// src/capture/obs.ts
configurerObs(), etatObs(), demarrerCapture(), arreterCapture(nom, fichier): Promise<Media>

// src/controle/docteur.ts
docteur(): Promise<{ ok, points: { nom, ok, detail, aide? }[] }>
// src/controle/controle.ts
controler(fichier, attendu?): Promise<{ ok, mesures, problemes: string[] }>

// src/montage/ : partir de ce que Valentin fournit
importer(nom, fichiers: string[]): Promise<(Media & { genre: 'video' | 'son' | 'image', original: string })[]>
analyser(nom, { source, langue?, contexte? }): Promise<{ analyse: string, texte: string, resume }>   // contexte : noms propres à reconnaître
derusher(nom, { source, rythme?: 'naturel' | 'serre' }): Promise<{ plan: string, garde, retire, passages }>
assembler(nom, { plan, debut?, zooms?: boolean, suivreVisage?: boolean, remplacer?: boolean }): Promise<{ calques, sons, duree }>
nettoyerSon(nom, { source, force?: 'leger' | 'fort', fichier? }): Promise<Media>
synchroniser(nom, { video, audio, fichier? }): Promise<Media & { decalage, confiance }>
analyserRythme(nom, source): Promise<{ fichier, tempo, temps, duree, reutilise }>   // src/montage/rythme.ts ; temps = nombre de temps
lireRythme(nom, source): Rythme                         // lève ErreurRude si l'analyse est absente ou périmée
// src/montage/visages.ts
visages(chemin): Promise<Analyse['visages']>            // natif/visages.swift
cadreVisage(visages, { depart, duree, source: {largeur,hauteur}, cadre: {largeur,hauteur}, zoom? }): CleCadre[]
// src/generation/detourage-video.ts
detourerVideo(nom, { source, depart?, duree?, fichier? }): Promise<Media>   // natif/personne.swift, .mov avec transparence

type Media = { source: string /* relatif au projet */, chemin: string, duree?, largeur?, hauteur? }
```

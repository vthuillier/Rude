// Commande `rude`. Résultat en JSON sur stdout, progression sur stderr, code 1 en cas d'échec.
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ErreurRude, messageDe } from './noyau/erreurs.ts';
import { instantaner } from './noyau/historique.ts';
import * as projets from './noyau/projet.ts';

type Valeurs = Record<string, string | boolean | string[] | undefined>;

interface Commande {
  usage: string;
  aide: string;
  /** Nombre d'arguments obligatoires. */
  args: number;
  options?: ParseArgsOptionsConfig;
  faire: (args: string[], o: Valeurs) => Promise<unknown>;
}

const T = { type: 'string' } as const;
const B = { type: 'boolean' } as const;

const texte = (o: Valeurs, cle: string) => (typeof o[cle] === 'string' ? (o[cle] as string) : undefined);
function requis(o: Valeurs, cle: string): string {
  const v = texte(o, cle);
  if (!v) throw new ErreurRude(`Option --${cle} obligatoire`);
  return v;
}
function nombre(o: Valeurs, cle: string): number | undefined {
  const v = texte(o, cle);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (v.trim() === '' || !Number.isFinite(n)) throw new ErreurRude(`--${cle} : nombre attendu, reçu « ${v} »`);
  return n;
}
function nombreRequis(o: Valeurs, cle: string): number {
  requis(o, cle);
  return nombre(o, cle)!;
}
/** Retire les options absentes, pour laisser jouer les valeurs par défaut des modules. */
function parametresDe(o: Valeurs): Record<string, unknown> | undefined {
  const brut = texte(o, 'parametres');
  if (brut === undefined) return undefined;
  let lu: unknown;
  try { lu = JSON.parse(brut); } catch { /* refusé juste après */ }
  if (typeof lu !== 'object' || lu === null || Array.isArray(lu)) throw new ErreurRude('--parametres attend un objet JSON', 'Exemple : --parametres \'{"mot":"OK"}\'');
  return lu as Record<string, unknown>;
}
const sansVide = <O extends object>(o: O) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as { [K in keyof O]: Exclude<O[K], undefined> };

const COMMANDES: Record<string, Commande> = {
  docteur: {
    usage: 'docteur', aide: 'Ce qui marche et ce qui manque sur la machine', args: 0,
    faire: async () => (await import('./controle/docteur.ts')).docteur(),
  },
  nouveau: {
    usage: 'nouveau <projet> --titre "…" [--format short|youtube|carre|portrait] [--langue fr]', aide: 'Crée un projet', args: 1,
    options: { titre: T, format: T, langue: T },
    faire: async ([nom], o) => ({ dossier: projets.dossierDe(nom!), projet: projets.creerProjet(nom!, texte(o, 'titre') ?? nom!, texte(o, 'format') ?? 'short', texte(o, 'langue')) }),
  },
  projets: { usage: 'projets', aide: 'Liste les projets', args: 0, faire: async () => projets.listerProjets() },
  bibliotheque: {
    usage: 'bibliotheque [mots…]', aide: 'Éléments réutilisables (modèles 3D, images, sons, vidéos, code) ; avec des mots : recherche', args: 0,
    faire: async (mots) => (await import('./noyau/bibliotheque.ts')).chercher(mots),
  },
  ranger: {
    usage: 'ranger <projet> --source medias/a.glb --nom nom --description "…" [--mots a,b] [--conseils "…"] [--apercu rendus/a.png] [--avec squelette.json]…', aide: 'Copie un élément validé dans la bibliothèque ; --avec : fichiers qui l’accompagnent', args: 1,
    options: { source: T, nom: T, description: T, mots: T, conseils: T, apercu: T, avec: { type: 'string', multiple: true } },
    faire: async ([nom], o) => (await import('./noyau/bibliotheque.ts')).ranger(nom!, sansVide({
      source: requis(o, 'source'), nom: requis(o, 'nom'), description: requis(o, 'description'), conseils: texte(o, 'conseils'), apercu: texte(o, 'apercu'),
      mots: texte(o, 'mots')?.split(',').map((m) => m.trim()).filter(Boolean), avec: o.avec as string[] | undefined,
    })),
  },
  prendre: {
    usage: 'prendre <projet> <élément>', aide: 'Copie un élément de la bibliothèque dans medias/ du projet', args: 2,
    faire: async ([nom, element]) => (await import('./noyau/bibliotheque.ts')).prendre(nom!, element!),
  },
  habillage: {
    usage: 'habillage [--liste]', aide: 'Éléments prêts à poser (titres, bandeaux, compteurs, fonds…) : noms et paramètres', args: 0,
    options: { liste: B },
    faire: async () => (await import('./rendu/habillage.ts')).catalogue(),
  },
  icones: {
    usage: 'icones [mots…] [--style trait|plein|tuile]', aide: 'Icônes dessinées (sans générer d’image) : noms par mots et planche à regarder', args: 0,
    options: { style: { type: 'string' } },
    faire: async (mots, o) => (await import('./rendu/icones.ts')).catalogueIcones(mots, o['style'] as string | undefined),
  },
  gabarit: {
    usage: 'gabarit <projet> --type <nom> --contenu contenu.json [--format short|youtube|carre] [--remplacer] | gabarit --liste', aide: 'Écrit un projet.json complet à partir d’un contenu court (classement, citation, avant-apres, audiogramme, diaporama, annonce)', args: 0,
    options: { type: T, contenu: T, format: T, remplacer: B, liste: B },
    faire: async ([nom], o) => {
      const g = await import('./montage/gabarits.ts');
      if (o.liste) return g.listeGabarits();
      if (!nom) throw new ErreurRude('Projet manquant', 'rude gabarit --liste');
      return g.gabarit(nom, sansVide({ type: requis(o, 'type'), contenu: requis(o, 'contenu'), format: texte(o, 'format'), remplacer: o.remplacer === true }));
    },
  },
  verifier: {
    usage: 'verifier <projet>', aide: 'Vérifie projet.json et les médias ; « conseils » : ce qui se verrait de travers au rendu', args: 1,
    faire: async ([nom]) => {
      instantaner(projets.dossierDe(nom!));
      return (await import('./controle/verifier.ts')).verifier(nom!);
    },
  },
  regarder: {
    usage: 'regarder <fichier vidéo | projet> [--source medias/a.mov] [--nombre 12] [--de 3 --a 8] [--t 1,2,3] [--coupes]', aide: 'Planche d’une vidéo existante (rush, clip, dernier rendu) ; --coupes : avant et après chaque changement de plan', args: 1,
    options: { source: T, nombre: T, de: T, a: T, t: T, coupes: B, sortie: T },
    faire: async ([quoi], o) => (await import('./controle/regarder.ts')).regarder(quoi!, sansVide({
      source: texte(o, 'source'), nombre: nombre(o, 'nombre'), de: nombre(o, 'de'), a: nombre(o, 'a'), t: texte(o, 't')?.split(',').map(Number), coupes: o.coupes === true ? true : undefined, sortie: texte(o, 'sortie'),
    })),
  },
  chronologie: {
    usage: 'chronologie <projet>', aide: 'La ligne de temps en image (rendus/<projet>-chronologie.png) et en texte', args: 1,
    faire: async ([nom]) => (await import('./noyau/chronologie.ts')).chronologie(nom!),
  },
  historique: {
    usage: 'historique <projet>', aide: 'Versions gardées de projet.json, avec ce qui a changé', args: 1,
    faire: async ([nom]) => (await import('./noyau/historique.ts')).historique(projets.dossierDe(nom!)),
  },
  revenir: {
    usage: 'revenir <projet> --version n', aide: 'Restaure une version de projet.json (l’actuelle est gardée)', args: 1,
    options: { version: T },
    faire: async ([nom], o) => (await import('./noyau/historique.ts')).revenir(projets.dossierDe(nom!), nombreRequis(o, 'version')),
  },
  decaler: {
    usage: 'decaler <projet> --a-partir 12.5 --de 1.2 [--groupe prefixe_]', aide: 'Insère (ou retire, --de=-1.2) du temps : déplace calques et sons qui commencent après un instant', args: 1,
    options: { 'a-partir': T, de: T, groupe: T },
    faire: async ([nom], o) => (await import('./noyau/chronologie.ts')).decaler(nom!, sansVide({ aPartir: nombreRequis(o, 'a-partir'), de: nombreRequis(o, 'de'), groupe: texte(o, 'groupe') })),
  },
  dupliquer: {
    usage: 'dupliquer <projet> --vers <nouveau> [--format youtube]', aide: 'Copie un projet pour une variante', args: 1,
    options: { vers: T, format: T },
    faire: async ([nom], o) => (await import('./noyau/chronologie.ts')).dupliquer(nom!, sansVide({ vers: requis(o, 'vers'), format: texte(o, 'format') })),
  },
  image: {
    usage: 'image <projet> --prompt "…" --fichier nom [--format …] [--qualite standard|photo-rapide|photo] [--graine n]', aide: 'Génère une image (prompt en anglais conseillé)', args: 1,
    options: { prompt: T, fichier: T, format: T, qualite: T, graine: T },
    faire: async ([nom], o) => {
      const qualite = texte(o, 'qualite');
      if (qualite && !['standard', 'photo-rapide', 'photo'].includes(qualite)) throw new ErreurRude('--qualite : standard, photo-rapide ou photo');
      return (await import('./generation/atelier.ts')).genererImage(nom!, sansVide({ prompt: requis(o, 'prompt'), fichier: requis(o, 'fichier'), format: texte(o, 'format'), qualite: qualite as 'standard' | undefined, graine: nombre(o, 'graine') }));
    },
  },
  retoucher: {
    usage: 'retoucher <projet> --prompt "…" --image medias/a.png [--image medias/ref.png] --fichier nom', aide: 'Modifie une image ; les suivantes servent de références', args: 1,
    options: { prompt: T, image: { type: 'string', multiple: true }, fichier: T, graine: T },
    faire: async ([nom], o) => {
      const images = (o.image as string[] | undefined) ?? [];
      if (!images.length) throw new ErreurRude('Option --image obligatoire');
      return (await import('./generation/atelier.ts')).retoucherImage(nom!, sansVide({ prompt: requis(o, 'prompt'), images, fichier: requis(o, 'fichier'), graine: nombre(o, 'graine') }));
    },
  },
  detourer: {
    usage: 'detourer <projet> --image medias/a.png [--fichier nom]', aide: 'Retire le fond d’une image', args: 1,
    options: { image: T, fichier: T },
    faire: async ([nom], o) => (await import('./generation/atelier.ts')).detourer(nom!, sansVide({ image: requis(o, 'image'), fichier: texte(o, 'fichier') })),
  },
  visages: {
    usage: 'visages <projet> --source medias/a.mp4', aide: 'Visage principal d’une vidéo, environ 5 mesures par seconde', args: 1,
    options: { source: T },
    faire: async ([nom], o) => (await import('./montage/visages.ts')).visages(projets.cheminMedia(nom!, requis(o, 'source'))),
  },
  'detourer-video': {
    usage: 'detourer-video <projet> --source medias/a.mp4 [--depart 3 --duree 5] [--fichier nom]', aide: 'Isole la personne d’une vidéo (.mov transparent, son conservé)', args: 1,
    options: { source: T, depart: T, duree: T, fichier: T },
    faire: async ([nom], o) => (await import('./generation/detourage-video.ts')).detourerVideo(nom!, sansVide({ source: requis(o, 'source'), depart: nombre(o, 'depart'), duree: nombre(o, 'duree'), fichier: texte(o, 'fichier') })),
  },
  clip: {
    usage: 'clip <projet> --prompt "…" --fichier nom [--image medias/a.png] [--secondes 2]', aide: 'Génère un clip vidéo (plusieurs minutes de calcul)', args: 1,
    options: { prompt: T, fichier: T, image: T, secondes: T, format: T, graine: T },
    faire: async ([nom], o) => (await import('./generation/atelier.ts')).genererClip(nom!, sansVide({ prompt: requis(o, 'prompt'), fichier: requis(o, 'fichier'), image: texte(o, 'image'), secondes: nombre(o, 'secondes'), format: texte(o, 'format'), graine: nombre(o, 'graine') })),
  },
  ralentir: {
    usage: 'ralentir <projet> --source medias/clip.mp4 [--vitesse 0.6] [--fichier nom]', aide: 'Ralenti fluide d’un clip, ou simple passage à la cadence du projet', args: 1,
    options: { source: T, vitesse: T, fichier: T },
    faire: async ([nom], o) => (await import('./generation/ralenti.ts')).ralentir(nom!, sansVide({ source: requis(o, 'source'), vitesse: nombre(o, 'vitesse'), fichier: texte(o, 'fichier') })),
  },
  modele3d: {
    usage: 'modele3d <projet> --image medias/a.png [--fichier nom] [--description "a vintage camera"] [--graine 42] [--qualite haute|rapide] [--resolution 256]', aide: 'Transforme une image en modèle 3D texturé (.glb) ; « rapide » : ébauche en 15 s', args: 1,
    options: { image: T, fichier: T, resolution: T, qualite: T, description: T, graine: T },
    faire: async ([nom], o) => {
      type Demande = Parameters<typeof import('./generation/trois_d.ts').modele3d>[1];
      const demande = sansVide({
        image: requis(o, 'image'), fichier: texte(o, 'fichier'), resolution: nombre(o, 'resolution'), qualite: texte(o, 'qualite'), description: texte(o, 'description'), graine: nombre(o, 'graine'),
      });
      return (await import('./generation/trois_d.ts')).modele3d(nom!, demande as Demande);
    },
  },
  alleger: {
    usage: 'alleger <projet> --glb medias/a.glb [--faces 8000] [--texture 1024] [--fichier nom]', aide: 'Copie légère d’un modèle 3D, à afficher en grand nombre ou de loin dans `effet`', args: 1,
    options: { glb: T, faces: T, texture: T, fichier: T },
    faire: async ([nom], o) => (await import('./generation/trois_d.ts')).alleger(nom!, sansVide({ glb: requis(o, 'glb'), faces: nombre(o, 'faces'), texture: nombre(o, 'texture'), fichier: texte(o, 'fichier') })),
  },
  articuler: {
    usage: 'articuler <projet> --glb medias/a.glb [--squelette squelette.json] [--fichier nom]', aide: 'Donne un squelette à un modèle 3D ; sans --squelette : vues graduées pour placer les os', args: 1,
    options: { glb: T, squelette: T, fichier: T },
    faire: async ([nom], o) => (await import('./generation/trois_d.ts')).articuler(nom!, sansVide({ glb: requis(o, 'glb'), squelette: texte(o, 'squelette'), fichier: texte(o, 'fichier') })),
  },
  scene3d: {
    usage: 'scene3d <projet> (--glb medias/a.glb | --texte "…" | --script s.py) --duree 4 [--mouvement …] [--ambiance …] [--fond #…] [--transparent] [--qualite rapide|standard|haute] [--zone 0.25,0.78] [--gestes danse.mjs [--son <id de piste> --debut 3.5] [--parametres \'{…}\']] [--visage visage.json [--voix medias/voix.wav]] [--t 0,1,2]', aide: 'Rend une scène 3D animée avec Blender ; --gestes anime un modèle articulé ; --t : aperçu de ces instants', args: 1,
    options: { glb: T, texte: T, script: T, duree: T, mouvement: T, ambiance: T, fond: T, transparent: B, largeur: T, hauteur: T, ips: T, fichier: T, qualite: T, zone: T, gestes: T, son: T, debut: T, parametres: T, t: T, visage: T, voix: T },
    faire: async ([nom], o) => {
      type Demande = Parameters<typeof import('./generation/trois_d.ts').scene3d>[1] & { instants?: number[] };
      const demande = sansVide({
        glb: texte(o, 'glb'), texte: texte(o, 'texte'), script: texte(o, 'script'), duree: nombreRequis(o, 'duree'), mouvement: texte(o, 'mouvement'), ambiance: texte(o, 'ambiance'),
        fond: texte(o, 'fond'), transparent: o.transparent === true ? true : undefined, largeur: nombre(o, 'largeur'), hauteur: nombre(o, 'hauteur'), ips: nombre(o, 'ips'), fichier: texte(o, 'fichier'),
        qualite: texte(o, 'qualite'), zone: texte(o, 'zone')?.split(',').map(Number),
        gestes: texte(o, 'gestes'), visage: texte(o, 'visage'), voix: texte(o, 'voix'), son: texte(o, 'son'), debut: nombre(o, 'debut'), parametres: parametresDe(o), instants: texte(o, 't')?.split(',').map(Number),
      });
      return (await import('./generation/trois_d.ts')).scene3d(nom!, demande as Demande);
    },
  },
  effet: {
    usage: 'effet <projet> --script effet.mjs --duree 4 [--transparent] [--son <id de piste> --debut 3.5] [--parametres \'{"mot":"OK"}\'] [--fichier nom] [--echantillons 32] [--t 0,1,2]', aide: 'Particules, shaders et fonds animés avec three.js ; --echantillons : flou de mouvement ; --t : aperçu de ces instants', args: 1,
    options: { script: T, duree: T, transparent: B, son: T, debut: T, parametres: T, fichier: T, largeur: T, hauteur: T, ips: T, t: T, echantillons: T },
    faire: async ([nom], o) => (await import('./generation/effet.ts')).effet(nom!, sansVide({
      script: requis(o, 'script'), duree: nombreRequis(o, 'duree'), transparent: o.transparent === true ? true : undefined, son: texte(o, 'son'), debut: nombre(o, 'debut'),
      parametres: parametresDe(o), fichier: texte(o, 'fichier'), largeur: nombre(o, 'largeur'), hauteur: nombre(o, 'hauteur'), ips: nombre(o, 'ips'),
      instants: texte(o, 't')?.split(',').map(Number), echantillons: nombre(o, 'echantillons'),
    })),
  },
  voix: {
    usage: 'voix <projet> --texte "… [pause 0.6] …" --fichier nom [--voix …] [--langue fr] [--style "…"] [--debit 0.9] [--reprendre medias/voix.wav] [--sans-controle]', aide: 'Voix off avec calage au mot, relue à l’écoute ; `rude voix --liste` montre les voix', args: 0,
    options: { texte: T, fichier: T, voix: T, langue: T, style: T, graine: T, liste: B, debit: T, reprendre: T, 'sans-controle': B },
    faire: async ([nom], o) => {
      const son = await import('./generation/son.ts');
      if (o.liste) return son.VOIX;
      if (!nom) throw new ErreurRude('Projet manquant');
      return son.genererVoix(nom, sansVide({ texte: requis(o, 'texte'), fichier: requis(o, 'fichier'), voix: texte(o, 'voix'), langue: texte(o, 'langue'), style: texte(o, 'style'), graine: nombre(o, 'graine'), debit: nombre(o, 'debit'), reprendre: texte(o, 'reprendre'), controle: o['sans-controle'] ? false : undefined }));
    },
  },
  dialogue: {
    usage: 'dialogue <projet> --texte dialogue.txt|json --fichier nom [--langue fr] [--enchainement 0.25] [--debit 0.9] [--reprendre medias/d.wav] [--sans-controle]', aide: 'Plusieurs voix en un seul son, une réplique « voix: texte » par ligne ; chaque mot porte son locuteur', args: 1,
    options: { texte: T, fichier: T, langue: T, graine: T, debit: T, reprendre: T, enchainement: T, 'sans-controle': B },
    faire: async ([nom], o) => (await import('./generation/son.ts')).genererDialogue(nom!, sansVide({ texte: requis(o, 'texte'), fichier: requis(o, 'fichier'), langue: texte(o, 'langue'), graine: nombre(o, 'graine'), debit: nombre(o, 'debit'), reprendre: texte(o, 'reprendre'), enchainement: nombre(o, 'enchainement'), controle: o['sans-controle'] ? false : undefined })),
  },
  musique: {
    usage: 'musique <projet> --prompt "…" --duree 30 --fichier nom [--graine n]', aide: 'Musique (prompt en anglais)', args: 1,
    options: { prompt: T, duree: T, fichier: T, graine: T },
    faire: async ([nom], o) => (await import('./generation/son.ts')).genererMusique(nom!, sansVide({ prompt: requis(o, 'prompt'), duree: nombreRequis(o, 'duree'), fichier: requis(o, 'fichier'), graine: nombre(o, 'graine') })),
  },
  bruitage: {
    usage: 'bruitage <projet> --prompt "…" --duree 4 --fichier nom [--graine n]', aide: 'Bruitage ou ambiance (prompt en anglais)', args: 1,
    options: { prompt: T, duree: T, fichier: T, graine: T },
    faire: async ([nom], o) => (await import('./generation/son.ts')).genererBruitage(nom!, sansVide({ prompt: requis(o, 'prompt'), duree: nombreRequis(o, 'duree'), fichier: requis(o, 'fichier'), graine: nombre(o, 'graine') })),
  },
  sfx: {
    usage: 'sfx <projet> --type whoosh [--duree 0.6] [--intensite 0.6] [--graine n] [--fichier nom] | sfx --liste', aide: 'Bruitage de montage par synthèse, instantané ; --liste montre les types', args: 0,
    options: { type: T, duree: T, intensite: T, graine: T, fichier: T, liste: B },
    faire: async ([nom], o) => {
      const s = await import('./generation/sfx.ts');
      if (o.liste) return s.SFX;
      if (!nom) throw new ErreurRude('Projet manquant');
      return s.sfx(nom, sansVide({ type: requis(o, 'type'), duree: nombre(o, 'duree'), intensite: nombre(o, 'intensite'), graine: nombre(o, 'graine'), fichier: texte(o, 'fichier') }));
    },
  },
  ponctuer: {
    usage: 'ponctuer <projet> [--type whoosh] [--gain -14] [--remplacer]', aide: 'Cale sur chaque entrée animée un bruitage qui lui va (pistes sfx_…) ; --type : le même genre partout ; --remplacer les refait', args: 1,
    options: { type: T, gain: T, remplacer: B },
    faire: async ([nom], o) => (await import('./generation/sfx.ts')).ponctuer(nom!, sansVide({ type: texte(o, 'type'), gain: nombre(o, 'gain'), remplacer: o.remplacer === true })),
  },
  ondes: {
    usage: 'ondes <projet> --source medias/a.wav [--de 0 --a 10]', aide: 'Image de la forme d’onde graduée, avec les mots et les temps connus : pour voir où couper', args: 1,
    options: { source: T, de: T, a: T },
    faire: async ([nom], o) => (await import('./montage/ondes.ts')).ondes(nom!, sansVide({ source: requis(o, 'source'), de: nombre(o, 'de'), a: nombre(o, 'a') })),
  },
  mesurer: {
    usage: 'mesurer <projet> --source medias/a.wav', aide: 'Volume, crête, plage, bruit de fond et silences d’un son, avec un conseil par problème', args: 1,
    options: { source: T },
    faire: async ([nom], o) => (await import('./montage/ondes.ts')).mesurer(nom!, { source: requis(o, 'source') }),
  },
  importer: {
    usage: 'importer <projet> <fichier…>', aide: 'Importe vidéos, sons ou photos (les originaux ne sont jamais modifiés)', args: 2,
    faire: async ([nom, ...fichiers]) => (await import('./montage/index.ts')).importer(nom!, fichiers),
  },
  analyser: {
    usage: 'analyser <projet> --source medias/rush.mov [--langue fr] [--contexte "noms propres…"]', aide: 'Paroles, silences, hésitations, plans, visages : analyses/<média>.txt à lire', args: 1,
    options: { source: T, langue: T, contexte: T },
    faire: async ([nom], o) => (await import('./montage/index.ts')).analyser(nom!, sansVide({ source: requis(o, 'source'), langue: texte(o, 'langue'), contexte: texte(o, 'contexte') })),
  },
  derusher: {
    usage: 'derusher <projet> --source medias/rush.mov [--rythme naturel|serre]', aide: 'Propose un plan de coupe (montages/<média>.json) à relire et corriger', args: 1,
    options: { source: T, rythme: T },
    faire: async ([nom], o) => (await import('./montage/index.ts')).derusher(nom!, sansVide({ source: requis(o, 'source'), rythme: texte(o, 'rythme') as 'naturel' | 'serre' | undefined })),
  },
  assembler: {
    usage: 'assembler <projet> --plan montages/rush.json [--debut 0] [--zooms] [--suivre-visage] [--transitions fondu:0.2] [--remplacer] [--source medias/rush-nettoye.mov]', aide: 'Pose le plan de coupe dans projet.json', args: 1,
    options: { plan: T, debut: T, zooms: B, 'suivre-visage': B, transitions: T, remplacer: B, source: T },
    faire: async ([nom], o) => (await import('./montage/index.ts')).assembler(nom!, sansVide({ plan: requis(o, 'plan'), debut: nombre(o, 'debut'), zooms: o.zooms === true, suivreVisage: o['suivre-visage'] === true, transitions: texte(o, 'transitions'), remplacer: o.remplacer === true, source: texte(o, 'source') })),
  },
  nettoyer: {
    usage: 'nettoyer <projet> --source medias/rush.mov [--force leger|fort] [--fichier nom]', aide: 'Débruite et met en valeur la voix, sans toucher à l’image', args: 1,
    options: { source: T, force: T, fichier: T },
    faire: async ([nom], o) => (await import('./montage/index.ts')).nettoyerSon(nom!, sansVide({ source: requis(o, 'source'), force: texte(o, 'force') as 'leger' | 'fort' | undefined, fichier: texte(o, 'fichier') })),
  },
  synchroniser: {
    usage: 'synchroniser <projet> --video medias/rush.mov --audio medias/micro.wav [--fichier nom]', aide: 'Recale un son enregistré à part sur la vidéo', args: 1,
    options: { video: T, audio: T, fichier: T },
    faire: async ([nom], o) => (await import('./montage/index.ts')).synchroniser(nom!, sansVide({ video: requis(o, 'video'), audio: requis(o, 'audio'), fichier: texte(o, 'fichier') })),
  },
  rythme: {
    usage: 'rythme <projet> --son medias/a.wav', aide: 'Tempo, temps, attaques et énergie d’un son : analyses/<média>.rythme.json, lu par les calques `code`', args: 1,
    options: { son: T },
    faire: async ([nom], o) => (await import('./montage/rythme.ts')).analyserRythme(nom!, requis(o, 'son')),
  },
  'ajuster-musique': {
    usage: 'ajuster-musique <projet> --source medias/m.wav --duree 42 [--fichier nom]', aide: 'La musique à la durée exacte, recoupée sur ses temps, vraie fin gardée', args: 1,
    options: { source: T, duree: T, fichier: T },
    faire: async ([nom], o) => (await import('./montage/ajuster-musique.ts')).ajusterMusique(nom!, sansVide({ source: requis(o, 'source'), duree: nombreRequis(o, 'duree'), fichier: texte(o, 'fichier') })),
  },
  reperer: {
    usage: 'reperer <projet> --source medias/rush.mov [--nombre 20] [--duree 2]', aide: 'Meilleurs moments d’un rush sans paroles : analyses/<média>.moments.json et une planche à regarder', args: 1,
    options: { source: T, nombre: T, duree: T },
    faire: async ([nom], o) => (await import('./montage/reperer.ts')).reperer(nom!, sansVide({ source: requis(o, 'source'), nombre: nombre(o, 'nombre'), duree: nombre(o, 'duree') })),
  },
  'monter-musique': {
    usage: 'monter-musique <projet> --musique medias/m.wav --source medias/rush.mov [--source …] [--duree 30] [--rythme calme|normal|nerveux] [--depart 8] [--remplacer]', aide: 'Montage complet calé sur la musique, avec les meilleurs moments', args: 1,
    options: { musique: T, source: { type: 'string', multiple: true }, duree: T, rythme: T, depart: T, remplacer: B },
    faire: async ([nom], o) => (await import('./montage/monter-musique.ts')).monterMusique(nom!, sansVide({
      musique: requis(o, 'musique'), sources: (o.source as string[] | undefined) ?? [], duree: nombre(o, 'duree'),
      rythme: texte(o, 'rythme') as 'calme' | undefined, depart: nombre(o, 'depart'), remplacer: o.remplacer === true,
    })),
  },
  stabiliser: {
    usage: 'stabiliser <projet> --source medias/a.mov [--force leger|fort] [--fichier nom]', aide: 'Stabilise une vidéo (léger recadrage, son conservé) ; mesure le gain', args: 1,
    options: { source: T, force: T, fichier: T },
    faire: async ([nom], o) => (await import('./montage/stabiliser.ts')).stabiliser(nom!, sansVide({ source: requis(o, 'source'), force: texte(o, 'force') as 'leger' | undefined, fichier: texte(o, 'fichier') })),
  },
  ameliorer: {
    usage: 'ameliorer <projet> --source medias/a.mov [--bruit leger|fort] [--nettete] [--ips 60] [--fichier nom]', aide: 'Débruite, rend plus net, change la cadence, sans IA', args: 1,
    options: { source: T, bruit: T, nettete: B, ips: T, fichier: T },
    faire: async ([nom], o) => (await import('./montage/ameliorer.ts')).ameliorer(nom!, sansVide({ source: requis(o, 'source'), bruit: texte(o, 'bruit') as 'leger' | undefined, nettete: o.nettete === true, ips: nombre(o, 'ips'), fichier: texte(o, 'fichier') })),
  },
  accelerer: {
    usage: 'accelerer <projet> --source medias/a.mov --cles "0:1,3:1,4:0.4,6:0.4,7:1" [--son etirer|couper] [--fichier nom]', aide: 'Vitesse variable à transitions douces (temps de la source : vitesse)', args: 1,
    options: { source: T, cles: T, son: T, fichier: T },
    faire: async ([nom], o) => (await import('./montage/ameliorer.ts')).accelerer(nom!, sansVide({ source: requis(o, 'source'), cles: requis(o, 'cles'), son: texte(o, 'son') as 'etirer' | undefined, fichier: texte(o, 'fichier') })),
  },
  soustitrer: {
    usage: 'soustitrer <projet> [--source medias/a.mp4] [--langue fr|auto]', aide: 'Sous-titres depuis les voix du projet, ou transcription d’un fichier', args: 1,
    options: { source: T, langue: T, fichier: T },
    faire: async ([nom], o) => {
      const l = await import('./langue/index.ts');
      const source = texte(o, 'source');
      const r = await (source ? l.transcrire(nom!, sansVide({ source, langue: texte(o, 'langue'), fichier: texte(o, 'fichier') })) : l.sousTitrerProjet(nom!));
      // Un résumé : tous les mots calés noieraient la réponse, ils sont dans le fichier.
      const { segments, ...reste } = r;
      return { ...reste, segments: segments.length, duree: segments.at(-1)?.fin ?? 0, debut: segments.slice(0, 3).map((s) => s.texte) };
    },
  },
  traduire: {
    usage: 'traduire <projet> --vers en [--source soustitres/fr.json] [--textes lignes.json]', aide: 'Traduit les sous-titres ; --textes : liste JSON écrite par Claude, un texte par segment', args: 1,
    options: { vers: T, source: T, textes: T },
    faire: async ([nom], o) => {
      const f = texte(o, 'textes');
      const textes = f ? (JSON.parse(readFileSync(resolve(f), 'utf8')) as string[]) : undefined;
      return (await import('./langue/index.ts')).traduire(nom!, sansVide({ vers: requis(o, 'vers'), source: texte(o, 'source'), textes }));
    },
  },
  doubler: {
    usage: 'doubler <projet> --vers en [--textes lignes.json] [--voix aiden] [--nom nouveau]', aide: 'Copie du projet doublée en voix de synthèse, sous-titres recalés ; --textes : un texte par segment', args: 1,
    options: { vers: T, textes: T, voix: T, nom: T },
    faire: async ([nom], o) => {
      const f = texte(o, 'textes');
      const textes = f ? (JSON.parse(readFileSync(resolve(f), 'utf8')) as string[]) : undefined;
      return (await import('./langue/doubler.ts')).doubler(nom!, sansVide({ vers: requis(o, 'vers'), textes, voix: texte(o, 'voix'), projet: texte(o, 'nom') }));
    },
  },
  exporter: {
    usage: 'exporter <projet> --source soustitres/fr.json --format srt|vtt|ass|txt', aide: 'Exporte des sous-titres ; ass : karaoké au mot, txt : texte suivi', args: 1,
    options: { source: T, format: T },
    faire: async ([nom], o) => {
      const l = await import('./langue/index.ts');
      const format = requis(o, 'format') as (typeof l.FORMATS)[number];
      if (!l.FORMATS.includes(format)) throw new ErreurRude(`--format : ${l.FORMATS.join(', ')}`);
      return l.exporter(nom!, { source: requis(o, 'source'), format });
    },
  },
  'importer-sous-titres': {
    usage: 'importer-sous-titres <projet> --fichier x.srt|x.vtt [--langue fr]', aide: 'Reprend des sous-titres SRT ou VTT dans soustitres/<langue>.json', args: 1,
    options: { fichier: T, langue: T },
    faire: async ([nom], o) => (await import('./langue/index.ts')).importerSousTitres(nom!, sansVide({ fichier: requis(o, 'fichier'), langue: texte(o, 'langue') })),
  },
  corriger: {
    usage: 'corriger <projet> --source soustitres/fr.json [--remplacer "clode=Claude"]… [--decaler 0.2]', aide: 'Corrige des mots des sous-titres ou décale tout ; l’ancienne version est gardée', args: 1,
    options: { source: T, remplacer: { type: 'string', multiple: true }, decaler: T },
    faire: async ([nom], o) => (await import('./langue/index.ts')).corriger(nom!, sansVide({ source: requis(o, 'source'), remplacer: o.remplacer as string[] | undefined, decaler: nombre(o, 'decaler') })),
  },
  chapitres: {
    usage: 'chapitres <projet> --titres chapitres.json [--source soustitres/fr.json]', aide: 'Chapitres YouTube depuis [{ "t" ou "mot", "titre" }]', args: 1,
    options: { titres: T, source: T },
    faire: async ([nom], o) => (await import('./langue/index.ts')).chapitres(nom!, sansVide({ titres: requis(o, 'titres'), source: texte(o, 'source') })),
  },
  relire: {
    usage: 'relire <projet> [--source soustitres/fr.json]', aide: 'Contrôle des sous-titres : vitesse, durée, chevauchements, trous, mots inconnus de la voix', args: 1,
    options: { source: T },
    faire: async ([nom], o) => (await import('./langue/index.ts')).relire(nom!, sansVide({ source: texte(o, 'source') })),
  },
  apercu: {
    usage: 'apercu <projet> --t 1.5 | --t 0,2,4,6 | --auto 12 [--format …]', aide: 'Image à un instant, ou planche de plusieurs instants, à regarder avant le rendu ; --auto : un instant par plan', args: 1,
    options: { t: T, auto: T, format: T, sortie: T },
    faire: async ([nom], o) => {
      const r = await import('./rendu/index.ts');
      const auto = nombre(o, 'auto');
      const temps = auto === undefined ? requis(o, 't').split(',').map(Number) : r.instantsAuto(projets.lireProjet(nom!), auto);
      if (temps.some((t) => !Number.isFinite(t) || t < 0)) throw new ErreurRude('--t : secondes séparées par des virgules');
      instantaner(projets.dossierDe(nom!));
      return r.apercu(nom!, temps,sansVide({ format: texte(o, 'format'), sortie: texte(o, 'sortie') }));
    },
  },
  rendre: {
    usage: 'rendre <projet> [--brouillon | --qualite brouillon|standard|haute|archive] [--codec h264|hevc|prores] [--transparent] [--format youtube] [--de 3 --a 8] [--sous-titres soustitres/en.json] [--sortie …]', aide: 'Produit le MP4 (ou le .mov ProRes) puis le contrôle ; --transparent : ProRes 4444, fond non peint', args: 1,
    options: { brouillon: B, qualite: T, codec: T, transparent: B, format: T, de: T, a: T, 'sous-titres': T, sortie: T },
    faire: async ([nom], o) => {
      const r2 = await import('./rendu/index.ts');
      const qualite = texte(o, 'qualite') as (typeof r2.QUALITES)[number] | undefined, codec = texte(o, 'codec') as (typeof r2.CODECS)[number] | undefined;
      if (qualite && !r2.QUALITES.includes(qualite)) throw new ErreurRude(`--qualite : ${r2.QUALITES.join(', ')}`);
      if (codec && !r2.CODECS.includes(codec)) throw new ErreurRude(`--codec : ${r2.CODECS.join(', ')}`);
      if (qualite && o.brouillon === true && qualite !== 'brouillon') throw new ErreurRude('--brouillon ou --qualite, pas les deux');
      const transparent = o.transparent === true;
      if (transparent && codec && codec !== 'prores') throw new ErreurRude('--transparent demande ProRes : retirez --codec');
      instantaner(projets.dossierDe(nom!));
      const r = await r2.rendre(nom!,sansVide({ brouillon: o.brouillon === true || qualite === 'brouillon' ? true : undefined, qualite, codec, transparent: transparent || undefined, format: texte(o, 'format'), de: nombre(o, 'de'), a: nombre(o, 'a'), sousTitres: texte(o, 'sous-titres'), sortie: texte(o, 'sortie') }));
      const p = projets.lireProjet(nom!);
      const controle = await (await import('./rendu/exporter.ts')).controlerRendu(r.fichier, { duree: r.duree, largeur: r.largeur, hauteur: r.hauteur, sonAttendu: r.sonAttendu, extrait: o.a !== undefined }, { transparent });
      return { ...r, controle };
    },
  },
  decliner: {
    usage: 'decliner <projet> --formats short,youtube,carre [--brouillon]', aide: 'Un MP4 par format, contrôlés, avec une planche des cadrages et les calques qui sortent', args: 1,
    options: { formats: T, brouillon: B },
    faire: async ([nom], o) => {
      instantaner(projets.dossierDe(nom!));
      const formats = requis(o, 'formats').split(',').map((f) => f.trim()).filter(Boolean);
      return (await import('./rendu/exporter.ts')).decliner(nom!, formats, { brouillon: o.brouillon === true });
    },
  },
  vignette: {
    usage: 'vignette <projet> (--t 3.2 | --t auto | --source medias/a.png) [--texte "Un *mot* fort"] [--style choc|bandeau|epure] [--format youtube|short] [--place gauche|droite|haut|bas] [--sortie …]', aide: 'Miniature JPEG sous 2 Mo, texte à côté du visage ; --t auto : planche des images les plus nettes', args: 1,
    options: { t: T, texte: T, style: T, format: T, source: T, place: T, sortie: T },
    faire: async ([nom], o) => (await import('./rendu/exporter.ts')).vignette(nom!, sansVide({
      t: texte(o, 't') === 'auto' ? 'auto' as const : nombre(o, 't'), texte: texte(o, 'texte'), style: texte(o, 'style'), format: texte(o, 'format'), source: texte(o, 'source'), place: texte(o, 'place'), sortie: texte(o, 'sortie'),
    })),
  },
  gif: {
    usage: 'gif <projet> --de 2 --a 5 [--largeur 480] [--format gif|webp|webm|mp4] [--ips 15] [--sortie …]', aide: 'Extrait du montage en GIF (ou WebP, WebM, MP4 léger)', args: 1,
    options: { de: T, a: T, largeur: T, format: T, ips: T, sortie: T },
    faire: async ([nom], o) => (await import('./rendu/exporter.ts')).gif(nom!, sansVide({
      de: nombreRequis(o, 'de'), a: nombreRequis(o, 'a'), largeur: nombre(o, 'largeur'), format: texte(o, 'format'), ips: nombre(o, 'ips'), sortie: texte(o, 'sortie'),
    })),
  },
  extraire: {
    usage: 'extraire <projet> --source medias/a.mov (--image --t 3 | --son | --de 2 --a 5)', aide: 'Image fixe, piste son ou morceau (coupe exacte) vers medias/', args: 1,
    options: { source: T, image: B, son: B, t: T, de: T, a: T },
    faire: async ([nom], o) => (await import('./rendu/exporter.ts')).extraire(nom!, sansVide({
      source: requis(o, 'source'), image: o.image === true ? true : undefined, son: o.son === true ? true : undefined, t: nombre(o, 't'), de: nombre(o, 'de'), a: nombre(o, 'a'),
    })),
  },
  'monter-ecran': {
    usage: 'monter-ecran <projet> --source medias/ecran.mov [--visage medias/moi.mov] [--zoom 2] [--temps-morts couper|accelerer|garder] [--ondes] [--fond "#1e2a4a,#4a2d6b"]', aide: 'Capture d’écran en démonstration : zooms sur l’action, temps morts resserrés, cadre et fond', args: 1,
    options: { source: T, visage: T, zoom: T, 'temps-morts': T, ondes: B, fond: T },
    faire: async ([nom], o) => (await import('./montage/ecran.ts')).monterEcran(nom!, sansVide({
      source: requis(o, 'source'), visage: texte(o, 'visage'), zoom: nombre(o, 'zoom'), tempsMorts: texte(o, 'temps-morts'), ondes: o.ondes === true, fond: texte(o, 'fond'),
    })),
  },
  controler: {
    usage: 'controler <fichier.mp4>', aide: 'Contrôle qualité d’une vidéo', args: 1,
    faire: async ([f]) => (await import('./controle/controle.ts')).controler(resolve(f!)),
  },
  obs: {
    usage: 'obs configurer [--activer-serveur] | etat | demarrer | arreter <projet> --fichier nom', aide: 'Capture d’écran avec OBS', args: 1,
    options: { fichier: T, 'activer-serveur': B },
    faire: async ([action, nom], o) => {
      const obs = await import('./capture/obs.ts');
      if (action === 'configurer') return obs.configurerObs({ activerServeur: o['activer-serveur'] === true });
      if (action === 'etat') return obs.etatObs();
      if (action === 'demarrer') return obs.demarrerCapture();
      if (action === 'arreter') {
        if (!nom) throw new ErreurRude('Projet manquant');
        return obs.arreterCapture(nom, texte(o, 'fichier') ?? 'capture');
      }
      throw new ErreurRude(`Action inconnue : ${action}`, 'configurer, etat, demarrer ou arreter');
    },
  },
};

function aide(): string {
  const lignes = Object.values(COMMANDES).map((c) => `  rude ${c.usage}\n      ${c.aide}`);
  return `Rude : studio vidéo local piloté par Claude Code\n\n${lignes.join('\n')}\n`;
}

/** `--de -1.2` : parseArgs y verrait une option. La valeur négative est collée à la sienne : `--de=-1.2`. */
function collerNegatifs(args: string[], options: ParseArgsOptionsConfig): string[] {
  const rendu: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--') return [...rendu, ...args.slice(i)];
    const attend = a.startsWith('--') && options[a.slice(2)]?.type === 'string';
    rendu.push(attend && /^-\.?\d/.test(args[i + 1] ?? '') ? `${a}=${args[++i]}` : a);
  }
  return rendu;
}

async function principal(argv: string[]): Promise<void> {
  const [nom, ...reste] = argv;
  if (!nom || nom === 'aide' || nom === '--help' || nom === '-h') return void process.stdout.write(aide());
  const commande = Object.hasOwn(COMMANDES, nom) ? COMMANDES[nom] : undefined;
  if (!commande) throw new ErreurRude(`Commande inconnue : ${nom}`, 'rude aide');
  let lus;
  try {
    lus = parseArgs({ args: collerNegatifs(reste, commande.options ?? {}), options: commande.options ?? {}, allowPositionals: true });
  } catch (e) {
    throw new ErreurRude(messageDe(e), `rude ${commande.usage}`);
  }
  if (lus.positionals.length < commande.args) throw new ErreurRude('Argument manquant', `rude ${commande.usage}`);
  const resultat = await commande.faire(lus.positionals, lus.values as Valeurs);
  process.stdout.write(JSON.stringify(resultat ?? { ok: true }, null, 2) + '\n');
}

principal(process.argv.slice(2)).then(
  () => process.exit(0),
  (e: unknown) => {
    process.stderr.write(`Erreur : ${messageDe(e)}\n`);
    if (e instanceof ErreurRude && e.aide) process.stderr.write(`Aide : ${e.aide}\n`);
    if (!(e instanceof ErreurRude) && process.env.RUDE_DEBUG) console.error(e);
    process.exit(1);
  },
);

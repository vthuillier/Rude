// Commande `rude`. Résultat en JSON sur stdout, progression sur stderr, code 1 en cas d'échec.
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ErreurRude, messageDe } from './noyau/erreurs.ts';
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
  verifier: {
    usage: 'verifier <projet>', aide: 'Vérifie projet.json et la présence des médias', args: 1,
    faire: async ([nom]) => {
      const { existsSync } = await import('node:fs');
      const p = projets.lireProjet(nom!);
      const sources = [
        ...p.calques.flatMap((c) => ('source' in c ? [[c.id, c.source]] : c.type === 'code' ? [[c.id, c.module]] : [])),
        ...p.sons.map((s) => [s.id, s.source]),
        ...(p.sousTitres ? [['sousTitres', p.sousTitres.fichier]] : []),
      ] as [string, string][];
      const manquants = sources.filter(([, s]) => !existsSync(projets.cheminMedia(nom!, s))).map(([id, s]) => `${id} : ${s}`);
      if (manquants.length) throw new ErreurRude(`Médias manquants :\n- ${manquants.join('\n- ')}`);
      const { lireRythme } = await import('./montage/rythme.ts');
      for (const c of p.calques) if (c.type === 'code' && c.son) lireRythme(nom!, p.sons.find((s) => s.id === c.son)!.source);
      return { ok: true, duree: projets.dureeProjet(p), calques: p.calques.length, sons: p.sons.length };
    },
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
    usage: 'scene3d <projet> (--glb medias/a.glb | --texte "…" | --script s.py) --duree 4 [--mouvement …] [--ambiance …] [--fond #…] [--transparent] [--qualite rapide|standard|haute] [--zone 0.25,0.78] [--gestes danse.mjs [--son <id de piste> --debut 3.5] [--parametres \'{…}\']] [--t 0,1,2]', aide: 'Rend une scène 3D animée avec Blender ; --gestes anime un modèle articulé ; --t : aperçu de ces instants', args: 1,
    options: { glb: T, texte: T, script: T, duree: T, mouvement: T, ambiance: T, fond: T, transparent: B, largeur: T, hauteur: T, ips: T, fichier: T, qualite: T, zone: T, gestes: T, son: T, debut: T, parametres: T, t: T },
    faire: async ([nom], o) => {
      type Demande = Parameters<typeof import('./generation/trois_d.ts').scene3d>[1] & { instants?: number[] };
      const demande = sansVide({
        glb: texte(o, 'glb'), texte: texte(o, 'texte'), script: texte(o, 'script'), duree: nombreRequis(o, 'duree'), mouvement: texte(o, 'mouvement'), ambiance: texte(o, 'ambiance'),
        fond: texte(o, 'fond'), transparent: o.transparent === true ? true : undefined, largeur: nombre(o, 'largeur'), hauteur: nombre(o, 'hauteur'), ips: nombre(o, 'ips'), fichier: texte(o, 'fichier'),
        qualite: texte(o, 'qualite'), zone: texte(o, 'zone')?.split(',').map(Number),
        gestes: texte(o, 'gestes'), son: texte(o, 'son'), debut: nombre(o, 'debut'), parametres: parametresDe(o), instants: texte(o, 't')?.split(',').map(Number),
      });
      return (await import('./generation/trois_d.ts')).scene3d(nom!, demande as Demande);
    },
  },
  effet: {
    usage: 'effet <projet> --script effet.mjs --duree 4 [--transparent] [--son <id de piste> --debut 3.5] [--parametres \'{"mot":"OK"}\'] [--fichier nom] [--t 0,1,2]', aide: 'Particules, shaders et fonds animés avec three.js ; --t : aperçu de ces instants', args: 1,
    options: { script: T, duree: T, transparent: B, son: T, debut: T, parametres: T, fichier: T, largeur: T, hauteur: T, ips: T, t: T },
    faire: async ([nom], o) => (await import('./generation/effet.ts')).effet(nom!, sansVide({
      script: requis(o, 'script'), duree: nombreRequis(o, 'duree'), transparent: o.transparent === true ? true : undefined, son: texte(o, 'son'), debut: nombre(o, 'debut'),
      parametres: parametresDe(o), fichier: texte(o, 'fichier'), largeur: nombre(o, 'largeur'), hauteur: nombre(o, 'hauteur'), ips: nombre(o, 'ips'),
      instants: texte(o, 't')?.split(',').map(Number),
    })),
  },
  voix: {
    usage: 'voix <projet> --texte "…" --fichier nom [--voix …] [--langue fr] [--style "…"]', aide: 'Voix off avec calage au mot ; `rude voix --liste` montre les voix', args: 0,
    options: { texte: T, fichier: T, voix: T, langue: T, style: T, graine: T, liste: B },
    faire: async ([nom], o) => {
      const son = await import('./generation/son.ts');
      if (o.liste) return son.VOIX;
      if (!nom) throw new ErreurRude('Projet manquant');
      return son.genererVoix(nom, sansVide({ texte: requis(o, 'texte'), fichier: requis(o, 'fichier'), voix: texte(o, 'voix'), langue: texte(o, 'langue'), style: texte(o, 'style'), graine: nombre(o, 'graine') }));
    },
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
    usage: 'assembler <projet> --plan montages/rush.json [--debut 0] [--zooms] [--suivre-visage] [--remplacer]', aide: 'Pose le plan de coupe dans projet.json', args: 1,
    options: { plan: T, debut: T, zooms: B, 'suivre-visage': B, remplacer: B },
    faire: async ([nom], o) => (await import('./montage/index.ts')).assembler(nom!, sansVide({ plan: requis(o, 'plan'), debut: nombre(o, 'debut'), zooms: o.zooms === true, suivreVisage: o['suivre-visage'] === true, remplacer: o.remplacer === true })),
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
  soustitrer: {
    usage: 'soustitrer <projet> [--source medias/a.mp4] [--langue fr|auto]', aide: 'Sous-titres depuis les voix du projet, ou transcription d’un fichier', args: 1,
    options: { source: T, langue: T, fichier: T },
    faire: async ([nom], o) => {
      const l = await import('./langue/index.ts');
      const source = texte(o, 'source');
      return source ? l.transcrire(nom!, sansVide({ source, langue: texte(o, 'langue'), fichier: texte(o, 'fichier') })) : l.sousTitrerProjet(nom!);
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
  exporter: {
    usage: 'exporter <projet> --source soustitres/fr.json --format srt|vtt', aide: 'Exporte des sous-titres', args: 1,
    options: { source: T, format: T },
    faire: async ([nom], o) => {
      const format = requis(o, 'format');
      if (format !== 'srt' && format !== 'vtt') throw new ErreurRude('--format : srt ou vtt');
      return (await import('./langue/index.ts')).exporter(nom!, { source: requis(o, 'source'), format });
    },
  },
  apercu: {
    usage: 'apercu <projet> --t 1.5 | --t 0,2,4,6 [--format …]', aide: 'Image à un instant, ou planche de plusieurs instants, à regarder avant le rendu', args: 1,
    options: { t: T, format: T, sortie: T },
    faire: async ([nom], o) => {
      const temps = requis(o, 't').split(',').map(Number);
      if (temps.some((t) => !Number.isFinite(t) || t < 0)) throw new ErreurRude('--t : secondes séparées par des virgules');
      return (await import('./rendu/index.ts')).apercu(nom!, temps, sansVide({ format: texte(o, 'format'), sortie: texte(o, 'sortie') }));
    },
  },
  rendre: {
    usage: 'rendre <projet> [--brouillon] [--format youtube] [--de 3 --a 8] [--sous-titres soustitres/en.json] [--sortie …]', aide: 'Produit le MP4 puis le contrôle', args: 1,
    options: { brouillon: B, format: T, de: T, a: T, 'sous-titres': T, sortie: T },
    faire: async ([nom], o) => {
      const r = await (await import('./rendu/index.ts')).rendre(nom!, sansVide({ brouillon: o.brouillon === true ? true : undefined, format: texte(o, 'format'), de: nombre(o, 'de'), a: nombre(o, 'a'), sousTitres: texte(o, 'sous-titres'), sortie: texte(o, 'sortie') }));
      const p = projets.lireProjet(nom!);
      const controle = await (await import('./controle/controle.ts')).controler(r.fichier, { duree: r.duree, largeur: r.largeur, hauteur: r.hauteur, sonAttendu: p.sons.length > 0 });
      return { ...r, controle };
    },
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

async function principal(argv: string[]): Promise<void> {
  const [nom, ...reste] = argv;
  if (!nom || nom === 'aide' || nom === '--help' || nom === '-h') return void process.stdout.write(aide());
  const commande = Object.hasOwn(COMMANDES, nom) ? COMMANDES[nom] : undefined;
  if (!commande) throw new ErreurRude(`Commande inconnue : ${nom}`, 'rude aide');
  let lus;
  try {
    lus = parseArgs({ args: reste, options: commande.options ?? {}, allowPositionals: true });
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

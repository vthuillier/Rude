// Bibliothèque : éléments validés, réutilisables d'un projet à l'autre. bibliotheque/<nom>/{element.json, fichiers}.
import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { dossierBibliotheque } from './config.ts';
import { ErreurRude } from './erreurs.ts';
import { cheminMedia, ecrireFiche, ecrireJson, lireFiche, lireProjet, nouveauMedia, type Media } from './projet.ts';
import type { Fiche } from './types.ts';

const GENRES = {
  modele3d: ['.glb'], image: ['.png', '.jpg', '.jpeg', '.webp'], video: ['.mp4', '.mov'],
  son: ['.wav', '.mp3', '.m4a', '.flac'], code: ['.mjs'],
} as const;
export type Genre = keyof typeof GENRES;

export interface Element {
  nom: string; genre: Genre; description: string; mots: string[];
  /** Ce qu'il faut savoir pour bien s'en servir : limites, réglages, angles à éviter. */
  conseils?: string;
  fichier: string;
  /** Fichiers qui l'accompagnent : image d'origine, squelette, gestes. */
  joints: string[];
  apercu?: string;
  origine: { projet: string; source: string };
  cree: string;
  /** Fiche de génération du média : prompt, graine, calage des mots. */
  fiche?: Fiche;
}

const NOM = /^[a-z0-9][a-z0-9-]{0,60}$/;
const estImage = (f: string) => (GENRES.image as readonly string[]).includes(extname(f).toLowerCase());
const simplifier = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Clone APFS quand c'est possible : la copie ne prend alors pas de place. */
const copier = (de: string, vers: string) => copyFileSync(de, vers, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);

function dossierElement(nom: string): string {
  if (!NOM.test(nom)) throw new ErreurRude(`Nom d’élément invalide : « ${nom} »`, 'Minuscules, chiffres et tirets seulement.');
  return join(dossierBibliotheque(), nom);
}

export function lireElement(nom: string): Element {
  const fichier = join(dossierElement(nom), 'element.json');
  if (!existsSync(fichier)) throw new ErreurRude(`Élément introuvable : ${nom}`, 'rude bibliotheque');
  try { return JSON.parse(readFileSync(fichier, 'utf8')) as Element; } catch (e) { throw new ErreurRude(`${fichier} illisible : ${(e as Error).message}`); }
}

export interface DemandeRangement { source: string; nom: string; description: string; mots?: string[]; conseils?: string; apercu?: string; avec?: string[] }

/** Copie un média d'un projet dans la bibliothèque. Ne remplace jamais un élément. */
export function ranger(projet: string, d: DemandeRangement): Element & { dossier: string } {
  lireProjet(projet);
  const dossier = dossierElement(d.nom);
  if (existsSync(dossier)) throw new ErreurRude(`« ${d.nom} » est déjà dans la bibliothèque`, 'Choisissez un autre nom.');
  const trouver = (source: string) => {
    const chemin = cheminMedia(projet, source);
    if (!existsSync(chemin) || !statSync(chemin).isFile()) throw new ErreurRude(`Fichier introuvable : ${source}`);
    return chemin;
  };
  const source = trouver(d.source), extension = extname(source).toLowerCase();
  const genre = (Object.keys(GENRES) as Genre[]).find((g) => (GENRES[g] as readonly string[]).includes(extension));
  if (!genre) throw new ErreurRude(`Type de fichier non pris en charge : ${basename(source)}`, `Extensions : ${Object.values(GENRES).flat().join(' ')}`);
  if (genre === 'modele3d' && !d.apercu) throw new ErreurRude('Un modèle 3D se range avec un aperçu', 'Ajoutez --apercu rendus/x.png');
  if (d.apercu && !estImage(d.apercu)) throw new ErreurRude(`L’aperçu doit être une image : ${d.apercu}`);
  const joints = (d.avec ?? []).map(trouver);
  for (const f of [source, ...joints]) {
    // Pris dans un autre projet, un module change de dossier et de nom : ses voisins ne suivraient pas.
    if (extname(f) === '.mjs' && /(?:from|import)\s*\(?\s*['"]\.{1,2}\//.test(readFileSync(f, 'utf8'))) throw new ErreurRude(`${basename(f)} importe un fichier voisin`, 'Réunissez le code dans un seul module avant de le ranger.');
  }
  const copies: [string, string][] = [[source, `${d.nom}${extension}`], ...joints.map((f): [string, string] => [f, basename(f)])];
  if (d.apercu) copies.push([trouver(d.apercu), `apercu${extname(d.apercu).toLowerCase()}`]);
  const noms = copies.map(([, n]) => n.toLowerCase());
  if (new Set([...noms, 'element.json']).size !== noms.length + 1) throw new ErreurRude(`Deux fichiers portent le même nom : ${noms.join(', ')}`);

  const fiche = lireFiche(source);
  const element: Element = {
    nom: d.nom, genre, description: d.description, mots: d.mots ?? [], ...(d.conseils ? { conseils: d.conseils } : {}),
    fichier: copies[0]![1], joints: joints.map((f) => basename(f)), ...(d.apercu ? { apercu: copies.at(-1)![1] } : {}),
    origine: { projet, source: d.source }, cree: new Date().toISOString(), ...(fiche ? { fiche } : {}),
  };
  // Tout est préparé à côté, puis mis en place d'un coup.
  mkdirSync(dossierBibliotheque(), { recursive: true });
  const provisoire = mkdtempSync(join(dossierBibliotheque(), '.provisoire-'));
  try {
    for (const [de, n] of copies) copier(de, join(provisoire, n));
    ecrireJson(join(provisoire, 'element.json'), element);
    renameSync(provisoire, dossier);
  } catch (e) {
    rmSync(provisoire, { recursive: true, force: true });
    throw e;
  }
  return { ...element, dossier };
}

/** Éléments dont le nom, le genre, la description ou les mots contiennent tous les termes cherchés. */
export function chercher(termes: string[] = []) {
  const racine = dossierBibliotheque();
  if (!existsSync(racine)) return [];
  const voulus = termes.flatMap((t) => simplifier(t).split(/\s+/)).filter(Boolean);
  return readdirSync(racine).filter((n) => NOM.test(n) && existsSync(join(racine, n, 'element.json'))).sort().map(lireElement)
    .filter((e) => { const texte = simplifier([e.nom, e.genre, e.description, ...e.mots].join(' ')); return voulus.every((v) => texte.includes(v)); })
    .map(({ nom, genre, description, mots, conseils, joints, apercu, fichier }) => {
      const vue = apercu ?? (genre === 'image' ? fichier : undefined);
      return { nom, genre, description, mots, ...(conseils ? { conseils } : {}), joints, ...(vue ? { apercu: join(racine, nom, vue) } : {}) };
    });
}

/** Copie un élément et ses fichiers joints dans medias/ d'un projet. */
export function prendre(projet: string, nom: string): Media & { joints: Record<string, string>; conseils?: string } {
  lireProjet(projet);
  const e = lireElement(nom), dossier = dossierElement(nom);
  for (const f of [e.fichier, ...e.joints]) if (!existsSync(join(dossier, f))) throw new ErreurRude(`Bibliothèque abîmée : ${nom}/${f} manque`);
  const poser = (f: string) => {
    const extension = extname(f);
    const media = nouveauMedia(projet, basename(f, extension), extension.slice(1).toLowerCase());
    copier(join(dossier, f), media.chemin);
    return media;
  };
  const { chemin, relatif } = poser(e.fichier);
  ecrireFiche(chemin, {
    ...(e.fiche ?? { outil: 'bibliothèque', cree: e.cree }), fichier: relatif,
    demande: { ...(e.fiche?.demande as object | undefined), bibliotheque: nom },
  } as Fiche);
  const joints = Object.fromEntries(e.joints.map((f) => [f, poser(f).relatif]));
  return { source: relatif, chemin, joints, ...(e.conseils ? { conseils: e.conseils } : {}) };
}

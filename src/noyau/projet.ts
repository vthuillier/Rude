// Lecture et écriture d'un projet : projets/<nom>/{projet.json, medias/, soustitres/, rendus/}.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { dossierProjets, lireConfig, RACINE } from './config.ts';
import { ErreurRude } from './erreurs.ts';
import { instantaner } from './historique.ts';
import type { Fiche, Projet, SousTitres } from './types.ts';
import { valider } from './validation.ts';

const NOM = /^[a-z0-9][a-z0-9-]{0,60}$/;

export function dossierDe(nom: string): string {
  if (!NOM.test(nom)) throw new ErreurRude(`Nom de projet invalide : « ${nom} »`, 'Minuscules, chiffres et tirets seulement.');
  return join(dossierProjets(), nom);
}

/** Écrit d'un coup : une coupure ne laisse jamais un fichier à moitié écrit. */
export function ecrireJson(fichier: string, valeur: unknown): void {
  const provisoire = `${fichier}.${process.pid}.tmp`;
  writeFileSync(provisoire, JSON.stringify(valeur, null, 2) + '\n');
  renameSync(provisoire, fichier);
}

export function creerProjet(nom: string, titre: string, format: string, langue = 'fr'): Projet {
  const formats = lireConfig().formats;
  const f = formats[format];
  if (!f) throw new ErreurRude(`Format inconnu : ${format}`, `Formats : ${Object.keys(formats).join(', ')}`);
  const dossier = dossierDe(nom);
  if (existsSync(join(dossier, 'projet.json'))) throw new ErreurRude(`Le projet « ${nom} » existe déjà`);
  for (const d of ['medias', 'soustitres', 'rendus']) mkdirSync(join(dossier, d), { recursive: true });
  const projet: Projet = { version: 1, nom, titre, langue, format: { ...f }, fond: '#000000', calques: [], sons: [] };
  ecrireJson(join(dossier, 'projet.json'), projet);
  return projet;
}

export function lireProjet(nom: string): Projet {
  const fichier = join(dossierDe(nom), 'projet.json');
  if (!existsSync(fichier)) throw new ErreurRude(`Projet introuvable : ${nom}`, 'Créez-le avec : rude nouveau <nom> --titre "…" --format short');
  let brut: unknown;
  try { brut = JSON.parse(readFileSync(fichier, 'utf8')); } catch (e) { throw new ErreurRude(`projet.json illisible : ${(e as Error).message}`); }
  return valider(brut);
}

/** La version remplacée est gardée dans .historique/ : `rude revenir` la rend. */
export function ecrireProjet(projet: Projet): void {
  const dossier = dossierDe(projet.nom);
  const valide = valider(projet);
  instantaner(dossier);
  ecrireJson(join(dossier, 'projet.json'), valide);
}

export function listerProjets(): string[] {
  const racine = dossierProjets();
  if (!existsSync(racine)) return [];
  return readdirSync(racine).filter((n) => existsSync(join(racine, n, 'projet.json'))).sort();
}

/** Chemin d'un fichier cité dans projet.json : relatif au projet, sans pouvoir en sortir ; ou absolu. */
export function cheminMedia(nom: string, source: string): string {
  // Module fourni avec Rude (voir `rude habillage --liste`).
  if (source.startsWith('rude:habillage/')) return join(RACINE, 'src/rendu/habillage.ts');
  if (isAbsolute(source)) return source;
  const base = dossierDe(nom);
  const chemin = resolve(base, source);
  if (relative(base, chemin).startsWith('..')) throw new ErreurRude(`Chemin hors du projet : ${source}`);
  return chemin;
}

/** Chemin d'un nouveau média et son nom relatif au projet. Ne remplace jamais un fichier existant. */
export function nouveauMedia(nom: string, base: string, extension: string): { chemin: string; relatif: string } {
  const propre = base.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'media';
  const dossier = join(dossierDe(nom), 'medias');
  mkdirSync(dossier, { recursive: true });
  let fichier = `${propre}.${extension}`;
  for (let i = 2; existsSync(join(dossier, fichier)); i++) fichier = `${propre}-${i}.${extension}`;
  return { chemin: join(dossier, fichier), relatif: `medias/${fichier}` };
}

/** Aide d'un « média introuvable » : le même nom sous une autre extension est souvent le bon. */
export function aideMedia(chemin: string, sinon: string): string {
  const dossier = dirname(chemin), base = (f: string) => f.slice(0, f.length - extname(f).length);
  const autres = existsSync(dossier) ? readdirSync(dossier).filter((f) => !f.startsWith('.') && extname(f) !== '.json' && base(f) === base(basename(chemin))) : [];
  return autres.length ? `Ce média existe sous un autre nom : ${autres.map((f) => `${basename(dossier)}/${f}`).join(', ')}` : sinon;
}

export const ecrireFiche = (chemin: string, fiche: Fiche) => ecrireJson(`${chemin}.json`, fiche);
export function lireFiche(chemin: string): Fiche | null {
  return existsSync(`${chemin}.json`) ? (JSON.parse(readFileSync(`${chemin}.json`, 'utf8')) as Fiche) : null;
}
/** Résultat rendu par chaque générateur ; `source` est à recopier dans projet.json. */
export interface Media { source: string; chemin: string; duree?: number; largeur?: number; hauteur?: number }

export const lireSousTitres = (chemin: string) => JSON.parse(readFileSync(chemin, 'utf8')) as SousTitres;

export const dureeProjet = (p: Projet) => p.duree ?? p.calques.reduce((m, c) => Math.max(m, c.debut + c.duree), 0);

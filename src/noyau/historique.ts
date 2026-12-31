// Versions passées de projet.json : <projet>/.historique/<numéro>_<date>.json, 50 au plus.
// Claude écrit souvent projet.json à la main : les commandes qui s'en servent en gardent un instantané.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { ErreurRude } from './erreurs.ts';
import type { Projet } from './types.ts';
import { valider } from './validation.ts';

const MAX = 50;
const NOM = /^(\d+)_(.+)\.json$/;
const dossierDesVersions = (dossier: string) => join(dossier, '.historique');

/** De la plus ancienne à la plus récente. */
function versionsDe(dossier: string): { n: number; fichier: string; date: string }[] {
  const d = dossierDesVersions(dossier);
  if (!existsSync(d)) return [];
  return readdirSync(d).flatMap((f) => {
    const m = f.match(NOM);
    return m ? [{ n: Number(m[1]), fichier: join(d, f), date: m[2]!.replace(/T(\d\d)-(\d\d)-(\d\d).*/, ' $1:$2:$3 UTC') }] : [];
  }).sort((a, b) => a.n - b.n);
}

/** Garde l'état actuel de projet.json, sauf s'il est identique à la dernière version gardée. */
export function instantaner(dossier: string): void {
  const courant = join(dossier, 'projet.json');
  if (!existsSync(courant)) return;
  const texte = readFileSync(courant, 'utf8');
  const versions = versionsDe(dossier);
  const derniere = versions.at(-1);
  if (derniere && readFileSync(derniere.fichier, 'utf8') === texte) return;
  mkdirSync(dossierDesVersions(dossier), { recursive: true });
  const n = (derniere?.n ?? 0) + 1;
  const fichier = join(dossierDesVersions(dossier), `${String(n).padStart(4, '0')}_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(fichier, texte);
  for (const v of versions.slice(0, Math.max(0, versions.length + 1 - MAX))) rmSync(v.fichier, { force: true });
}

const lire = (fichier: string): Projet | null => {
  try {
    const p = JSON.parse(readFileSync(fichier, 'utf8')) as Projet;
    return Array.isArray(p?.calques) && Array.isArray(p?.sons) ? p : null;
  } catch { return null; }
};

const liste = (ids: string[]) => `${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ` (+${ids.length - 8})` : ''}`;

/** Ce qui sépare deux états, en phrases courtes. */
export function differences(avant: Projet, apres: Projet): string[] {
  const rendu: string[] = [];
  for (const [genre, a, b] of [['calques', avant.calques, apres.calques], ['sons', avant.sons, apres.sons]] as const) {
    const ma = new Map<string, unknown>(a.map((x) => [x.id, x])), mb = new Map<string, unknown>(b.map((x) => [x.id, x]));
    const ajoutes = [...mb.keys()].filter((i) => !ma.has(i)), retires = [...ma.keys()].filter((i) => !mb.has(i));
    const modifies = [...mb.keys()].filter((i) => ma.has(i) && JSON.stringify(ma.get(i)) !== JSON.stringify(mb.get(i)));
    if (ajoutes.length) rendu.push(`${genre} ajoutés : ${liste(ajoutes)}`);
    if (retires.length) rendu.push(`${genre} retirés : ${liste(retires)}`);
    if (modifies.length) rendu.push(`${genre} modifiés : ${liste(modifies)}`);
    const communs = (l: readonly { id: string }[], autres: Map<string, unknown>) => l.map((x) => x.id).filter((i) => autres.has(i)).join();
    if (communs(a, mb) !== communs(b, ma)) rendu.push(`ordre des ${genre} changé`);
  }
  const reste = (p: Projet) => p as unknown as Record<string, unknown>;
  const cles = [...new Set([...Object.keys(avant), ...Object.keys(apres)])]
    .filter((c) => c !== 'calques' && c !== 'sons' && JSON.stringify(reste(avant)[c]) !== JSON.stringify(reste(apres)[c]));
  if (cles.length) rendu.push(`réglages modifiés : ${cles.join(', ')}`);
  return rendu;
}

export function historique(dossier: string) {
  const versions = versionsDe(dossier);
  if (!versions.length && !existsSync(join(dossier, 'projet.json'))) throw new ErreurRude(`Projet introuvable : ${basename(dossier)}`, 'rude projets');
  const lus = versions.map((v) => lire(v.fichier));
  const courant = lire(join(dossier, 'projet.json'));
  return {
    versions: versions.map((v, i) => {
      const p = lus[i];
      const suivant = i + 1 < versions.length ? lus[i + 1] : courant;
      return {
        version: v.n, date: v.date,
        ...(p ? { calques: p.calques.length, sons: p.sons.length } : { illisible: true }),
        // Ce qui a changé entre cette version et la suivante : ce qu'on perdrait en y revenant, pas à pas.
        ensuite: p && suivant ? differences(p, suivant) : [],
      };
    }).reverse(),
    aide: 'rude revenir <projet> --version n ; « ensuite » : ce qui a changé après chaque version',
  };
}

/** Restaure une version ; l'état actuel est d'abord gardé. */
export function revenir(dossier: string, n: number) {
  const v = versionsDe(dossier).find((x) => x.n === n);
  if (!v) throw new ErreurRude(`Version introuvable : ${n}`, 'rude historique <projet> les liste');
  const texte = readFileSync(v.fichier, 'utf8');
  let restaure: Projet;
  try { restaure = valider(JSON.parse(texte)); } catch (e) { throw new ErreurRude(`La version ${n} n’est pas un projet valide : ${(e as Error).message}`, 'Choisissez une autre version'); }
  const fichier = join(dossier, 'projet.json');
  const avant = lire(fichier);
  instantaner(dossier);
  const provisoire = `${fichier}.${process.pid}.tmp`;
  writeFileSync(provisoire, texte);
  renameSync(provisoire, fichier);
  return { version: n, date: v.date, changements: avant ? differences(avant, restaure) : [] };
}

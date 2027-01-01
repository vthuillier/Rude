// Ce qu'une voix off demande en dehors du modèle : la diction, les pauses, la coupe en morceaux, le montage de leurs
// sons et le contrôle de ce qui est entendu. Rien ici ne charge un modèle.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RACINE } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dossierDe } from '../noyau/projet.ts';
import { normaliser } from '../montage/texte.ts';
import type { Mot } from '../noyau/types.ts';

export const PAUSE_PHRASE_S = 0.35;
export const PAUSE_PARAGRAPHE_S = 0.6;
/** Silence entre deux répliques d'un dialogue. */
export const ENCHAINEMENT_S = 0.25;
export const DEBIT_MIN = 0.75;
export const DEBIT_MAX = 1.3;
const MORCEAU_MAX = 280; // caractères par appel au modèle de voix
const MARGE_S = 0.05; // silence que le modèle garde au début et à la fin d'un morceau
const CRETE = 0.712; // -3 dBFS, la même d'une voix à l'autre

const ms = (t: number) => Math.round(t * 1000) / 1000;
const DIT = /[\p{L}\p{N}]/u;

// ---------------------------------------------------------------- lexique et diction

export type Lexique = Record<string, string>;
/** Ce qui s'affiche, et ce qui est donné à dire : « GitHub » et « guite-heube ». */
export type Paire = [affiche: string, dit: string];

/** config/lexique.json, complété ou contredit par le lexique.json du projet. */
export function lireLexique(nom: string): Lexique {
  const lexique: Lexique = {};
  for (const chemin of [join(RACINE, 'config/lexique.json'), join(dossierDe(nom), 'lexique.json')]) {
    if (!existsSync(chemin)) continue;
    let lu: unknown;
    try { lu = JSON.parse(readFileSync(chemin, 'utf8')); } catch (e) { throw new ErreurRude(`Lexique illisible : ${chemin} (${messageDe(e)})`); }
    if (typeof lu !== 'object' || lu === null || Array.isArray(lu) || Object.values(lu).some((v) => typeof v !== 'string' || !DIT.test(v))) {
      throw new ErreurRude(`Lexique mal formé : ${chemin}`, 'Un objet { "mot écrit": "graphie à dire" }.');
    }
    Object.assign(lexique, lu);
  }
  return lexique;
}

interface Remplacement { de: number; a: number; par: string }

const UNITES: Record<string, string> = { Ko: 'kilooctet', Mo: 'mégaoctet', Go: 'gigaoctet', To: 'téraoctet' };

/** Seulement ce que le modèle lit mal en français, mesuré par retranscription (docs/SON.md). */
const REGLES: [RegExp, (m: RegExpExecArray, avant: string) => string | null][] = [
  [/(?<![\p{L}])(Ko|Mo|Go|To)(?![\p{L}\p{N}])/gu, (m, avant) => {
    const n = /(\d+(?:[.,]\d+)?)\s?$/.exec(avant)?.[1];
    return n ? `${/\d\s?$/.test(avant) && !/\s$/.test(avant) ? ' ' : ''}${UNITES[m[1]!]}${Number(n.replace(',', '.')) < 2 ? '' : 's'}` : null;
  }],
  [/(?<=\d\s?)min(?![\p{L}])/gu, (m, avant) => {
    const colle = /\d$/.test(avant), suite = /^\d/.test(m.input.slice(m.index + 3));
    return `${colle ? ' ' : ''}minute${/(?<![\d.,])1\s?$/.test(avant) ? '' : 's'}${suite ? ' ' : ''}`;
  }],
  [/(?<![\p{L}])km\/h(?![\p{L}])/gu, (_, avant) => `${/\d$/.test(avant) ? ' ' : ''}kilomètres heure`],
  [/(?<![^\s(«])[-−](?=\d)/g, () => 'moins '],
  [/(?<![\p{L}])[Nn]°/gu, (m) => (/^\d/.test(m.input.slice(m.index + 2)) ? 'numéro ' : 'numéro')],
  [/(?<![\p{L}\p{N}])[x×](?=\d)/gu, () => 'fois '],
  [/(?<=[\p{L}\p{N}])@(?=[\p{L}\p{N}])/gu, () => ' arobase '],
  [/https?:\/\//g, () => ''],
  [/(?<=\.[a-z]{2,6}(?:\/[\w-]+)*)\/(?=[\w-])/g, () => ' slash '],
];

function remplacements(texte: string, lexique: Lexique, langue: string): Remplacement[] {
  const pris: Remplacement[] = [];
  const prendre = (de: number, a: number, par: string) => { if (!pris.some((r) => de < r.a && a > r.de)) pris.push({ de, a, par }); };
  // Le lexique passe avant les règles, et l'expression la plus longue avant ses parties.
  for (const cle of Object.keys(lexique).sort((a, b) => b.length - a.length)) {
    if (!cle.trim()) continue;
    const motif = cle.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    // « IA » ou « GitHub » ne valent que tels quels ; « cache » vaut aussi en tête de phrase.
    const casse = /\p{Lu}/u.test(cle.slice(1)) ? '' : 'i';
    for (const m of texte.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${motif}(?![\\p{L}\\p{N}])`, `gu${casse}`))) prendre(m.index, m.index + m[0].length, lexique[cle]!);
  }
  if (langue === 'fr') {
    for (const [motif, par] of REGLES) {
      for (const m of texte.matchAll(motif)) {
        const rendu = par(m, texte.slice(0, m.index));
        if (rendu !== null) prendre(m.index, m.index + m[0].length, rendu);
      }
    }
  }
  return pris.sort((a, b) => a.de - b.de);
}

/** Mots tels qu'écrits, avec leur place. Une ponctuation isolée (« ! », « : », « % ») reste avec son mot. */
function motsPlaces(texte: string): { de: number; a: number }[] {
  const mots: { de: number; a: number }[] = [];
  let avant: number | null = null;
  for (const m of texte.matchAll(/\S+/g)) {
    const de = m.index, a = de + m[0].length;
    if (DIT.test(m[0])) { mots.push({ de: avant ?? de, a }); avant = null; }
    else if (/^[«([“—–]$/.test(m[0]) || !mots.length) avant ??= de;
    else mots.at(-1)!.a = a;
  }
  return mots;
}

export const motsDuTexte = (texte: string) => motsPlaces(texte).map((m) => texte.slice(m.de, m.a).replace(/\s+/g, ' '));

/** Une paire par mot affiché ; plusieurs mots n'en font qu'une quand un remplacement les enjambe. */
export function diction(texte: string, lexique: Lexique = {}, langue = 'fr'): Paire[] {
  const changes = remplacements(texte, lexique, langue);
  const groupes: { de: number; a: number }[] = [];
  for (const mot of motsPlaces(texte)) {
    const dernier = groupes.at(-1);
    if (dernier && changes.some((r) => r.de < dernier.a && r.a > mot.de)) dernier.a = mot.a;
    else groupes.push({ ...mot });
  }
  const paires: Paire[] = [];
  let attente: Paire | null = null;
  for (const g of groupes) {
    let dit = '', p = g.de;
    for (const r of changes.filter((r) => r.de >= g.de && r.de < g.a)) { dit += texte.slice(p, r.de) + r.par; p = r.a; }
    dit = (dit + texte.slice(p, g.a)).replace(/\s+/g, ' ').trim();
    let paire: Paire = [texte.slice(g.de, g.a).replace(/\s+/g, ' '), dit];
    if (attente) { paire = [`${attente[0]} ${paire[0]}`, `${attente[1]} ${paire[1]}`.trim()]; attente = null; }
    // « https:// » seul ne se dit pas : il s'affiche avec le mot suivant.
    if (DIT.test(paire[1])) paires.push(paire); else attente = paire;
  }
  return paires;
}

/** Un mot affiché qui en couvre plusieurs (« Visual Studio Code ») rend le temps de chacun, selon sa longueur. */
export function eclater(mots: Mot[]): Mot[] {
  return mots.flatMap((mot) => {
    const parts = motsDuTexte(mot.texte);
    if (parts.length < 2) return [mot];
    const total = parts.reduce((n, p) => n + p.length, 0);
    let fait = 0;
    return parts.map((texte) => {
      const debut = mot.debut + ((mot.fin - mot.debut) * fait) / total;
      fait += texte.length;
      return { ...mot, texte, debut: ms(debut), fin: ms(mot.debut + ((mot.fin - mot.debut) * fait) / total) };
    });
  });
}

/**
 * Le texte à comparer à une transcription : là où ce qui s'écrit et ce qui se dit diffèrent (« Mo », lexique), la forme
 * entendue l'emporte. Aucune des deux : la forme écrite reste, et l'écart se voit.
 */
export function formeEntendue(voulu: string, entendu: string, lexique: Lexique = {}, langue = 'fr'): string {
  const lus = (t: string): string[] => t.match(/[\p{L}\p{N}]+/gu) ?? [];
  const nu = (m: string) => normaliser(m).replace(/(?<=..)s$/, '');
  const ecoute = lus(entendu), nus = ecoute.map(nu);
  return diction(voulu, lexique, langue).map(([affiche, dit]) => {
    if (affiche === dit) return affiche;
    // La transcription abrège « kilomètres heure » à sa façon.
    for (const forme of [affiche, dit, dit.replace('kilomètres heure', 'km heure')]) {
      const f = lus(forme).map(nu), i = nus.findIndex((_, i) => f.every((m, j) => nus[i + j] === m));
      // Les mots tels qu'entendus : un pluriel de plus ou de moins n'est pas un écart.
      if (i >= 0) return ecoute.slice(i, i + f.length).join(' ');
    }
    return affiche;
  }).join(' ');
}

// ---------------------------------------------------------------- pauses et morceaux

/** `[pause 0.6]`, `[pause 0,6]` ou `[pause]` (0.5 s) : le texte sans elles, coupé là où elles tombent. */
export function lirePauses(texte: string): { texte: string; pause: number | null }[] {
  const parts = texte.split(/\[\s*pause(?:\s+([^\]]*?))?\s*\]/i);
  const rendus: { texte: string; pause: number | null }[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    let pause: number | null = null;
    if (i + 1 < parts.length) {
      pause = parts[i + 1] === undefined ? 0.5 : Number(parts[i + 1]!.replace(',', '.').replace(/\s*s$/, ''));
      if (!(pause >= 0.05 && pause <= 10)) throw new ErreurRude(`Pause illisible : [pause ${parts[i + 1]}]`, 'De 0.05 à 10 secondes, par exemple [pause 0.6].');
    }
    rendus.push({ texte: parts[i]!.trim(), pause });
  }
  return rendus;
}

export const sansPauses = (texte: string) => lirePauses(texte).map((p) => p.texte).filter(Boolean).join(' ').replace(/[ \t]{2,}/g, ' ');

/** Une phrase trop longue se coupe aux deux-points ou tirets, sinon aux virgules, sinon entre deux mots. */
function couperLong(phrase: string): string[] {
  if (phrase.length <= MORCEAU_MAX) return [phrase];
  const milieu = phrase.length / 2;
  for (const motif of [/[;:—–]\s/g, /,\s/g, /\s/g]) {
    const coupes = [...phrase.matchAll(motif)].map((m) => m.index + m[0].length).filter((c) => c > 40 && c < phrase.length - 40);
    if (!coupes.length) continue;
    const i = coupes.reduce((a, b) => (Math.abs(b - milieu) < Math.abs(a - milieu) ? b : a));
    return [...couperLong(phrase.slice(0, i).trim()), ...couperLong(phrase.slice(i).trim())];
  }
  return [phrase];
}

/**
 * Morceaux à dire et pause qui suit chacun. Les phrases courtes voisines restent ensemble. `anciens` : les morceaux
 * d'une prise précédente, gardés tels quels pour qu'une phrase corrigée ne déplace pas toutes les coupes suivantes.
 */
export function decouperTexte(texte: string, anciens: Set<string> = new Set()): { texte: string; pause: number }[] {
  const morceaux: { texte: string; pause: number }[] = [];
  for (const paragraphe of texte.split(/\n/).map((p) => p.trim()).filter((p) => DIT.test(p))) {
    const phrases = paragraphe.split(/(?<=[.!?…])[ \t]+|(?<=[.!?…][»"”)])[ \t]+/).filter((p) => p.trim()).flatMap((p) => couperLong(p.trim()));
    /** Nombre de phrases à partir de `i` qui redonnent un ancien morceau. */
    const repris = (i: number) => {
      for (let j = phrases.length; j > i; j--) if (anciens.has(phrases.slice(i, j).join(' '))) return j - i;
      return 0;
    };
    let courant = '';
    const clore = () => { if (courant) morceaux.push({ texte: courant, pause: PAUSE_PHRASE_S }); courant = ''; };
    for (let i = 0; i < phrases.length;) {
      const n = repris(i);
      if (n) {
        clore();
        courant = phrases.slice(i, i + n).join(' ');
        clore();
        i += n;
        continue;
      }
      if (courant && courant.length + phrases[i]!.length + 1 > MORCEAU_MAX) clore();
      courant = courant ? `${courant} ${phrases[i]}` : phrases[i]!;
      i++;
    }
    clore();
    if (morceaux.length) morceaux.at(-1)!.pause = PAUSE_PARAGRAPHE_S;
  }
  return morceaux;
}

export const cleDe = (...choses: unknown[]) => createHash('sha1').update(JSON.stringify(choses)).digest('hex').slice(0, 16);

// ---------------------------------------------------------------- dialogue

export interface Replique { voix: string; texte: string; locuteur?: string; style?: string; pause?: number }

/** `[{voix, texte, locuteur?, style?, pause?}]`, ou une réplique « voix: texte » par ligne ; « # » commente. */
export function lireDialogue(contenu: string): Replique[] {
  const brut = contenu.replace(/^﻿/, '').trim();
  let repliques: Replique[];
  if (brut.startsWith('{') || /^\[\s*[\]{]/.test(brut)) {
    let lu: unknown;
    try { lu = JSON.parse(brut); } catch (e) { throw new ErreurRude(`Dialogue illisible : ${messageDe(e)}`); }
    const liste = Array.isArray(lu) ? lu : (lu as { repliques?: unknown }).repliques;
    if (!Array.isArray(liste)) throw new ErreurRude('Dialogue : une liste de répliques est attendue', '[{"voix":"claire","texte":"Bonjour"}]');
    repliques = liste as Replique[];
  } else {
    repliques = brut.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((ligne) => {
      const m = /^([\p{L}\p{N}_]+)\s*:\s*(.+)$/u.exec(ligne);
      if (!m) throw new ErreurRude(`Réplique sans voix : « ${ligne.slice(0, 60)} »`, 'Une réplique par ligne : « claire: Bonjour. »');
      return { voix: m[1]!.toLowerCase(), texte: m[2]! };
    });
  }
  repliques.forEach((r, i) => {
    if (typeof r?.voix !== 'string' || typeof r.texte !== 'string' || !DIT.test(r.texte)) throw new ErreurRude(`Réplique ${i + 1} : « voix » et « texte » obligatoires`);
    if (r.pause !== undefined && !(r.pause >= 0 && r.pause <= 10)) throw new ErreurRude(`Réplique ${i + 1} : « pause » de 0 à 10 secondes`);
  });
  if (!repliques.length) throw new ErreurRude('Dialogue vide');
  return repliques;
}

// ---------------------------------------------------------------- montage des morceaux

export interface Bout {
  audio: Float32Array;
  /** Temps comptés depuis le début de `audio`. */
  mots: Mot[];
  /** Silence qui suit ; `exact` : les marges du modèle sont rognées pour que l'écart entendu soit celui-là. */
  pause: number;
  exact: boolean;
}

/** Énergie par tranche de 10 ms. */
function energies(x: Float32Array, pas: number): number[] {
  return Array.from({ length: Math.floor(x.length / pas) }, (_, i) => Math.sqrt(x.subarray(i * pas, (i + 1) * pas).reduce((s, v) => s + v * v, 0) / pas));
}

/** Niveau de la parole seule : les silences d'un morceau ne le font pas passer pour faible. */
export function niveau(x: Float32Array, hz: number): number {
  const e = energies(x, Math.round(hz / 100));
  const seuil = Math.max(...e, 0) * 0.1;
  const forts = e.filter((v) => v > seuil);
  return Math.sqrt(forts.reduce((s, v) => s + v * v, 0) / Math.max(1, forts.length));
}

/** Indices du premier et du dernier son audible, à 5 ms près. */
function bords(x: Float32Array, hz: number): [number, number] {
  const pas = Math.round(hz / 200);
  const e = energies(x, pas);
  const seuil = Math.max(Math.max(...e, 0) * 0.02, 1e-3);
  const de = e.findIndex((v) => v > seuil);
  return de < 0 ? [0, x.length] : [de * pas, Math.min(x.length, (e.findLastIndex((v) => v > seuil) + 1) * pas)];
}

/** Met les morceaux au même niveau et bout à bout. `places` : début et fin de chacun dans le fichier, en secondes. */
export function assembler(bouts: Bout[], hz: number, avant = 0): { audio: Float32Array; mots: Mot[]; places: { de: number; a: number; n: number }[] } {
  const niveaux = bouts.map((b) => niveau(b.audio, hz));
  const vise = [...niveaux].sort((a, b) => a - b)[niveaux.length >> 1] ?? 0;
  const morceaux: Float32Array[] = [new Float32Array(Math.round(avant * hz))];
  const mots: Mot[] = [], places: { de: number; a: number; n: number }[] = [];
  let n = morceaux[0]!.length;
  bouts.forEach((b, i) => {
    const [premier, dernier] = bords(b.audio, hz), rognure = Math.round(0.005 * hz);
    const de = bouts[i - 1]?.exact || (!i && avant) ? Math.max(0, premier - rognure) : 0;
    const a = b.exact ? Math.min(b.audio.length, dernier + rognure) : b.audio.length;
    const gain = niveaux[i]! > 0 ? Math.min(4, Math.max(0.25, vise / niveaux[i]!)) : 1;
    const x = b.audio.slice(de, a).map((v) => v * gain);
    const debut = n / hz, duree = x.length / hz;
    for (const m of b.mots) {
      const d = Math.min(Math.max(0, m.debut - de / hz), Math.max(0, duree - 0.02));
      mots.push({ ...m, debut: ms(debut + d), fin: ms(debut + Math.min(duree, Math.max(d + 0.02, m.fin - de / hz))) });
    }
    places.push({ de: debut, a: debut + duree, n: b.mots.length });
    morceaux.push(x);
    n += x.length;
    const silence = b.exact ? b.pause : i + 1 < bouts.length ? Math.max(0, b.pause - 2 * MARGE_S) : 0;
    const vide = new Float32Array(Math.round(silence * hz));
    morceaux.push(vide);
    n += vide.length;
  });
  const audio = new Float32Array(n);
  let p = 0;
  for (const m of morceaux) { audio.set(m, p); p += m.length; }
  const crete = audio.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-6);
  for (let i = 0; i < audio.length; i++) audio[i]! *= CRETE / crete;
  return { audio, mots, places };
}

export function ecrireWavMono(chemin: string, x: Float32Array, hz: number): void {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(hz, 24); b.writeUInt32LE(hz * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i]!)) * 32767), 44 + i * 2);
  writeFileSync(chemin, b);
}

// ---------------------------------------------------------------- contrôle

/** La transcription écrit les nombres à sa façon : leur absence ne prouve rien. */
const NOMBRE = /\d|^(zero|un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingts?|trente|quarante|cinquante|soixante|cents?|mille|et|premier)$/;
const jetons = (t: string) => (t.replace(/(\d)[\s  ](?=\d{3}(?!\d))/g, '$1').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replaceAll('œ', 'oe').match(/[\p{L}\p{N}]+/gu) ?? []);

/**
 * Les mots voulus qui manquent vraiment à l'écoute, rangés par morceau. Un mot entendu autrement (souvent une faute
 * de la transcription) ne compte pas : seul compte ce qui est entendu en moins entre deux mots retrouvés.
 */
export function motsPerdus(voulus: string[], entendu: string): { morceau: number; mot: string }[] {
  const a = voulus.flatMap((t, morceau) => jetons(t).map((mot) => ({ mot, morceau }))), b = jetons(entendu);
  const reste = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) reste[i]![j] = a[i]!.mot === b[j] ? reste[i + 1]![j + 1]! + 1 : Math.max(reste[i + 1]![j]!, reste[i]![j + 1]!);
  const perdus: { morceau: number; mot: string }[] = [];
  let ecartes: typeof a = [], venus = 0;
  const vider = () => {
    // Les substitutions se compensent ; le reste, hors nombres, a disparu.
    const restants = ecartes.filter((m) => !NOMBRE.test(m.mot));
    perdus.push(...restants.slice(venus));
    ecartes = [];
    venus = 0;
  };
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i]!.mot === b[j]) { vider(); i++; j++; }
    else if (j >= b.length || (i < a.length && reste[i + 1]![j]! >= reste[i]![j + 1]!)) ecartes.push(a[i++]!);
    else { venus++; j++; }
  }
  vider();
  return perdus;
}

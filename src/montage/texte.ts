// Ce que le texte dit du montage : phrases, tics, faux départs et phrases redites.
import type { Analyse, Mot } from '../noyau/types.ts';

export type Hesitation = Analyse['hesitations'][number];

const TIC = /^(e+u+h*|heu+|hu+m+|h+m+|mm+h*|e+r+m*|u+h+m*|u+m+)$/;
const FIN = /[.!?…]["»”')\]]*$/;
/** Petits mots qu'on ne répète pas exprès. */
const PETITS = new Set(['je', 'j', 'le', 'la', 'les', 'de', 'des', 'du', 'et', 'on', 'il', 'elle', 'un', 'une', 'ce', 'que', 'qui', 'à', 'a', 'dans', 'pour', 'donc', 'mais', 'the', 'i', 'and', 'to', 'of', 'we']);
const REPRISE_ORALE = /^(non|pardon|zut|mince|attends|je recommence|je reprends|on reprend|on recommence|je la refais|sorry|let me)\b/;

export const normaliser = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '');
export const estTic = (s: string) => TIC.test(normaliser(s));

/** Phrases : coupées à la ponctuation forte et aux respirations de plus de `pause` secondes. */
export function phrases(mots: Mot[], pause = 0.45): Mot[][] {
  const groupes: Mot[][] = [];
  for (const m of mots) {
    const g = groupes.at(-1), avant = g?.at(-1);
    if (!avant || FIN.test(avant.texte) || m.debut - avant.fin > pause) groupes.push([m]);
    else g!.push(m);
  }
  return groupes;
}

function distance(a: string, b: string): number {
  let ligne = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const suivante = [i];
    for (let j = 1; j <= b.length; j++) suivante[j] = Math.min(ligne[j]! + 1, suivante[j - 1]! + 1, ligne[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    ligne = suivante;
  }
  return ligne[b.length]!;
}
const pareils = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && distance(a, b) <= 1);

function communs(a: string[], b: string[]): number {
  const t = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) t[i]![j] = pareils(a[i - 1]!, b[j - 1]!) ? t[i - 1]![j - 1]! + 1 : Math.max(t[i - 1]![j]!, t[i]![j - 1]!);
  return t[a.length]![b.length]!;
}

const debutCommun = (a: string[], b: string[]) => { let n = 0; while (n < a.length && n < b.length && pareils(a[n]!, b[n]!)) n++; return n; };

const hesitation = (mots: Mot[], genre: Hesitation['genre']): Hesitation => ({ debut: mots[0]!.debut, fin: mots.at(-1)!.fin, texte: mots.map((m) => m.texte).join(' '), genre });

export function hesitationsDuTexte(mots: Mot[]): Hesitation[] {
  const rendues: Hesitation[] = mots.filter((m) => estTic(m.texte)).map((m) => hesitation([m], 'tic'));
  const groupes = phrases(mots.filter((m) => !estTic(m.texte))).map((g) => ({ mots: g, t: g.map((m) => normaliser(m.texte)) }));
  const ratees = new Set<number>();

  // La dernière prise gagne : chaque phrase est comparée aux suivantes, et c'est la première qui tombe.
  // Une prise ratée peut s'étaler sur plusieurs phrases (une hésitation au milieu) : on compare tout ce qui
  // va de la phrase i jusqu'à la relance j avec ce qui est dit à partir de j.
  for (let i = 0; i < groupes.length; i++) {
    for (let j = i + 1; j <= i + 4 && j < groupes.length; j++) {
      if (groupes[j]!.mots[0]!.debut - groupes[j - 1]!.mots.at(-1)!.fin > 30) break;
      const avant = groupes.slice(i, j).flatMap((g) => g.t), apres = groupes.slice(j, j + 4).flatMap((g) => g.t);
      const n = avant.length, p = debutCommun(avant, apres);
      const tronquee = n <= 20 && p >= 2 && (p === n || (p === n - 1 && p >= 3)) && apres.length > n;
      let redite = false, relancee = p >= 3 && p / n >= 0.5 && n <= 20, fin = j;
      if (!tronquee && !relancee) {
        // Redite approximative : phrase contre phrase seulement, en sautant une relance comme « non, je recommence ».
        const a = groupes[i]!.t, b = groupes[j]!.t, c = communs(a, b);
        redite = a.length >= 4 && c / a.length >= 0.7 && c / b.length >= 0.45;
        fin = i + 1;
      }
      if (!tronquee && !redite && !relancee) continue;
      for (let k = i; k < fin; k++) {
        ratees.add(k);
        rendues.push(hesitation(groupes[k]!.mots, tronquee ? 'faux-depart' : 'reprise'));
      }
      // « Non, je recommence » entre les deux prises tombe avec la mauvaise.
      for (let k = fin; k < j; k++) {
        if (REPRISE_ORALE.test(groupes[k]!.mots.map((m) => m.texte.toLowerCase()).join(' '))) { ratees.add(k); rendues.push(hesitation(groupes[k]!.mots, 'reprise')); }
      }
      i = j - 1;
      break;
    }
  }

  // À l'intérieur d'une phrase : « je vais vous, je vais vous montrer », « le le ».
  groupes.forEach((g, i) => {
    if (ratees.has(i)) return;
    for (let a = 0; a < g.t.length - 1; a++) {
      for (let b = a + 1; b <= a + 8 && b < g.t.length; b++) {
        const n = debutCommun(g.t.slice(a, b), g.t.slice(b));
        const ecart = b - a;
        const repete = (n >= 3 && n >= ecart - 2) || (n === 2 && ecart === 2) || (n === 1 && ecart === 1 && PETITS.has(g.t[a]!));
        if (!repete) continue;
        rendues.push(hesitation(g.mots.slice(a, b), 'faux-depart'));
        a = b - 1;
        break;
      }
    }
  });
  return rendues.sort((x, y) => x.debut - y.debut);
}

export interface EcartsTexte { manquants: string[]; ajoutes: string[]; changes: { voulu: string; entendu: string }[] }

/** Le texte voulu face à ce qui est entendu, mot à mot, sans tenir compte de la ponctuation, de la casse ni des accents. */
export function ecartsTexte(voulu: string, entendu: string): EcartsTexte {
  const mots = (t: string) => t.normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? [];
  const nu = (m: string) => m.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('œ', 'oe').replaceAll('æ', 'ae');
  const a = mots(voulu), b = mots(entendu), x = a.map(nu), y = b.map(nu);
  // Plus longue suite commune : ce qui reste entre deux mots retrouvés est un écart.
  const reste = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) reste[i]![j] = x[i] === y[j] ? reste[i + 1]![j + 1]! + 1 : Math.max(reste[i + 1]![j]!, reste[i]![j + 1]!);
  const rendu: EcartsTexte = { manquants: [], ajoutes: [], changes: [] };
  const perdus: string[] = [], venus: string[] = [];
  const vider = () => {
    const n = Math.min(perdus.length, venus.length);
    for (let k = 0; k < n; k++) rendu.changes.push({ voulu: perdus[k]!, entendu: venus[k]! });
    rendu.manquants.push(...perdus.slice(n));
    rendu.ajoutes.push(...venus.slice(n));
    perdus.length = venus.length = 0;
  };
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && x[i] === y[j]) { vider(); i++; j++; }
    else if (j >= b.length || (i < a.length && reste[i + 1]![j]! >= reste[i]![j + 1]!)) perdus.push(a[i++]!);
    else venus.push(b[j++]!);
  }
  vider();
  return rendu;
}

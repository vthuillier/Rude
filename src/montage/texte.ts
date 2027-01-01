// Ce que le texte dit du montage : phrases, tics, faux départs et phrases redites.
import type { Analyse, Mot } from '../noyau/types.ts';

export type Hesitation = Analyse['hesitations'][number];

const TIC = /^(e+u+h*|heu+|hu+m+|h+m+|mm+h*|e+r+m*|u+h+m*|u+m+)$/;
const FIN = /[.!?…]["»”')\]]*$/;
/** Petits mots qu'on ne répète pas exprès. */
const PETITS = new Set(['je', 'j', 'le', 'la', 'les', 'de', 'des', 'du', 'et', 'on', 'il', 'elle', 'un', 'une', 'ce', 'que', 'qui', 'à', 'a', 'dans', 'pour', 'donc', 'mais', 'the', 'i', 'and', 'to', 'of', 'we']);
const REPRISE_ORALE = /^(non|pardon|zut|mince|attends|je recommence|je reprends|on reprend|on recommence|je la refais|sorry|let me)\b/;
/** Mots de liaison en tête de phrase : « Et la troisième… » reprend bien « la troisième erreur ». */
const LIAISONS = new Set(['et', 'alors', 'donc', 'mais', 'bon', 'bah', 'ben', 'puis', 'and', 'so']);
/** Une phrase ne s'arrête pas sur ces mots : elle a été abandonnée. */
const SUSPENDUS = new Set(['de', 'd', 'du', 'des', 'le', 'la', 'les', 'un', 'une', 'a', 'au', 'et', 'que', 'qui', 'mon', 'ton', 'son', 'ma', 'ce', 'cette', 'pour', 'avec', 'dans', 'sur', 'je', 'parce', 'the', 'of', 'to', 'and']);
const COUPEE = /(…|\.\.\.|[—–-])["»”')\]]*$/;
/**
 * La phrase s'arrête sur deux à quatre mots qu'elle vient de dire, à un mot près (« n'était pas, il n'était pas »).
 * Plus loin dans la phrase, ce serait aussi « il y a le pain, il y a le vin ».
 */
const begaie = (t: string[]) => [2, 3, 4].some((n) => [0, 1].some((trou) => t.length >= 2 * n + trou && t.slice(-n).every((m, k) => m === t[t.length - 2 * n - trou + k])));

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

/**
 * Ne coupe que sur un signe de trébuchement (phrase suspendue, « euh », bégaiement, « je recommence », prise refaite
 * à l'identique). Une répétition qui peut être voulue (« Il y a… Il y a… ») est seulement signalée : `a-verifier`.
 */
export function hesitationsDuTexte(mots: Mot[]): Hesitation[] {
  const rendues: Hesitation[] = mots.filter((m) => estTic(m.texte)).map((m) => hesitation([m], 'tic'));
  const groupes = phrases(mots.filter((m) => !estTic(m.texte))).map((g) => {
    const t = g.map((m) => normaliser(m.texte));
    const liaison = t.findIndex((m) => !LIAISONS.has(m));
    return { mots: g, t, sens: t.slice(Math.max(0, liaison)), orale: REPRISE_ORALE.test(g.map((m) => m.texte.toLowerCase()).join(' ')) };
  });
  const ticEntre = (debut: number, fin: number) => mots.some((m) => estTic(m.texte) && m.debut >= debut && m.debut < fin);
  const ratees = new Set<number>();

  // La dernière prise gagne : chaque phrase est comparée aux suivantes, et c'est la première qui tombe.
  // Une prise ratée peut s'étaler sur plusieurs phrases (une hésitation au milieu) : on compare tout ce qui
  // va de la phrase i jusqu'à la relance j avec ce qui est dit à partir de j.
  for (let i = 0; i < groupes.length; i++) {
    let doute = false;
    for (let j = i + 1; j <= i + 4 && j < groupes.length; j++) {
      const relance = groupes[j]!;
      const pause = relance.mots[0]!.debut - groupes[j - 1]!.mots.at(-1)!.fin;
      if (pause > 30) break;
      const avant = groupes.slice(i, j).flatMap((g) => g.sens), apres = groupes.slice(j, j + 4).flatMap((g) => g.sens);
      const n = avant.length, p = debutCommun(avant, apres);
      // La dernière phrase de la prise, sans compter « non, je recommence ».
      const derniere = groupes.slice(i, j).findLast((g) => !g.orale) ?? groupes[i]!;
      const bout = derniere.mots.at(-1)!.texte;
      const coupee = COUPEE.test(bout), achevee = !coupee && FIN.test(bout), virgule = /,["»”')\]]*$/.test(bout);
      const marque = relance.orale || groupes.slice(i + 1, j).some((g) => g.orale);
      const signe = marque || ticEntre(groupes[i]!.mots[0]!.debut, relance.mots[0]!.debut) || groupes.slice(i, j).some((g) => begaie(g.t)) || (!achevee && SUSPENDUS.has(avant.at(-1)!));
      // Redite approximative : phrase contre phrase seulement.
      const a = groupes[i]!.sens, b = relance.sens, c = communs(a, b);
      const proche = a.length >= 4 && c / a.length >= 0.7 && c / b.length >= 0.45;

      let genre: Hesitation['genre'] | undefined, fin = j;
      // Deux mots seulement (« And I wonder… ») : il faut en plus un signe.
      if (n <= 20 && apres.length > n && p === n && (p >= 3 || (p === 2 && signe))) genre = achevee && n >= 5 ? 'reprise' : 'faux-depart';
      else if (!achevee && n <= 20 && p >= 3 && (signe || (!coupee && !virgule && (p / n >= 0.5 || p === n - 1)))) genre = 'faux-depart';
      else if (proche && (signe || pause >= 1) && pareils(a.at(-1)!, b.at(-1)!)) { genre = 'reprise'; fin = i + 1; }
      else if (proche || (p === 2 && n === 2) || (n <= 20 && p >= 3 && p / n >= 0.4)) doute = true;
      if (!genre) continue;

      for (let k = i; k < fin; k++) {
        ratees.add(k);
        rendues.push(hesitation(groupes[k]!.mots, genre));
      }
      // « Non, je recommence » entre les deux prises tombe avec la mauvaise.
      for (let k = fin; k < j; k++) {
        if (groupes[k]!.orale) { ratees.add(k); rendues.push(hesitation(groupes[k]!.mots, 'reprise')); }
      }
      i = j - 1;
      doute = false;
      break;
    }
    if (doute) rendues.push(hesitation(groupes[i]!.mots, 'a-verifier'));
  }

  // À l'intérieur d'une phrase : « je vais vous, je vais vous montrer », « le le ».
  groupes.forEach((g, i) => {
    if (ratees.has(i)) return;
    for (let a = 0; a < g.t.length - 1; a++) {
      for (let b = a + 1; b <= a + 8 && b < g.t.length; b++) {
        const n = debutCommun(g.t.slice(a, b), g.t.slice(b));
        const ecart = b - a;
        // Au mot près ; sinon « il y a le pain, il y a le vin » a la même allure qu'un faux départ.
        const exact = n === ecart;
        const presque = !exact && n >= 3 && n >= ecart - 2;
        if (!presque && !(exact && (ecart > 1 || PETITS.has(g.t[a]!)))) continue;
        const sur = (exact && (ecart !== 2 || PETITS.has(g.t[a]!))) || SUSPENDUS.has(g.t[b - 1]!) || ticEntre(g.mots[a]!.debut, g.mots[b]!.debut);
        rendues.push(hesitation(g.mots.slice(a, b), sur ? 'faux-depart' : 'a-verifier'));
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

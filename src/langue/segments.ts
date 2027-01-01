// Des mots horodatés aux segments de sous-titres : courts, coupés aux ponctuations et aux silences.
import type { Mot, Segment } from '../noyau/types.ts';

export const LIGNE_MAX = 42;
export const DUREE_SEGMENT_MAX = 7;
/** Un silence plus long que cela sépare deux segments. */
const SILENCE = 0.5;

const FIN_DE_PHRASE = /[.!?…]["»”')\]]*$/;
const PONCTUATION = /[.!?…,;:—–]["»”')\]]*$/;
/** Petits mots qu'il vaut mieux ne pas laisser en bout de ligne. */
export const ACCROCHES = /^(le|la|les|un|une|des|du|de|à|au|aux|et|ou|en|ce|ces|son|sa|ses|que|qui|the|a|an|of|to|and)$/i;

const texteDe = (mots: Mot[]) => mots.map((m) => m.texte).join(' ');
export const segmentDe = (mots: Mot[]): Segment => ({ texte: texteDe(mots), debut: mots[0]!.debut, fin: mots.at(-1)!.fin, mots });

/** Coupe en deux au meilleur endroit (ponctuation, respiration, équilibre) tant que ça dépasse. */
function raccourcir(mots: Mot[]): Mot[][] {
  if (mots.length < 2 || (texteDe(mots).length <= LIGNE_MAX && mots.at(-1)!.fin - mots[0]!.debut <= DUREE_SEGMENT_MAX)) return [mots];
  let coupe = 1;
  let meilleur = Infinity;
  for (let i = 1; i < mots.length; i++) {
    const avant = mots[i - 1]!;
    const note = Math.abs(texteDe(mots.slice(0, i)).length - texteDe(mots.slice(i)).length)
      - (PONCTUATION.test(avant.texte) ? 20 : 0)
      - Math.max(0, Math.min(mots[i]!.debut - avant.fin, 0.5)) * 30
      + (ACCROCHES.test(avant.texte) ? 12 : 0);
    if (note < meilleur) { meilleur = note; coupe = i; }
  }
  return [...raccourcir(mots.slice(0, coupe)), ...raccourcir(mots.slice(coupe))];
}

export function decouper(mots: Mot[]): Segment[] {
  const groupes: Mot[][] = [];
  let groupe: Mot[] = [];
  for (const mot of mots) {
    const avant = groupe.at(-1);
    if (avant && (FIN_DE_PHRASE.test(avant.texte) || mot.debut - avant.fin > SILENCE || mot.locuteur !== avant.locuteur)) { groupes.push(groupe); groupe = []; }
    groupe.push(mot);
  }
  if (groupe.length) groupes.push(groupe);
  return groupes.flatMap(raccourcir).map(segmentDe);
}

const ms = (t: number) => Math.round(t * 1000) / 1000;

/** Range par début et supprime les chevauchements (deux voix qui se recouvrent). */
export function ranger(segments: Segment[]): Segment[] {
  const tries = [...segments].sort((a, b) => a.debut - b.debut);
  return tries.map((s, i) => {
    const limite = Math.max(tries[i + 1]?.debut ?? Infinity, s.debut + 0.05);
    const borner = (t: number) => ms(Math.min(t, limite));
    return { texte: s.texte, debut: ms(s.debut), fin: borner(s.fin), mots: s.mots.map((m) => ({ ...m, debut: borner(m.debut), fin: borner(m.fin) })) };
  });
}

/** Répartit la durée d'un segment entre les mots d'un nouveau texte, selon leur longueur. */
export function repartir(texte: string, debut: number, fin: number): Segment {
  const mots: string[] = [];
  let avant = '';
  for (const brut of texte.trim().split(/\s+/)) {
    // Une ponctuation isolée (« ! », « : ») reste avec son mot.
    if (/[\p{L}\p{N}]/u.test(brut)) { mots.push(avant + brut); avant = ''; }
    else if (/^[«“([¿¡—–]+$/.test(brut) || !mots.length) avant += `${brut} `;
    else mots[mots.length - 1] += ` ${brut}`;
  }
  if (!mots.length) mots.push(avant.trim());
  const total = mots.reduce((n, m) => n + m.length + 1, 0);
  let fait = 0;
  return {
    texte: mots.join(' '), debut, fin,
    mots: mots.map((m) => {
      const d = debut + ((fin - debut) * fait) / total;
      fait += m.length + 1;
      return { texte: m, debut: ms(d), fin: ms(debut + ((fin - debut) * fait) / total) };
    }),
  };
}

/** Un fichier écrit à la main ou traduit ailleurs peut n'avoir que des phrases : mêmes mots estimés que partout. */
export const avecMots = (segments: Segment[]): Segment[] => segments.map((s) => (s.mots?.length ? s : { ...s, mots: repartir(s.texte, s.debut, s.fin).mots }));

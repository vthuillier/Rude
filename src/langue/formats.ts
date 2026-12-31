// Export SRT, WebVTT et texte suivi.
import type { Mot, Segment } from '../noyau/types.ts';
import { ACCROCHES, LIGNE_MAX, repartir } from './segments.ts';

function horodatage(t: number, virgule: string): string {
  const total = Math.max(0, Math.round(t * 1000));
  const n = (v: number, l = 2) => String(v).padStart(l, '0');
  return `${n(Math.floor(total / 3_600_000))}:${n(Math.floor(total / 60_000) % 60)}:${n(Math.floor(total / 1000) % 60)}${virgule}${n(total % 1000, 3)}`;
}

/** L'espace française de « ? ! : ; » et des guillemets ne coupe pas. */
const jetons = (texte: string) => texte.replace(/ (?=[?!:;»])|(?<=«) /g, '\u0001').split(/[ \t\r\n]+/).filter(Boolean).map((m) => m.replaceAll('\u0001', ' '));

/** Meilleur point de coupe d'une suite de mots : équilibre, ponctuation, pas de mot-outil en bout. */
function coupure(mots: string[], convient: (avant: string, apres: string) => boolean): number | undefined {
  let choix: number | undefined, meilleur = Infinity;
  for (let i = 1; i < mots.length; i++) {
    const avant = mots.slice(0, i).join(' '), apres = mots.slice(i).join(' ');
    if (!convient(avant, apres)) continue;
    const note = Math.abs(avant.length - apres.length) - (/[.!?…,;:]$/.test(avant) ? 10 : 0) + (ACCROCHES.test(mots[i - 1]!) ? 15 : 0);
    if (note < meilleur) { meilleur = note; choix = i; }
  }
  return choix;
}

/** Retour à la ligne entre les mots : deux lignes équilibrées quand cela suffit. */
export function enLignes(texte: string, largeur = LIGNE_MAX): string {
  const mots = jetons(texte);
  if (mots.join(' ').length <= largeur) return mots.join(' ');
  const deux = coupure(mots, (a, b) => a.length <= largeur && b.length <= largeur);
  if (deux !== undefined) return `${mots.slice(0, deux).join(' ')}\n${mots.slice(deux).join(' ')}`;
  const lignes: string[] = [];
  for (const mot of mots) {
    const courante = lignes.at(-1);
    if (courante !== undefined && courante.length + mot.length + 1 <= largeur) lignes[lignes.length - 1] = `${courante} ${mot}`;
    else lignes.push(mot);
  }
  return lignes.join('\n');
}

/** Un segment de plus de deux lignes en devient plusieurs, calés sur ses mots. */
function deuxLignes(s: Segment): Segment[] {
  if (enLignes(s.texte).split('\n').length <= 2) return [s];
  const mots: Mot[] = s.mots?.map((m) => m.texte).join(' ') === s.texte ? s.mots : repartir(s.texte, s.debut, s.fin).mots;
  const i = coupure(mots.map((m) => m.texte), () => true);
  if (i === undefined) return [s];
  const milieu = mots[i]!.debut;
  const partie = (liste: Mot[], debut: number, fin: number): Segment => ({ texte: liste.map((m) => m.texte).join(' '), debut, fin, mots: liste });
  return [...deuxLignes(partie(mots.slice(0, i), s.debut, milieu)), ...deuxLignes(partie(mots.slice(i), milieu, s.fin))];
}

/** Un segment sans texte ou sans durée n'a pas de sens pour un lecteur. */
const affichables = (segments: Segment[]) => segments.filter((s) => s.texte.trim() && s.fin > s.debut).flatMap(deuxLignes);

export const versSrt = (segments: Segment[]) =>
  affichables(segments).map((s, i) => `${i + 1}\n${horodatage(s.debut, ',')} --> ${horodatage(s.fin, ',')}\n${enLignes(s.texte)}\n`).join('\n');

const echapper = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const versVtt = (segments: Segment[]) =>
  ['WEBVTT\n', ...affichables(segments).map((s) => `${horodatage(s.debut, '.')} --> ${horodatage(s.fin, '.')}\n${echapper(enLignes(s.texte))}\n`)].join('\n');

/** Texte suivi, pour une description ; un long silence ouvre un paragraphe. */
export function versTxt(segments: Segment[]): string {
  let texte = '', fin = 0;
  for (const s of segments) {
    if (!s.texte.trim()) continue;
    texte += (texte ? (s.debut - fin > 1.5 ? '\n\n' : ' ') : '') + s.texte.trim();
    fin = s.fin;
  }
  return `${texte}\n`;
}

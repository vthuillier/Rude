// Lecture des fichiers SRT et WebVTT venus d'ailleurs.
import type { Segment } from '../noyau/types.ts';
import { ranger, repartir } from './segments.ts';

const TEMPS = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d+))?\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d+))?/;
const ENTITES: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: '\u00a0', quot: '"', apos: "'", '#39': "'", lrm: '', rlm: '' };

/** UTF-8, sinon l'encodage des vieux fichiers Windows. */
function decoder(octets: Uint8Array): string {
  if (octets[0] === 0xff && octets[1] === 0xfe) return new TextDecoder('utf-16le').decode(octets);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(octets); } catch { return new TextDecoder('windows-1252').decode(octets); }
}

export function lireSrtVtt(octets: Uint8Array): Segment[] {
  const lignes = decoder(octets).replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const repliques: { texte: string; debut: number; fin: number }[] = [];
  const secondes = (h: string | undefined, m: string, s: string, ms = '0') => Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(`0.${ms}`);
  for (let i = 0; i < lignes.length; i++) {
    // Un commentaire WebVTT peut contenir une flèche : on le saute en entier.
    if (/^(NOTE|STYLE|REGION)(\s|$)/.test(lignes[i]!)) { while (lignes[i]?.trim()) i++; continue; }
    const t = TEMPS.exec(lignes[i]!);
    if (!t) continue;
    const texte: string[] = [];
    while (lignes[i + 1]?.trim() && !TEMPS.test(lignes[i + 1]!)) texte.push(lignes[++i]!);
    // Sans ligne vide entre deux répliques, le numéro de la suivante a été pris avec.
    if (TEMPS.test(lignes[i + 1] ?? '') && /^\d+$/.test(texte.at(-1)?.trim() ?? '')) texte.pop();
    const propre = texte.join(' ').replace(/<[^>]*>|\{\\[^}]*\}/g, '').replace(/&(amp|lt|gt|nbsp|quot|apos|#39|lrm|rlm);/g, (_, e: string) => ENTITES[e]!).replace(/[ \t]+/g, ' ').trim();
    const debut = secondes(t[1], t[2]!, t[3]!, t[4]), fin = secondes(t[5], t[6]!, t[7]!, t[8]);
    if (propre && fin > debut) repliques.push({ texte: propre, debut, fin });
  }
  repliques.sort((a, b) => a.debut - b.debut);
  // Deux répliques affichées ensemble (deux voix) n'en font qu'une.
  const jointes: typeof repliques = [];
  for (const r of repliques) {
    const avant = jointes.at(-1);
    if (avant && r.debut - avant.debut <= 0.05) Object.assign(avant, { texte: `${avant.texte} ${r.texte}`, fin: Math.max(avant.fin, r.fin) });
    else jointes.push(r);
  }
  return ranger(jointes.map((r) => repartir(r.texte, r.debut, r.fin)));
}

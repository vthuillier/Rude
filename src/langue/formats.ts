// Export SRT et WebVTT.
import type { Segment } from '../noyau/types.ts';
import { LIGNE_MAX } from './segments.ts';

function horodatage(t: number, virgule: string): string {
  const total = Math.max(0, Math.round(t * 1000));
  const n = (v: number, l = 2) => String(v).padStart(l, '0');
  return `${n(Math.floor(total / 3_600_000))}:${n(Math.floor(total / 60_000) % 60)}:${n(Math.floor(total / 1000) % 60)}${virgule}${n(total % 1000, 3)}`;
}

/** Retour à la ligne entre les mots : une traduction peut dépasser la largeur. */
export function enLignes(texte: string, largeur = LIGNE_MAX): string {
  const lignes: string[] = [];
  for (const mot of texte.split(/[ \t\r\n]+/).filter(Boolean)) {
    const courante = lignes.at(-1);
    if (courante !== undefined && courante.length + mot.length + 1 <= largeur) lignes[lignes.length - 1] = `${courante} ${mot}`;
    else lignes.push(mot);
  }
  return lignes.join('\n');
}

/** Un segment sans texte ou sans durée n'a pas de sens pour un lecteur. */
const affichables = (segments: Segment[]) => segments.filter((s) => s.texte.trim() && s.fin > s.debut);

export const versSrt = (segments: Segment[]) =>
  affichables(segments).map((s, i) => `${i + 1}\n${horodatage(s.debut, ',')} --> ${horodatage(s.fin, ',')}\n${enLignes(s.texte)}\n`).join('\n');

const echapper = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export const versVtt = (segments: Segment[]) =>
  ['WEBVTT\n', ...affichables(segments).map((s) => `${horodatage(s.debut, '.')} --> ${horodatage(s.fin, '.')}\n${echapper(enLignes(s.texte))}\n`)].join('\n');

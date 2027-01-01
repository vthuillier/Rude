// Contrôle qualité des sous-titres : ce qu'un spectateur ne pourrait pas lire, ou qui ne colle pas à la vidéo.
import type { Segment } from '../noyau/types.ts';
import { nu } from '../rendu/soustitres.ts';
import { avecMots } from './segments.ts';

/** Caractères par seconde au-delà desquels on ne lit plus confortablement. */
export const VITESSE_MAX = 21;
/** Mot à mot, l'œil suit la voix : un débit parlé rapide reste lisible. */
const VITESSE_MAX_MOTS = 30;
export const DUREE_MIN = 0.7;
const TROU_MAX = 4;

export interface Probleme { genre: 'vitesse' | 'court' | 'chevauchement' | 'trou' | 'hors-duree' | 'inconnu'; segment: number; t: number; texte: string; detail: string }

const parties = (texte: string) => texte.split(/[\s'’\-]+/).map(nu).filter(Boolean);

export function relireSegments(segments: Segment[], { duree = 0, voix, motAMot = false }: { duree?: number; voix?: string[] | undefined; motAMot?: boolean } = {}): Probleme[] {
  const connus = voix?.length ? new Set(voix.flatMap(parties)) : null;
  const problemes: Probleme[] = [];
  const max = motAMot ? VITESSE_MAX_MOTS : VITESSE_MAX;
  avecMots(segments).forEach((s, i) => {
    const noter = (genre: Probleme['genre'], detail: string) => problemes.push({ genre, segment: i + 1, t: s.debut, texte: s.texte, detail });
    const long = s.fin - s.debut, avant = segments[i - 1];
    if (long < DUREE_MIN) noter('court', `affiché ${long.toFixed(2)} s, ${DUREE_MIN} s au moins`);
    else if (s.texte.length / long > max) noter('vitesse', `${Math.round(s.texte.length / long)} caractères par seconde, ${max} au plus`);
    if (avant && s.debut < avant.fin - 0.001) noter('chevauchement', `commence ${(avant.fin - s.debut).toFixed(2)} s avant la fin du précédent`);
    if (avant && s.debut - avant.fin > TROU_MAX) noter('trou', `${(s.debut - avant.fin).toFixed(1)} s sans sous-titres avant : silence voulu ?`);
    const fin = Math.max(s.fin, ...s.mots.map((m) => m.fin));
    if (duree > 0 && fin > duree + 0.05) noter('hors-duree', `va jusqu’à ${fin.toFixed(2)} s, la vidéo finit à ${duree.toFixed(2)} s`);
    if (connus) {
      const absents = parties(s.texte).filter((m) => !connus.has(m));
      if (absents.length) noter('inconnu', `absent du texte de la voix : ${absents.join(', ')}`);
    }
  });
  return problemes;
}

// Ce qu'un calque `code` entend à un instant : fonctions pures, le résultat ne dépend que du temps.
import type { InfosSon, PisteSon, Rythme } from '../noyau/types.ts';

/** Tolérance d'un temps atteint : la même que pour la visibilité des calques. */
const EPS = 5e-4;

/**
 * Instant de la source entendu à l'instant `t` du montage, ou null si la piste ne joue pas.
 * Même lecture que le mixage (audio.ts) : `dureeSource` est la durée du son analysé.
 * `tour` compte les reprises d'une piste en boucle.
 */
export function instantSource(piste: PisteSon, dureeSource: number, t: number): { s: number; tour: number } | null {
  const depart = piste.depart ?? 0, vitesse = piste.vitesse ?? 1;
  const longueur = dureeSource - depart;
  const duree = piste.duree ?? (piste.boucle ? Infinity : longueur / vitesse);
  const u = t - piste.debut;
  if (longueur <= 0 || u < -EPS || u >= duree - EPS) return null;
  // Secondes de la source parcourues.
  const ecoule = Math.max(0, u) * vitesse;
  if (!piste.boucle) return ecoule < longueur ? { s: depart + ecoule, tour: 0 } : null;
  const tour = Math.floor((ecoule + EPS) / longueur);
  return { s: depart + Math.max(0, ecoule - tour * longueur), tour };
}

/** Valeur d'une enveloppe à `s` secondes, entre les deux mesures voisines. */
export function interpoler(valeurs: number[], cadence: number, s: number): number {
  if (!valeurs.length) return 0;
  const x = Math.min(Math.max(s * cadence, 0), valeurs.length - 1);
  const i = Math.floor(x);
  const a = valeurs[i]!;
  return a + ((valeurs[i + 1] ?? a) - a) * (x - i);
}

/** Dernier des instants triés qui ne dépasse pas `s` : son rang, ou -1. */
function rangAvant(instants: number[], s: number): number {
  let a = 0, b = instants.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (instants[m]! <= s + EPS) a = m + 1;
    else b = m;
  }
  return a - 1;
}

/** Secondes depuis le dernier événement réellement entendu ; Infinity s'il n'y en a pas encore eu. */
function depuis(instants: number[], depart: number, fin: number, position: { s: number; tour: number }): number {
  const dernier = instants[rangAvant(instants, position.s)];
  if (dernier !== undefined && dernier >= depart - EPS) return Math.max(0, position.s - dernier);
  if (!position.tour) return Infinity;
  // Rien depuis la reprise de la boucle : le dernier du tour précédent.
  const avant = instants[rangAvant(instants, fin - 2 * EPS)];
  return avant !== undefined && avant >= depart - EPS ? position.s - depart + (fin - avant) : Infinity;
}

/** Hors de la piste : intensités et tempo à 0, et aucun temps ni aucune attaque passés (Infinity). */
export function sonA(rythme: Rythme, attaques: number[], piste: PisteSon, t: number): InfosSon {
  const position = instantSource(piste, rythme.duree, t);
  if (!position) return { volume: 0, graves: 0, mediums: 0, aigus: 0, depuisTemps: Infinity, depuisAttaque: Infinity, tempo: 0 };
  const { volume, graves, mediums, aigus } = rythme.enveloppes;
  const a = (v: number[]) => interpoler(v, rythme.cadence, position.s);
  const depart = piste.depart ?? 0, vitesse = piste.vitesse ?? 1;
  return {
    volume: a(volume), graves: a(graves), mediums: a(mediums), aigus: a(aigus),
    depuisTemps: depuis(rythme.temps, depart, rythme.duree, position) / vitesse,
    depuisAttaque: depuis(attaques, depart, rythme.duree, position) / vitesse,
    tempo: rythme.tempo * vitesse,
  };
}

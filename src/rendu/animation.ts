// Courbes, clés et effets : l'état d'un calque à un instant.
import type { Calque, Cle, Courbe, Effet, Passage } from '../noyau/types.ts';

export const borner = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));
export const melanger = (a: number, b: number, p: number) => a + (b - a) * p;

const rebond = (p: number) => {
  const n = 7.5625, d = 2.75;
  if (p < 1 / d) return n * p * p;
  if (p < 2 / d) return n * (p -= 1.5 / d) * p + 0.75;
  if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + 0.9375;
  return n * (p -= 2.625 / d) * p + 0.984375;
};

const COURBES: Record<Courbe, (p: number) => number> = {
  lineaire: (p) => p,
  douce: (p) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2),
  entree: (p) => p * p * p,
  sortie: (p) => 1 - (1 - p) ** 3,
  rebond,
  elastique: (p) => (p <= 0 ? 0 : p >= 1 ? 1 : 2 ** (-10 * p) * Math.sin((p * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
};

export const courber = (courbe: Courbe, p: number) => COURBES[courbe](borner(p));

/** La courbe d'une clé est celle du trajet qui y arrive. */
export function valeurCles(cles: Cle[] | undefined, t: number, defaut: number): number {
  if (!cles?.length) return defaut;
  let avant: Cle | undefined, apres: Cle | undefined;
  for (const c of cles) {
    if (c.t <= t) { if (!avant || c.t >= avant.t) avant = c; }
    else if (!apres || c.t < apres.t) apres = c;
  }
  if (!avant) return apres!.v;
  if (!apres) return avant.v;
  return melanger(avant.v, apres.v, courber(apres.courbe ?? 'lineaire', (t - avant.t) / (apres.t - avant.t)));
}

export interface Etat {
  x: number; y: number; echelle: number; rotation: number; opacite: number; flou: number;
  /** Glissement, en part de la distance nécessaire pour sortir du cadre (signée). */
  glisseX: number; glisseY: number;
  /** Portion visible de la boîte, de 0 à 1. */
  volet: { x0: number; y0: number; x1: number; y1: number } | null;
}

/** `p` va de 0 (absent) à 1 (en place). La sortie se joue comme l'entrée à l'envers. */
function appliquer(etat: Etat, effet: Effet, p: number, sortie: boolean): void {
  const q = borner(p);
  switch (effet) {
    case 'fondu': etat.opacite *= q; break;
    case 'zoom': etat.echelle *= Math.max(0, 0.5 + 0.5 * p); etat.opacite *= borner(p * 2); break;
    case 'rebond': etat.echelle *= Math.max(0, 0.3 + 0.7 * p); etat.opacite *= borner(p * 4); break;
    case 'flou': etat.flou += (1 - q) * 0.05; etat.opacite *= borner(p * 2); break;
    // Le nom donne le sens du mouvement : « glisser-haut » entre par le bas et sort par le haut.
    case 'glisser-haut': etat.glisseY += (1 - p) * (sortie ? -1 : 1); break;
    case 'glisser-bas': etat.glisseY += (1 - p) * (sortie ? 1 : -1); break;
    case 'glisser-gauche': etat.glisseX += (1 - p) * (sortie ? -1 : 1); break;
    case 'glisser-droite': etat.glisseX += (1 - p) * (sortie ? 1 : -1); break;
    default: {
      const v = (etat.volet ??= { x0: 0, y0: 0, x1: 1, y1: 1 });
      // Le bord avance dans le sens nommé : il découvre à l'entrée, efface à la sortie.
      if (effet === 'balayage-droite') { if (sortie) v.x0 = 1 - q; else v.x1 = q; }
      else if (effet === 'balayage-gauche') { if (sortie) v.x1 = q; else v.x0 = 1 - q; }
      else if (effet === 'balayage-bas') { if (sortie) v.y0 = 1 - q; else v.y1 = q; }
      else { if (sortie) v.y1 = q; else v.y0 = 1 - q; }
    }
  }
}

const avancement = (passage: Passage, ecoule: number) =>
  courber(passage.courbe ?? (passage.effet === 'rebond' ? 'rebond' : 'douce'), ecoule / passage.duree);

/** `t` : secondes depuis le début du calque. */
export function etatDe(c: Calque, t: number): Etat {
  const k = c.cles ?? {};
  const etat: Etat = {
    x: valeurCles(k.x, t, c.x ?? 0.5),
    y: valeurCles(k.y, t, c.y ?? 0.5),
    echelle: valeurCles(k.echelle, t, c.echelle ?? 1),
    rotation: valeurCles(k.rotation, t, c.rotation ?? 0),
    opacite: valeurCles(k.opacite, t, c.opacite ?? 1),
    flou: valeurCles(k.flou, t, c.flou ?? 0),
    glisseX: 0, glisseY: 0, volet: null,
  };
  if (c.entree && t < c.entree.duree) appliquer(etat, c.entree.effet, avancement(c.entree, t), false);
  if (c.sortie && c.duree - t < c.sortie.duree) appliquer(etat, c.sortie.effet, avancement(c.sortie, c.duree - t), true);
  etat.opacite = borner(etat.opacite);
  return etat;
}

/** Plus grande échelle atteinte : fixe la définition des médias à préparer. */
export const echelleMax = (c: Calque) => Math.max(c.cles?.echelle?.length ? Math.max(...c.cles.echelle.map((k) => k.v)) : (c.echelle ?? 1), 0.01);

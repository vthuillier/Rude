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

/** Nombre fixe de 0 à 1 tiré de deux entiers : le « hasard » du rendu reste reproductible. */
export function hasard(a: number, b = 0): number {
  let n = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = Math.imul(n ^ (n >>> 16), 1911520717);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
}

/** Bruit lisse de -1 à 1 : une valeur tirée par unité de `u`, raccordées en douceur. */
function bruit(u: number, graine: number): number {
  const i = Math.floor(u), p = u - i;
  return melanger(hasard(i, graine), hasard(i + 1, graine), p * p * (3 - 2 * p)) * 2 - 1;
}

/** Tremblement de caméra : deux bruits superposés par axe, l'amplitude reste entre -force et force. */
export function tremblement(t: number, force: number, frequence = 8, graine = 0): { x: number; y: number } {
  const axe = (g: number) => force * (0.75 * bruit(t * frequence, g) + 0.25 * bruit(t * frequence * 2.3, g + 1));
  return { x: axe(graine), y: axe(graine + 7) };
}

export interface Etat {
  x: number; y: number; echelle: number; rotation: number; opacite: number; flou: number;
  /** Glissement, en part de la distance nécessaire pour sortir du cadre (signée). */
  glisseX: number; glisseY: number;
  /** Portion visible de la boîte, de 0 à 1. */
  volet: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Ouverture du cercle et des bandes, de 0 à 1 ; null : sans découpe. */
  iris: number | null; volets: number | null;
  /** Force (0 à 1) et graine des tranches décalées. */
  glitch: { force: number; graine: number } | null;
  /** Traînées : déplacement pendant la pose (en unités de glissement) et étirement depuis le centre. */
  file: number; radial: number;
  /** Secousse, en fractions du petit côté, et son amplitude à cet instant. */
  trem: { x: number; y: number; amplitude: number } | null;
}

/** `p` va de 0 (absent) à 1 (en place). La sortie se joue comme l'entrée à l'envers. */
function appliquer(etat: Etat, effet: Effet, p: number, sortie: boolean, avant: number, t: number): void {
  const q = borner(p);
  switch (effet) {
    case 'iris': etat.iris = q; break;
    case 'volets': etat.volets = q; break;
    case 'zoom-flou': etat.echelle *= 1 + (1 - p) * 0.5; etat.radial += (1 - q) * 0.3; etat.opacite *= borner(p * 2.5); break;
    case 'rotation': etat.echelle *= Math.max(0, 0.3 + 0.7 * p); etat.rotation += (1 - p) * (sortie ? 90 : -90); etat.opacite *= borner(p * 3); break;
    case 'glitch': if (q < 1) etat.glitch = { force: 1 - q, graine: Math.floor(t * 20) }; etat.opacite *= borner(p * 4); break;
    case 'file-gauche': case 'file-droite': {
      const sens = (effet === 'file-gauche') !== sortie ? 1 : -1;
      etat.glisseX += (1 - p) * sens;
      etat.file += (avant - p) * sens;
      break;
    }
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

const COURBE_DE: Partial<Record<Effet, Courbe>> = { rebond: 'rebond', 'zoom-flou': 'sortie', glitch: 'lineaire' };
const avancement = (passage: Passage, ecoule: number) =>
  courber(passage.courbe ?? COURBE_DE[passage.effet] ?? 'douce', ecoule / passage.duree);
/** Durée de pose qui donne la longueur des traînées. */
const POSE = 1 / 30;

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
    glisseX: 0, glisseY: 0, volet: null, iris: null, volets: null, glitch: null, file: 0, radial: 0, trem: null,
  };
  if (c.entree && t < c.entree.duree) appliquer(etat, c.entree.effet, avancement(c.entree, t), false, avancement(c.entree, t - POSE), t);
  const reste = c.duree - t;
  if (c.sortie && reste < c.sortie.duree) appliquer(etat, c.sortie.effet, avancement(c.sortie, reste), true, avancement(c.sortie, reste + POSE), t);
  if (c.secousse) {
    const { force, frequence, amorti = 0 } = c.secousse;
    const amplitude = force * Math.exp(-amorti * t);
    // Graine tirée de l'id : deux calques ne tremblent pas à l'unisson.
    const graine = Array.from(c.id).reduce((n, l) => (Math.imul(n, 31) + l.charCodeAt(0)) | 0, 7);
    etat.trem = { ...tremblement(t, amplitude, frequence, graine), amplitude };
  }
  etat.opacite = borner(etat.opacite);
  return etat;
}

/** Plus grande échelle atteinte : fixe la définition des médias à préparer. */
export const echelleMax = (c: Calque) => Math.max(c.cles?.echelle?.length ? Math.max(...c.cles.echelle.map((k) => k.v)) : (c.echelle ?? 1), 0.01);

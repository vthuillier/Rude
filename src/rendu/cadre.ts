// Cadre mobile dans une vidéo : quelle partie de la source est montrée à chaque instant, et ce qu'il faut décoder.
import type { CleCadre } from '../noyau/types.ts';
import { borner, courber, melanger } from './animation.ts';

/** Rectangle en fractions de la source. */
export interface Fenetre { x: number; y: number; l: number; h: number }

/** Plus grande fenêtre aux proportions de la boîte, en fractions de la source (zoom 1). */
export function fenetreDeBase(boite: { l: number; h: number }, source: { largeur: number; hauteur: number }): { l: number; h: number } {
  const rapport = boite.l / boite.h / (source.largeur / source.hauteur);
  return rapport < 1 ? { l: rapport, h: 1 } : { l: 1, h: 1 / rapport };
}

/** La fenêtre d'une clé : centrée sur le point visé, repoussée à l'intérieur de la source. */
function fenetreDe(c: CleCadre, base: { l: number; h: number }): Fenetre {
  const zoom = Math.max(1, c.zoom);
  const l = base.l / zoom, h = base.h / zoom;
  return { x: borner(c.x - l / 2, 0, 1 - l), y: borner(c.y - h / 2, 0, 1 - h), l, h };
}

/**
 * On interpole les rectangles, pas le point visé : entre deux fenêtres situées dans la source, toutes les
 * intermédiaires le sont aussi, sans rupture de vitesse quand le mouvement longe un bord.
 */
export function fenetreA(cles: CleCadre[], t: number, base: { l: number; h: number }): Fenetre {
  let avant: CleCadre | undefined, apres: CleCadre | undefined;
  for (const c of cles) {
    if (c.t <= t) { if (!avant || c.t >= avant.t) avant = c; }
    else if (!apres || c.t < apres.t) apres = c;
  }
  if (!avant) return fenetreDe(apres!, base);
  const a = fenetreDe(avant, base);
  if (!apres) return a;
  const b = fenetreDe(apres, base);
  const p = courber(apres.courbe ?? 'lineaire', (t - avant.t) / (apres.t - avant.t));
  // La courbe élastique dépasse sa cible : on garde la fenêtre dans la source.
  const l = Math.min(1, base.l, melanger(a.l, b.l, p)), h = l * (base.h / base.l);
  return { x: borner(melanger(a.x, b.x, p), 0, 1 - l), y: borner(melanger(a.y, b.y, p), 0, 1 - h), l, h };
}

/** Ce que les fenêtres couvrent pendant tout le calque, et la plus serrée. */
export function etendue(cles: CleCadre[], duree: number, ips: number, base: { l: number; h: number }): { zone: Fenetre; plusSerree: number } {
  let x0 = 1, y0 = 1, x1 = 0, y1 = 0, plusSerree = 1;
  const pas = Math.ceil(duree * ips * 2);
  const instants = [...Array.from({ length: pas + 1 }, (_, i) => (i / pas) * duree), ...cles.map((c) => c.t)];
  for (const t of instants) {
    const f = fenetreA(cles, t, base);
    x0 = Math.min(x0, f.x); y0 = Math.min(y0, f.y);
    x1 = Math.max(x1, f.x + f.l); y1 = Math.max(y1, f.y + f.h);
    plusSerree = Math.min(plusSerree, f.l);
  }
  return { zone: { x: x0, y: y0, l: x1 - x0, h: y1 - y0 }, plusSerree };
}

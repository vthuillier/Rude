// Les ambiances de `rude gabarit` : fond, couleurs, police de titre, cartes et passages. Chaque couple texte / fond
// tient un contraste d'au moins 4,5 (vérifié par test/gabarits.test.ts, couleurs et pixels rendus).
import type { Effet } from '../noyau/types.ts';

export interface Theme {
  description: string;
  /** Fond clair : pas d'ombre portée sous les textes, sous-titres foncés. */
  clair: boolean;
  /** `uni` : une simple forme, en dégradé d’une couleur à l’autre ; les autres sont des styles de l'habillage `fond`. */
  fond: 'uni' | 'degrade' | 'papier' | 'grille' | 'bokeh';
  fonds: [string, string];
  /** Texte et texte secondaire posés sur le fond. */
  encre: string;
  doux: string;
  accent: string;
  /** Couleur des halos et de la grille du fond, plus sourde que l’accent : le texte posé dessus reste lisible. */
  halo?: string;
  /** Cartes, et les textes posés dessus. */
  carte: string;
  encreCarte: string;
  douxCarte: string;
  contour: string | null;
  /** Arrondi des cartes et des images, fraction du petit côté. */
  arrondi: number;
  /** Police des titres ; sans elle, celle par défaut. */
  police?: string;
  /** Forme des pastilles numérotées. */
  pastille: 'ellipse' | 'rectangle';
  /** Passages du diaporama, pris à tour de rôle. Le filé demande le même effet des deux côtés. */
  passages: Effet[];
  /** Arrivée des cartes et des images. */
  arrivee: Effet;
}

export const THEMES: Record<string, Theme> = {
  nuit: {
    description: 'Bleu nuit et violet, accent orange (par défaut)', clair: false, fond: 'degrade', fonds: ['#101f44', '#3a1656'],
    encre: '#ffffff', doux: '#c6d0ec', accent: '#ff7a1a', carte: '#0d1430', encreCarte: '#ffffff', douxCarte: '#c6d0ec', contour: 'rgba(255,255,255,0.18)',
    arrondi: 0.035, pastille: 'ellipse', passages: ['fondu', 'file-gauche', 'fondu', 'zoom-flou', 'fondu', 'file-droite'], arrivee: 'zoom',
  },
  papier: {
    description: 'Papier clair, encre brune, serif et cartes blanches', clair: true, fond: 'papier', fonds: ['#f3efe6', '#e9e2d2'],
    encre: '#231d14', doux: '#4f4636', accent: '#a8321a', carte: '#fffdf8', encreCarte: '#231d14', douxCarte: '#5a5042', contour: '#d3c6ac',
    arrondi: 0.008, police: 'DM Serif Display', pastille: 'ellipse', passages: ['fondu', 'balayage-gauche', 'fondu', 'balayage-haut'], arrivee: 'fondu',
  },
  contraste: {
    description: 'Noir, blanc et jaune vif, angles droits, lettres épaisses', clair: false, fond: 'uni', fonds: ['#0b0b0b', '#0b0b0b'],
    encre: '#ffffff', doux: '#d6d6d6', accent: '#e8ff1a', carte: '#ffffff', encreCarte: '#0b0b0b', douxCarte: '#3a3a3a', contour: null,
    arrondi: 0, police: 'Archivo Black', pastille: 'rectangle', passages: ['balayage-droite', 'balayage-gauche', 'balayage-haut', 'balayage-bas'], arrivee: 'balayage-droite',
  },
  pastel: {
    description: 'Rose et bleu très clairs, cartes blanches bien rondes', clair: true, fond: 'uni', fonds: ['#ffe6ef', '#e2ecff'],
    encre: '#2b2350', doux: '#453d6b', accent: '#a3245c', carte: '#ffffff', encreCarte: '#2b2350', douxCarte: '#554d7a', contour: '#d9cdea',
    arrondi: 0.075, pastille: 'ellipse', passages: ['fondu', 'zoom', 'fondu', 'iris'], arrivee: 'rebond',
  },
  neon: {
    description: 'Grille rétro, magenta lumineux, capitales étroites, passages à parasites', clair: false, fond: 'grille', fonds: ['#070014', '#1a0533'],
    encre: '#ffffff', doux: '#d6c8ff', accent: '#ff4df2', halo: '#93309c', carte: '#12032a', encreCarte: '#ffffff', douxCarte: '#d6c8ff', contour: '#ff4df2',
    arrondi: 0.018, police: 'Bebas Neue', pastille: 'rectangle', passages: ['glitch', 'zoom-flou', 'glitch', 'rotation'], arrivee: 'glitch',
  },
  nature: {
    description: 'Vert forêt, crème et or, serif', clair: false, fond: 'bokeh', fonds: ['#0f2a1c', '#2c4a2b'],
    encre: '#fdf8ec', doux: '#dbe8ca', accent: '#f0bc52', carte: '#f5eedb', encreCarte: '#1f3320', douxCarte: '#43533c', contour: null,
    arrondi: 0.05, police: 'DM Serif Display', pastille: 'ellipse', passages: ['fondu', 'iris', 'fondu', 'balayage-droite'], arrivee: 'fondu',
  },
};

/** `#rgb`, `#rrggbb` ou `rgb(…)`. */
function composantes(c: string): [number, number, number] | null {
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim())?.[1];
  if (h) {
    const l = h.length === 3 ? [...h].map((x) => x + x) : h.match(/../g)!;
    return l.map((x) => parseInt(x, 16)) as [number, number, number];
  }
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export const lisible = (c: string) => composantes(c) !== null;

export function luminance([r, v, b]: [number, number, number]): number {
  const f = (x: number) => (x <= 10.3 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(v) + 0.0722 * f(b);
}

/** Contraste WCAG de deux couleurs : 1 (identiques) à 21 (noir sur blanc). */
export function contraste(a: string, b: string): number {
  const [x, y] = [a, b].map((c) => luminance(composantes(c)!)).sort((u, v) => v - u);
  return (x! + 0.05) / (y! + 0.05);
}

/** Noir ou blanc, le plus lisible sur `fond`. */
export const surCouleur = (fond: string) => (contraste('#000000', fond) >= contraste('#ffffff', fond) ? '#000000' : '#ffffff');

/** Les couleurs qu'un texte peut avoir derrière lui : les fonds, et les halos que l'habillage `fond` y promène. */
export function derriere(style: Theme['fond'], fonds: string[], accent: string): string[] {
  if (style !== 'degrade' && style !== 'grille') return fonds;
  const halos = style === 'degrade' ? ['#4f8cff', accent] : [accent];
  const meler = (a: string, b: string) => `rgb(${composantes(a)!.map((v, i) => Math.round(v + (composantes(b)![i]! - v) * 0.3)).join(',')})`;
  return fonds.flatMap((f) => [f, ...halos.map((h) => meler(f, h))]);
}

/** `couleur`, rapprochée du noir ou du blanc jusqu'à se lire sur tous les `fonds`. */
export function lisibleSur(couleur: string, fonds: string[], seuil = 4.5): string {
  const vers = composantes(surCouleur(fonds[0]!))!, de = composantes(couleur)!;
  for (let p = 0; p <= 1; p += 0.05) {
    const c = `#${de.map((v, i) => Math.round(v + (vers[i]! - v) * p).toString(16).padStart(2, '0')).join('')}`;
    if (fonds.every((f) => contraste(c, f) >= seuil)) return c;
  }
  return surCouleur(fonds[0]!);
}

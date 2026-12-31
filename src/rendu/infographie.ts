// Motion design en 2,5D pour les calques `code` : `import { infographie, quand } from 'rude/infographie'`.
// Unités : origine au centre du cadre, x vers la droite, y vers le bas, 1 = 1/1080 du petit côté : le brouillon
// et le 1080p donnent le même dessin. L'image ne dépend que de `infos.t` et de la taille du cadre.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertSVGTextToPath, createCanvas, loadImage, Path2D, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import type { Courbe, InfosDessin, Mot } from '../noyau/types.ts';
import { borner, courber, melanger } from './animation.ts';
import { fonte } from './polices.ts';
import { couper, largeurDe, lettresDe } from './texte.ts';

export interface Theme {
  /** Une couleur, ou [centre, bords]. */
  fond: string | [string, string];
  carte: string; carteClaire: string; tuile: string; chaud: string; bord: string;
  texte: string; texteDoux: string; encre: string; encreDouce: string;
  accent: [string, string];
  ok: string; alerte: string; police: string;
}

const THEME: Theme = {
  fond: ['#10223f', '#050c19'],
  carte: '#162441', carteClaire: '#fdfdfc', tuile: '#1d2d50', chaud: '#2c2332', bord: 'rgba(255,255,255,0.09)',
  texte: '#f6f8fd', texteDoux: '#97a7c6', encre: '#182033', encreDouce: '#6b7488',
  accent: ['#ffa94d', '#f0580e'],
  ok: '#23b169', alerte: '#ef5350', police: 'Poppins',
};

export interface CleCamera { t: number; x?: number; y?: number; zoom?: number; rotation?: number; duree?: number }
export interface Etat {
  t: number; duree?: number; courbe?: Courbe;
  x?: number; y?: number; echelle?: number; rotation?: number; opacite?: number; flou?: number;
  valeur?: number; trace?: number; pixels?: number; actif?: number;
}
/** Un élément de la scène : `type`, les clés communes et celles de son type (voir TYPES). */
export interface Element { type: string; [cle: string]: unknown }
export interface Options {
  theme?: Partial<Theme>;
  /** `false` : transparent, pour poser les éléments sur une vidéo. */
  fond?: boolean;
  camera?: CleCamera[];
  /** Dérive lente de la caméra ; un nombre en règle l'ampleur (1 = true). */
  derive?: boolean | number;
  elements: Element[];
}

const COMMUNES = ['type', 'id', 'x', 'y', 'profondeur', 'echelle', 'rotation', 'opacite', 'flou', 'debut', 'fin', 'entree', 'depuis', 'sens', 'sortie', 'etats', 'flotte'];
const TEXTUELLES = ['taille', 'graisse', 'couleur', 'accent', 'alignement'];
const TYPES: Record<string, { cles: string[]; etats?: string[] }> = {
  carte: { cles: ['l', 'h', 'style', 'enfants', 'actif'], etats: ['actif'] },
  fenetre: { cles: ['titre', 'l', 'h', 'style', 'enfants', 'actif'], etats: ['actif'] },
  icone: { cles: ['source', 'taille', 'tuile', 'pixels', 'actif'], etats: ['pixels', 'actif'] },
  texte: { cles: ['texte', ...TEXTUELLES, 'largeurMax', 'interligne', 'frappe'] },
  compteur: { cles: ['valeur', 'decimales', 'avant', 'apres', ...TEXTUELLES], etats: ['valeur'] },
  jauge: { cles: ['l', 'h', 'valeur', 'verticale', 'couleur'], etats: ['valeur'] },
  trait: { cles: ['points', 'trace', 'fleche', 'pointille', 'couleur', 'accent', 'epaisseur'], etats: ['trace'] },
  coche: { cles: ['trace', 'taille', 'couleur'], etats: ['trace'] },
  groupe: { cles: ['enfants'] },
  dessin: { cles: ['dessiner', 'l', 'h'] },
};
const ETATS = ['x', 'y', 'echelle', 'rotation', 'opacite', 'flou'];
const NOMBRES = ['x', 'y', 'profondeur', 'echelle', 'rotation', 'opacite', 'flou', 'debut', 'fin', 'l', 'h', 'taille', 'graisse', 'largeurMax', 'interligne', 'frappe', 'valeur', 'decimales', 'trace', 'pixels', 'actif', 'epaisseur'];

const erreur = (message: string, aide?: string) => new ErreurRude(`infographie : ${message}`, aide);

function connaitre(objet: object, admises: string[], qui: string): void {
  if (!objet || typeof objet !== 'object') throw erreur(`${qui} : un objet est attendu`);
  for (const cle of Object.keys(objet)) {
    if (!admises.includes(cle)) throw erreur(`${qui} : clé inconnue « ${cle} » (admises : ${admises.join(', ')})`);
  }
}

function nombres(objet: Record<string, unknown>, cles: string[], qui: string): void {
  for (const cle of cles) {
    const v = objet[cle];
    if (v !== undefined && !Number.isFinite(v)) throw erreur(`${qui} : « ${cle} » doit être un nombre, pas ${JSON.stringify(v) ?? String(v)}`);
  }
}

/** Décale les `debut` d'une série d'éléments : le i-ième apparaît à `debut + i × pas` (plus le sien). */
export function cascade(elements: Element[], { debut = 0, pas = 0.12 } = {}): Element[] {
  return elements.map((e, i) => ({ ...e, debut: debut + i * pas + ((e['debut'] as number) ?? 0) }));
}

/**
 * Valeurs à la seconde t : chaque état part de la valeur atteinte à cet instant et va vers la sienne.
 * Deux états qui se chevauchent restent donc continus. `etats` doit être trié par `t`.
 */
export function suivre<V extends Record<string, number>>(base: V, etats: Etat[], t: number): V {
  const v: Record<string, number> = { ...base };
  for (const e of etats) {
    const duree = e.duree ?? 0.5;
    const p = duree > 0 ? courber(e.courbe ?? 'douce', (t - e.t) / duree) : t >= e.t ? 1 : 0;
    if (p === 0) continue;
    for (const cle in v) {
      const cible = e[cle as keyof Etat] as number | undefined;
      if (cible !== undefined) v[cle] = melanger(v[cle]!, cible, p);
    }
  }
  return v as V;
}

// ── Caméra ──────────────────────────────────────────────────────────────────

interface Vue { x: number; y: number; zoom: number; rotation: number }

function camera(cles: CleCamera[], derive: number): (t: number) => Vue {
  for (const [i, c] of cles.entries()) {
    const qui = `clé de caméra ${i + 1}`;
    connaitre(c, ['t', 'x', 'y', 'zoom', 'rotation', 'duree'], qui);
    nombres(c as unknown as Record<string, unknown>, ['t', 'x', 'y', 'zoom', 'rotation', 'duree'], qui);
    if (c.t === undefined) throw erreur(`${qui} : « t » manque`);
    if (c.zoom !== undefined && c.zoom <= 0) throw erreur(`${qui} : « zoom » doit être positif`);
  }
  const triees = cles.toSorted((a, b) => a.t - b.t);
  return (t) => {
    const v: Vue = { x: 0, y: 0, zoom: 1, rotation: 0 };
    for (const c of triees) {
      const duree = c.duree ?? 1;
      const p = duree > 0 ? courber('douce', (t - c.t) / duree) : t >= c.t ? 1 : 0;
      if (p === 0) continue;
      v.x = melanger(v.x, c.x ?? v.x, p);
      v.y = melanger(v.y, c.y ?? v.y, p);
      v.rotation = melanger(v.rotation, c.rotation ?? v.rotation, p);
      // Le zoom avance en proportion : aussi vite à l'œil de près que de loin.
      v.zoom *= ((c.zoom ?? v.zoom) / v.zoom) ** p;
    }
    if (derive) {
      v.x += derive * 14 * Math.sin((2 * Math.PI * t) / 13);
      v.y += derive * 9 * Math.sin((2 * Math.PI * t) / 17 + 1.7);
      v.zoom *= 1 + derive * 0.012 * Math.sin((2 * Math.PI * t) / 19 + 0.6);
    }
    return v;
  };
}

// ── Éléments ────────────────────────────────────────────────────────────────

interface Noeud {
  e: Record<string, any>;
  type: string;
  nom: string;
  debut: number;
  entree: { type: string; duree: number; depuis: [number, number]; sens: string } | null;
  etats: Etat[];
  base: Record<string, number>;
  enfants: Noeud[];
  clair: boolean;
  phase: number;
  /** Mise en page du texte, calculée à la première image. */
  mise?: { lignes: string[]; largeurs: number[]; l: number; h: number };
}

const ENTREES: Record<string, number> = { apparait: 0.9, jaillit: 0.7, glisse: 0.6 };
const SENS: Record<string, [number, number]> = { haut: [0, -1], bas: [0, 1], gauche: [-1, 0], droite: [1, 0] };

function preparer(e: Element, qui: string, parent: Noeud | null, rang: { n: number }): Noeud {
  if (!e || typeof e !== 'object') throw erreur(`${qui} : un objet est attendu`);
  const type = e.type;
  const nom = typeof e['id'] === 'string' ? `élément « ${e['id']} »` : `${qui} (${type})`;
  const def = Object.hasOwn(TYPES, type) ? TYPES[type] : undefined;
  if (!def) throw erreur(`${nom} : type inconnu « ${type} » (types : ${Object.keys(TYPES).join(', ')})`);
  connaitre(e, [...COMMUNES, ...def.cles], nom);
  const el = e as Record<string, any>;
  nombres(el, NOMBRES, nom);
  if (type === 'texte' && typeof el['texte'] !== 'string') throw erreur(`${nom} : « texte » manque`);
  if (type === 'icone' && typeof el['source'] !== 'string') throw erreur(`${nom} : « source » manque`);
  if (type === 'trait' && !(Array.isArray(el['points']) && el['points'].length > 1)) throw erreur(`${nom} : « points » demande au moins deux points [x, y]`);
  if (type === 'dessin' && typeof el['dessiner'] !== 'function') throw erreur(`${nom} : « dessiner » doit être une fonction (ctx, { t, age })`);
  if (parent && el['profondeur']) throw erreur(`${nom} : « profondeur » ne vaut que pour un élément de premier niveau`);

  const etats = (el['etats'] ?? []) as Etat[];
  for (const [i, s] of etats.entries()) {
    const ou = `${nom}, état ${i + 1}`;
    connaitre(s, ['t', 'duree', 'courbe', ...ETATS, ...(def.etats ?? [])], ou);
    nombres(s as unknown as Record<string, unknown>, ['t', 'duree', ...ETATS, ...(def.etats ?? [])], ou);
    if (s.t === undefined) throw erreur(`${ou} : « t » manque`);
    if (s.courbe && !['lineaire', 'douce', 'entree', 'sortie', 'rebond', 'elastique'].includes(s.courbe)) throw erreur(`${ou} : courbe inconnue « ${s.courbe} »`);
  }

  // Un enfant sans `debut` arrive avec son parent, sans entrée à lui.
  const propre = el['debut'] !== undefined;
  const brute = el['entree'] ?? (el['frappe'] || (parent && !propre) ? 'aucune' : 'apparait');
  const objet = typeof brute === 'string' ? { type: brute } : brute;
  connaitre(objet, ['type', 'duree', 'depuis', 'sens'], `${nom}, entrée`);
  if (objet.type !== 'aucune' && !ENTREES[objet.type]) throw erreur(`${nom} : entrée inconnue « ${objet.type} » (apparait, jaillit, glisse, aucune)`);
  const sens = objet.sens ?? el['sens'] ?? 'haut';
  if (!SENS[sens]) throw erreur(`${nom} : sens inconnu « ${sens} » (haut, bas, gauche, droite)`);
  if (el['sortie'] !== undefined && !['fondu', 'aucune'].includes(el['sortie'])) throw erreur(`${nom} : sortie inconnue « ${el['sortie']} » (fondu, aucune)`);
  if (el['style'] !== undefined && !['sombre', 'claire'].includes(el['style'])) throw erreur(`${nom} : style inconnu « ${el['style']} » (sombre, claire)`);
  if (el['alignement'] !== undefined && !['gauche', 'centre', 'droite'].includes(el['alignement'])) throw erreur(`${nom} : alignement inconnu « ${el['alignement']} »`);

  const style = el['style'] ?? (type === 'fenetre' ? 'claire' : type === 'carte' ? 'sombre' : undefined);
  const noeud: Noeud = {
    e: el, type, nom,
    debut: el['debut'] ?? parent?.debut ?? 0,
    entree: objet.type === 'aucune' ? null : { type: objet.type, duree: objet.duree ?? ENTREES[objet.type]!, depuis: objet.depuis ?? el['depuis'] ?? [0, 0], sens },
    etats: etats.toSorted((a, b) => a.t - b.t),
    base: {
      x: el['x'] ?? 0, y: el['y'] ?? 0, echelle: el['echelle'] ?? 1, rotation: el['rotation'] ?? 0, opacite: el['opacite'] ?? 1, flou: el['flou'] ?? 0,
      valeur: el['valeur'] ?? 0, trace: el['trace'] ?? 1, pixels: el['pixels'] ?? 0, actif: el['actif'] ?? 0,
    },
    enfants: [],
    clair: style ? style === 'claire' : (parent?.clair ?? false),
    phase: rang.n++ * 2.4,
  };
  if (el['enfants'] !== undefined) {
    if (!Array.isArray(el['enfants'])) throw erreur(`${nom} : « enfants » doit être une liste`);
    noeud.enfants = el['enfants'].map((c: Element, i: number) => preparer(c, `${nom} > enfant ${i + 1}`, noeud, rang));
  }
  return noeud;
}

/** Ce qu'est un élément à la seconde t, entrée, sortie et flottement compris. null : absent. */
function poseDe(n: Noeud, t: number): Record<string, number> | null {
  const fin = n.e['fin'] as number | undefined;
  if (t < n.debut || (fin !== undefined && t >= fin)) return null;
  const v = suivre(n.base, n.etats, t);
  const age = t - n.debut;
  const e = n.entree;
  if (e && age < e.duree) {
    // `a` : l'âge ramené à la durée habituelle de cette entrée.
    const a = (age * ENTREES[e.type]!) / e.duree;
    if (e.type === 'apparait') {
      v['opacite']! *= courber('sortie', a / 0.35);
      v['flou']! += 16 * (1 - courber('sortie', a / 0.45));
      v['y']! += 24 * (1 - courber('sortie', a / 0.5));
      v['echelle']! *= 1 - 0.06 * Math.exp(-8 * a) * Math.cos(11 * a);
    } else if (e.type === 'jaillit') {
      const q = borner(a / 0.7) - 1;
      const p = 1 + 2.7 * q ** 3 + 1.7 * q ** 2;
      v['x'] = melanger(e.depuis[0], v['x']!, p);
      v['y'] = melanger(e.depuis[1], v['y']!, p);
      v['echelle']! *= 0.3 + 0.7 * p;
      v['opacite']! *= borner(a / 0.18);
      v['flou']! += 10 * (1 - borner(a / 0.3));
    } else {
      const p = courber('sortie', a / 0.6);
      const [dx, dy] = SENS[e.sens]!;
      v['x']! -= dx * 140 * (1 - p);
      v['y']! -= dy * 140 * (1 - p);
      v['opacite']! *= borner(a / 0.3);
      v['flou']! += 10 * (1 - p);
    }
  }
  if (fin !== undefined && n.e['sortie'] !== 'aucune') {
    const p = courber('douce', (fin - t) / 0.35);
    v['opacite']! *= p;
    v['flou']! += 14 * (1 - p);
    v['echelle']! *= 0.96 + 0.04 * p;
  }
  const flotte = n.e['flotte'];
  if (flotte) {
    const a = flotte === true ? 6 : (flotte as number);
    v['x']! += a * 0.4 * Math.sin((2 * Math.PI * t) / 5.3 + 2 * n.phase);
    v['y']! += a * Math.sin((2 * Math.PI * t) / 4.2 + n.phase);
  }
  v['opacite'] = borner(v['opacite']!);
  return v['opacite']! < 0.002 || v['echelle']! <= 0.001 ? null : v;
}

// ── Texte ───────────────────────────────────────────────────────────────────

// Les lettres sont tracées en courbes, et non avec `fillText` : celui-ci cale chaque lettre sur la grille des
// pixels, et un texte tremble alors pendant un zoom lent. Les émojis, en couleurs, restent à `fillText`.
const traces = new Map<string, Path2D>();
const EMOJI = /\p{Extended_Pictographic}/u;
const echapper = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Tracé d'une ligne en corps 100, ligne de base à l'origine. */
function traceDe(texte: string, graisse: number, police: string): Path2D {
  const poids = fonte(graisse, 100, police).split(' ')[0];
  const cle = `${poids}|${police}|${texte}`;
  let p = traces.get(cle);
  if (p) return p;
  const svg = convertSVGTextToPath(
    `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><text xml:space="preserve" font-family="${police.replaceAll('"', '')}" font-weight="${poids}" font-size="100">${echapper(texte)}</text></svg>`,
  ).toString();
  p = new Path2D();
  // Une lettre posée à l'origine n'a pas de `transform`.
  for (const [, x = 0, y = 0, d] of svg.matchAll(/<path (?:transform="translate\(([-\d.e]+)(?:[ ,]+([-\d.e]+))?\)" )?d="([^"]+)"/g)) {
    p.addPath(new Path2D(d), { a: 1, b: 0, c: 0, d: 1, e: Number(x), f: Number(y) });
  }
  if (traces.size > 2000) traces.clear();
  traces.set(cle, p);
  return p;
}

const largeurTexte = (texte: string, graisse: number, px: number, police: string) =>
  (largeurDe(texte, { police, graisse, px: 100, couleur: '' }) * px) / 100;

/** `x`, `y` : début de la ligne de base. Deux couleurs : dégradé sur `largeur`, à partir de x + `depart`. */
function ecrire(ctx: SKRSContext2D, texte: string, x: number, y: number, px: number, graisse: number, police: string, couleur: string | [string, string], largeur = 0, depart = 0): void {
  const k = px / 100;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  if (typeof couleur === 'string') ctx.fillStyle = couleur;
  else ctx.fillStyle = degrade(ctx, couleur, depart / k, 0, (depart + Math.max(1, largeur)) / k, 0);
  if (EMOJI.test(texte)) {
    ctx.font = fonte(graisse, 100, police);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(texte, 0, 0);
  } else ctx.fill(traceDe(texte, graisse, police));
  ctx.restore();
}

function degrade(ctx: SKRSContext2D, couleurs: [string, string], x0: number, y0: number, x1: number, y1: number) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, couleurs[0]);
  g.addColorStop(1, couleurs[1]);
  return g;
}

// ── Formes ──────────────────────────────────────────────────────────────────

const ombres = new Map<string, Canvas>();

/** Ombre douce d'un rectangle arrondi : floutée une fois, en petit, puis agrandie. */
function ombre(ctx: SKRSContext2D, l: number, h: number, r: number, couleur: string, opacite: number, dy: number): void {
  if (l <= 0 || h <= 0 || opacite <= 0) return;
  const k = 6, m = 66;
  const cle = `${l}|${h}|${r}|${couleur}`;
  let c = ombres.get(cle);
  if (!c) {
    c = createCanvas(Math.ceil((l + 2 * m) / k), Math.ceil((h + 2 * m) / k));
    const x = c.getContext('2d');
    x.filter = `blur(${22 / k}px)`;
    x.fillStyle = couleur;
    x.beginPath();
    x.roundRect(m / k, m / k, l / k, h / k, r / k);
    x.fill();
    if (ombres.size > 300) ombres.clear();
    ombres.set(cle, c);
  }
  ctx.save();
  ctx.globalAlpha *= opacite;
  ctx.drawImage(c, -l / 2 - m, -h / 2 - m + dy, c.width * k, c.height * k);
  ctx.restore();
}

function rectangle(ctx: SKRSContext2D, l: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(-l / 2, -h / 2, l, h, Math.max(0, Math.min(r, l / 2, h / 2)));
}

/** Le corps d'une carte, d'une fenêtre ou d'une tuile. `actif` : bord orange et fond réchauffé. */
function plaque(ctx: SKRSContext2D, theme: Theme, l: number, h: number, r: number, fond: string, clair: boolean, actif: number): void {
  const alpha = ctx.globalAlpha;
  ombre(ctx, l, h, r, '#000000', clair ? 0.5 : 0.42, 18);
  ombre(ctx, l, h, r, theme.accent[1], 0.42 * actif, 4);
  rectangle(ctx, l, h, r);
  ctx.fillStyle = fond;
  ctx.fill();
  if (actif > 0) {
    ctx.globalAlpha = alpha * actif;
    ctx.fillStyle = clair ? '#fff2e6' : theme.chaud;
    ctx.fill();
    ctx.globalAlpha = alpha;
  }
  if (!clair) {
    const g = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
    g.addColorStop(0, 'rgba(255,255,255,0.05)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = theme.bord;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  if (actif > 0) {
    ctx.globalAlpha = alpha * actif;
    ctx.strokeStyle = degrade(ctx, theme.accent, -l / 2, -h / 2, l / 2, h / 2);
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.globalAlpha = alpha;
  }
}

/** La part `trace` (0 à 1) d'une ligne brisée, et la direction de son dernier morceau. */
function partie(points: [number, number][], trace: number): { points: [number, number][]; angle: number; longueur: number } {
  const longueurs = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i]![0], y - points[i]![1]));
  const longueur = longueurs.reduce((a, b) => a + b, 0) * borner(trace);
  const faite: [number, number][] = [points[0]!];
  let reste = longueur, angle = 0;
  for (let i = 0; i < longueurs.length && reste > 0; i++) {
    const [x0, y0] = points[i]!, [x1, y1] = points[i + 1]!;
    const p = longueurs[i] ? Math.min(1, reste / longueurs[i]!) : 1;
    faite.push([melanger(x0, x1, p), melanger(y0, y1, p)]);
    if (longueurs[i]) angle = Math.atan2(y1 - y0, x1 - x0);
    reste -= longueurs[i]!;
  }
  return { points: faite, angle, longueur };
}

function ligne(ctx: SKRSContext2D, points: [number, number][]): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
}

// ── Images ──────────────────────────────────────────────────────────────────

/** Une icône et ses réductions : moitiés successives (contre le crénelage) et gros pixels. */
interface Vignettes { l: number; h: number; moities: (Image | Canvas)[]; pixels: Map<number, Canvas> }

function reduire(source: Image | Canvas, l: number, h: number): Canvas {
  const c = createCanvas(Math.max(1, Math.round(l)), Math.max(1, Math.round(h)));
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

/** `taille` : côté du carré qui contient l'image ; `densite` : pixels du cadre par unité. */
function poserImage(ctx: SKRSContext2D, v: Vignettes, taille: number, densite: number, pixels: number): void {
  const f = taille / Math.max(v.l, v.h);
  const l = v.l * f, h = v.h * f;
  if (pixels > 0.001) {
    const cases = Math.round(96 * (9 / 96) ** borner(pixels));
    let c = v.pixels.get(cases);
    if (!c) v.pixels.set(cases, (c = reduire(v.moities[0]!, (cases * l) / taille, (cases * h) / taille)));
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(c, -l / 2, -h / 2, l, h);
    ctx.restore();
    return;
  }
  let i = 0;
  while (Math.max(v.moities[i]!.width, v.moities[i]!.height) / 2 >= taille * densite) {
    v.moities[i + 1] ??= reduire(v.moities[i]!, v.moities[i]!.width / 2, v.moities[i]!.height / 2);
    i++;
  }
  ctx.save();
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(v.moities[i]!, -l / 2, -h / 2, l, h);
  ctx.restore();
}

// ── Scène ───────────────────────────────────────────────────────────────────

type Boite = [number, number, number, number]; // x0, y0, x1, y1

export function infographie(url: string, options: Options): (ctx: SKRSContext2D, infos: InfosDessin) => Promise<void> {
  connaitre(options, ['theme', 'fond', 'camera', 'derive', 'elements'], 'options');
  connaitre(options.theme ?? {}, Object.keys(THEME), 'theme');
  const theme: Theme = { ...THEME, ...options.theme };
  if (!Array.isArray(options.elements)) throw erreur('« elements » doit être une liste');
  const rang = { n: 0 };
  const racines = options.elements.map((e, i) => preparer(e, `élément ${i + 1}`, null, rang));
  const vue = camera(options.camera ?? [], options.derive === true ? 1 : options.derive || 0);
  const dossier = dirname(fileURLToPath(url));
  const images = new Map<Noeud, Vignettes>();
  const toiles = new Map<string, Canvas>();
  let fondPret: Canvas | null = null;
  let chargement: Promise<void> | null = null;

  async function charger(): Promise<void> {
    const lues = new Map<string, Promise<Vignettes>>();
    const tous = (liste: Noeud[]): Noeud[] => liste.flatMap((n) => [n, ...tous(n.enfants)]);
    for (const n of tous(racines).filter((n) => n.type === 'icone')) {
      const chemin = resolve(dossier, n.e['source']);
      if (!existsSync(chemin)) throw erreur(`${n.nom} : image introuvable : ${chemin}`);
      let lue = lues.get(chemin);
      if (!lue) lues.set(chemin, (lue = loadImage(chemin).then((i) => ({ l: i.width, h: i.height, moities: [i], pixels: new Map() }))));
      try {
        images.set(n, await lue);
      } catch (e) {
        throw erreur(`${n.nom} : image illisible : ${chemin} (${messageDe(e)})`);
      }
    }
  }

  const couleur = (nom: string | undefined, clair: boolean, defaut = 'texte'): string => {
    const c = nom ?? defaut;
    if (c === 'texte') return clair ? theme.encre : theme.texte;
    if (c === 'texteDoux') return clair ? theme.encreDouce : theme.texteDoux;
    if (c === 'accent') return theme.accent[1];
    return c === 'ok' ? theme.ok : c === 'alerte' ? theme.alerte : c;
  };

  const graisseDe = (n: Noeud) => (n.e['graisse'] as number) ?? (n.type === 'compteur' ? 700 : 600);
  const tailleDe = (n: Noeud) => (n.e['taille'] as number) ?? { texte: 40, compteur: 96, icone: 120, coche: 56 }[n.type as 'texte']!;

  function mise(n: Noeud): NonNullable<Noeud['mise']> {
    if (n.mise) return n.mise;
    const px = tailleDe(n), g = graisseDe(n);
    const max = n.e['largeurMax'] as number | undefined;
    const lignes = couper(n.e['texte'], { police: theme.police, graisse: g, px: 100, couleur: '' }, max ? (max * 100) / px : Infinity);
    const largeurs = lignes.map((l) => largeurTexte(l, g, px, theme.police));
    return (n.mise = { lignes, largeurs, l: Math.max(...largeurs), h: lignes.length * px * (n.e['interligne'] ?? 1.3) });
  }

  /** Les morceaux d'un compteur. Les chiffres étroits sont élargis à mi-chemin du plus large : le nombre danse peu, sans trou autour du « 1 ». */
  function chiffres(n: Noeud, valeur: number) {
    const px = tailleDe(n), g = graisseDe(n), d = (n.e['decimales'] as number) ?? 0;
    const nombre = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).format(valeur || 0).replaceAll('\u202f', '\u00a0');
    const large = (s: string) => largeurTexte(s, g, px, theme.police);
    const chasse = Math.max(...Array.from('0123456789', large));
    const morceaux = [n.e['avant'] ?? '', ...nombre, n.e['apres'] ?? ''].filter(Boolean).map((s: string) => {
      const reel = large(s), place = /^\d$/.test(s) ? (chasse + reel) / 2 : reel;
      return { texte: s, place, retrait: (place - reel) / 2 };
    });
    return { morceaux, l: morceaux.reduce((a, m) => a + m.place, 0) };
  }

  const decalage = (n: Noeud, l: number) => (n.e['alignement'] === 'gauche' ? 0 : n.e['alignement'] === 'droite' ? -l : -l / 2);
  const coteTuile = (n: Noeud) => tailleDe(n) * (n.e['tuile'] ? 1.6 : 1);

  /** Ce qu'occupe un élément dans son repère, ombres comprises. null : on ne sait pas (dessin libre sans `l` et `h`). */
  function boite(n: Noeud, pose: Record<string, number>, t: number): Boite | null {
    const autour = (l: number, h: number, m: number): Boite => [-l / 2 - m, -h / 2 - m, l / 2 + m, h / 2 + m];
    let b: Boite;
    switch (n.type) {
      case 'dessin':
        if (!n.e['l'] || !n.e['h']) return null;
        b = autour(n.e['l'], n.e['h'], 10);
        break;
      case 'carte': b = autour(n.e['l'] ?? 360, n.e['h'] ?? 240, 90); break;
      case 'fenetre': b = autour(n.e['l'] ?? 760, n.e['h'] ?? 460, 90); break;
      case 'icone': b = autour(coteTuile(n), coteTuile(n), 90); break;
      case 'jauge': b = autour(...dimensionsJauge(n), 8); break;
      case 'coche': b = autour(tailleDe(n), tailleDe(n), 10); break;
      case 'texte': case 'compteur': {
        const { l, h } = n.type === 'texte' ? mise(n) : { l: chiffres(n, pose['valeur']!).l, h: tailleDe(n) * 1.3 };
        const x = decalage(n, l), m = tailleDe(n) * 0.4;
        b = [x - m, -h / 2 - m, x + l + m, h / 2 + m];
        break;
      }
      case 'trait': {
        const xs = (n.e['points'] as [number, number][]).map((p) => p[0]), ys = (n.e['points'] as [number, number][]).map((p) => p[1]);
        const m = 4 * (n.e['epaisseur'] ?? 6) + 10;
        b = [Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m];
        break;
      }
      default: b = [0, 0, 0, 0];
    }
    for (const enfant of n.enfants) {
      const p = poseDe(enfant, t);
      if (!p) continue;
      const c = boite(enfant, p, t);
      if (!c) return null;
      const a = (p['rotation']! * Math.PI) / 180, cos = Math.cos(a) * p['echelle']!, sin = Math.sin(a) * p['echelle']!;
      for (const x of [c[0], c[2]]) {
        for (const y of [c[1], c[3]]) {
          const px = p['x']! + x * cos - y * sin, py = p['y']! + x * sin + y * cos, m = 3 * p['flou']!;
          b = [Math.min(b[0], px - m), Math.min(b[1], py - m), Math.max(b[2], px + m), Math.max(b[3], py + m)];
        }
      }
    }
    return b;
  }

  function dimensionsJauge(n: Noeud): [number, number] {
    const v = !!n.e['verticale'];
    return [n.e['l'] ?? (v ? 34 : 420), n.e['h'] ?? (v ? 220 : 22)];
  }

  /** L'élément dans son repère, à pleine opacité et net (ceux qui n'ont qu'un tracé gardent l'opacité reçue). */
  async function contenu(ctx: SKRSContext2D, n: Noeud, pose: Record<string, number>, t: number, profondeur: number): Promise<void> {
    const e = n.e, clair = n.clair;
    switch (n.type) {
      case 'carte':
        plaque(ctx, theme, e['l'] ?? 360, e['h'] ?? 240, 28, clair ? theme.carteClaire : theme.carte, clair, pose['actif']!);
        break;
      case 'fenetre': {
        const l = e['l'] ?? 760, h = e['h'] ?? 460;
        plaque(ctx, theme, l, h, 22, clair ? theme.carteClaire : theme.carte, clair, pose['actif']!);
        ctx.save();
        rectangle(ctx, l, h, 22);
        ctx.clip();
        ctx.fillStyle = clair ? '#f1f2f5' : 'rgba(255,255,255,0.045)';
        ctx.fillRect(-l / 2, -h / 2, l, 58);
        ctx.fillStyle = clair ? '#e3e5ea' : theme.bord;
        ctx.fillRect(-l / 2, -h / 2 + 57, l, 1.6);
        ctx.restore();
        ['#ff6159', '#ffbd2e', '#29c740'].forEach((c, i) => {
          ctx.fillStyle = c;
          ctx.beginPath();
          ctx.arc(-l / 2 + 32 + i * 27, -h / 2 + 29, 8, 0, 2 * Math.PI);
          ctx.fill();
        });
        if (e['titre']) {
          const large = largeurTexte(e['titre'], 500, 22, theme.police);
          ecrire(ctx, e['titre'], -large / 2, -h / 2 + 37, 22, 500, theme.police, couleur('texteDoux', clair));
        }
        break;
      }
      case 'icone': {
        const taille = tailleDe(n);
        if (e['tuile']) {
          const c = coteTuile(n);
          plaque(ctx, theme, c, c, c * 0.26, clair ? '#eef0f5' : theme.tuile, clair, pose['actif']!);
        }
        const m = ctx.getTransform();
        poserImage(ctx, images.get(n)!, taille, Math.hypot(m.a, m.b), pose['pixels']!);
        break;
      }
      case 'texte': {
        const { lignes, largeurs, l, h } = mise(n);
        const px = tailleDe(n), g = graisseDe(n), pas = h / lignes.length;
        const teinte = e['accent'] ? theme.accent : couleur(e['couleur'], clair);
        let reste = e['frappe'] ? Math.floor((t - n.debut) * e['frappe']) : Infinity;
        const total = e['frappe'] ? lignes.reduce((a, s) => a + lettresDe(s).length, 0) : 0;
        const fini = total / (e['frappe'] || 1);
        for (const [i, texte] of lignes.entries()) {
          const large = largeurs[i]!;
          const x = decalage(n, l) + (e['alignement'] === 'gauche' ? 0 : e['alignement'] === 'droite' ? l - large : (l - large) / 2);
          const y = -h / 2 + pas * (i + 0.5) + px * 0.35;
          const lettres = e['frappe'] ? lettresDe(texte) : null;
          const tout = !lettres || reste >= lettres.length;
          const vu = tout ? large : largeurTexte(lettres.slice(0, reste).join(''), g, px, theme.police);
          ctx.save();
          if (!tout) {
            ctx.beginPath();
            ctx.rect(x - px, y - px * 1.2, px + vu, px * 1.7);
            ctx.clip();
          }
          ecrire(ctx, texte, x, y, px, g, theme.police, teinte, large);
          ctx.restore();
          // Le curseur suit la frappe, puis clignote un instant au bout de la dernière ligne.
          const apres = t - n.debut - fini;
          const ici = lettres && (!tout || (i === lignes.length - 1 && apres < 1.2 && Math.floor(Math.max(0, apres) / 0.3) % 2 === 0));
          if (ici) {
            ctx.fillStyle = theme.accent[1];
            ctx.fillRect(x + vu + px * 0.08, y - px * 0.78, Math.max(2, px * 0.08), px * 0.98);
          }
          if (lettres) reste -= lettres.length;
          if (!tout) break;
        }
        break;
      }
      case 'compteur': {
        const px = tailleDe(n);
        const { morceaux, l } = chiffres(n, pose['valeur']!);
        const teinte = e['accent'] ? theme.accent : couleur(e['couleur'], clair);
        const gauche = decalage(n, l);
        let x = gauche;
        for (const m of morceaux) {
          // Le dégradé court sur tout le nombre, pas sur chaque chiffre.
          ecrire(ctx, m.texte, x + m.retrait, px * 0.35, px, graisseDe(n), theme.police, teinte, l, gauche - x - m.retrait);
          x += m.place;
        }
        break;
      }
      case 'jauge': {
        const [l, h] = dimensionsJauge(n);
        const vertical = !!e['verticale'];
        const r = Math.min(l, h) / 2, v = borner(pose['valeur']!);
        rectangle(ctx, l, h, r);
        ctx.fillStyle = clair ? 'rgba(24,32,51,0.09)' : 'rgba(255,255,255,0.11)';
        ctx.fill();
        if (v <= 0) break;
        ctx.save();
        ctx.clip();
        ctx.fillStyle = e['couleur'] ? couleur(e['couleur'], clair) : vertical
          ? degrade(ctx, theme.accent, 0, -h / 2, 0, h / 2)
          : degrade(ctx, theme.accent, -l / 2, 0, l / 2, 0);
        ctx.beginPath();
        if (vertical) ctx.roundRect(-l / 2, h / 2 - h * v, l, h * v + r, r);
        else ctx.roundRect(-l / 2 - r, -h / 2, l * v + r, h, r);
        ctx.fill();
        ctx.restore();
        break;
      }
      case 'trait': {
        const points = e['points'] as [number, number][];
        const ep = (e['epaisseur'] as number) ?? 6;
        const fait = partie(points, pose['trace']!);
        if (fait.longueur <= 0) break;
        const [a, b] = [points[0]!, points.at(-1)!];
        const teinte = e['accent'] ? degrade(ctx, theme.accent, a[0], a[1], b[0], b[1]) : couleur(e['couleur'], clair, 'texteDoux');
        ctx.strokeStyle = teinte;
        ctx.fillStyle = teinte;
        ctx.lineWidth = ep;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const [bx, by] = fait.points.at(-1)!;
        const tete = e['fleche'] ? Math.max(18, ep * 3.5) * Math.min(1, fait.longueur / 40) : 0;
        // La ligne s'arrête sous la pointe, pour ne pas la dépasser.
        const corps = tete ? partie(fait.points, 1 - Math.min(1, (tete * 0.6) / fait.longueur)).points : fait.points;
        if (e['pointille']) ctx.setLineDash([ep * 1.4, ep * 2.4]);
        ligne(ctx, corps);
        ctx.setLineDash([]);
        if (tete) {
          ctx.translate(bx, by);
          ctx.rotate(fait.angle);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(-tete, -tete * 0.6);
          ctx.lineTo(-tete, tete * 0.6);
          ctx.closePath();
          ctx.fill();
        }
        break;
      }
      case 'coche': {
        const d = tailleDe(n), trace = pose['trace']!;
        const rond = courber('sortie', trace / 0.4);
        if (rond <= 0) break;
        ctx.fillStyle = couleur(e['couleur'], clair, 'ok');
        ctx.beginPath();
        ctx.arc(0, 0, (d / 2) * rond, 0, 2 * Math.PI);
        ctx.fill();
        const fait = partie([[-0.23 * d, 0.01 * d], [-0.07 * d, 0.17 * d], [0.24 * d, -0.15 * d]], (trace - 0.35) / 0.65);
        if (fait.longueur <= 0) break;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = d * 0.11;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ligne(ctx, fait.points);
        break;
      }
      case 'dessin':
        try {
          await e['dessiner'](ctx, { t, age: t - n.debut });
        } catch (err) {
          throw erreur(`${n.nom} : dessiner a échoué : ${messageDe(err)}`);
        }
        break;
    }
    for (const enfant of n.enfants) {
      const p = poseDe(enfant, t);
      if (!p) continue;
      ctx.save();
      placer(ctx, p, p['x']!, p['y']!, 1);
      await poser(ctx, enfant, p, t, profondeur);
      ctx.restore();
    }
  }

  function placer(ctx: SKRSContext2D, pose: Record<string, number>, x: number, y: number, s: number): void {
    ctx.translate(x, y);
    if (pose['rotation']) ctx.rotate((pose['rotation'] * Math.PI) / 180);
    ctx.scale(s * pose['echelle']!, s * pose['echelle']!);
  }

  /**
   * Toile de travail du niveau `cle`, réutilisée tant que sa taille suffit sans excès. Une toile bien plus grande
   * que le besoin coûterait à chaque image : le flou et la recopie la parcourent tout entière.
   */
  function toile(cle: string, l: number, h: number): SKRSContext2D {
    const pl = Math.ceil(l / 64) * 64, ph = Math.ceil(h / 64) * 64;
    const nom = `${cle}|${pl}x${ph}`;
    let c = toiles.get(nom);
    if (!c) {
      if (toiles.size >= 48) toiles.clear();
      toiles.set(nom, (c = createCanvas(pl, ph)));
    }
    const x = c.getContext('2d');
    x.reset();
    return x;
  }

  /** Pose un élément : directement, ou par une toile à part quand opacité ou flou valent pour l'ensemble. */
  async function poser(ctx: SKRSContext2D, n: Noeud, pose: Record<string, number>, t: number, profondeur: number): Promise<void> {
    const m = ctx.getTransform();
    const densite = Math.hypot(m.a, m.b);
    const sigma = pose['flou']! * densite;
    const unTrace = n.type === 'texte' || n.type === 'compteur' || (n.type === 'icone' && !n.e['tuile']);
    const opacite = pose['opacite']!;
    if (sigma < 0.35 && (opacite > 0.999 || unTrace)) {
      ctx.save();
      ctx.globalAlpha *= opacite;
      await contenu(ctx, n, pose, t, profondeur);
      ctx.restore();
      return;
    }
    const W = ctx.canvas.width, H = ctx.canvas.height, marge = Math.ceil(3 * sigma);
    let x0 = -marge, y0 = -marge, x1 = W + marge, y1 = H + marge;
    const b = boite(n, pose, t);
    if (b) {
      const coins = [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]] as const;
      const xs = coins.map(([x, y]) => m.a * x + m.c * y + m.e), ys = coins.map(([x, y]) => m.b * x + m.d * y + m.f);
      x0 = Math.max(x0, Math.floor(Math.min(...xs)) - marge);
      y0 = Math.max(y0, Math.floor(Math.min(...ys)) - marge);
      x1 = Math.min(x1, Math.ceil(Math.max(...xs)) + marge);
      y1 = Math.min(y1, Math.ceil(Math.max(...ys)) + marge);
    }
    const l = x1 - x0, h = y1 - y0;
    if (l <= 0 || h <= 0) return;
    const x = toile(`plein ${profondeur}`, l, h);
    x.setTransform(m.a, m.b, m.c, m.d, m.e - x0, m.f - y0);
    await contenu(x, n, pose, t, profondeur + 1);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha *= opacite;
    if (sigma < 0.35) ctx.drawImage(x.canvas, 0, 0, l, h, x0, y0, l, h);
    else {
      // Flouter en petit puis agrandir, comme scene.ts.
      const k = Math.max(1, Math.min(8, sigma / 1.5));
      const pl = Math.ceil(l / k), ph = Math.ceil(h / k);
      const petite = toile(`petite ${profondeur}`, pl, ph);
      petite.drawImage(x.canvas, 0, 0, l, h, 0, 0, l / k, h / k);
      const floue = toile(`floue ${profondeur}`, pl, ph);
      floue.filter = `blur(${sigma / k}px)`;
      floue.drawImage(petite.canvas, 0, 0, pl, ph, 0, 0, pl, ph);
      ctx.drawImage(floue.canvas, 0, 0, pl, ph, x0, y0, pl * k, ph * k);
    }
    ctx.restore();
  }

  /** Dégradé nuit et vignette, calculés une fois par taille de cadre. */
  function nuit(W: number, H: number): Canvas {
    if (fondPret?.width === W && fondPret.height === H) return fondPret;
    const c = createCanvas(W, H);
    const x = c.getContext('2d');
    const [centre, bords] = typeof theme.fond === 'string' ? [theme.fond, theme.fond] : theme.fond;
    const g = x.createRadialGradient(W / 2, H * 0.42, 0, W / 2, H * 0.42, Math.hypot(W, H) * 0.58);
    g.addColorStop(0, centre);
    g.addColorStop(1, bords);
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    const v = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) / 2);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.35)');
    x.fillStyle = v;
    x.fillRect(0, 0, W, H);
    // Un grain d'un niveau, à graine fixe : un dégradé sombre ne fait pas d'anneaux une fois encodé.
    const d = x.getImageData(0, 0, W, H);
    for (let i = 0, a = 1; i < d.data.length; i += 4) {
      a = (a * 48271) % 2147483647;
      const grain = (a % 3) - 1;
      for (let k = 0; k < 3; k++) d.data[i + k] = d.data[i + k]! + grain;
    }
    x.putImageData(d, 0, 0);
    return (fondPret = c);
  }

  /** Quadrillage et croix, dans un plan plus lointain que les éléments : il glisse moins vite qu'eux. */
  function quadrillage(ctx: SKRSContext2D, v: Vue, rayon: number): void {
    const s = 1 / (1 / v.zoom + 0.5);
    const monde = 112, pas = monde * s;
    const teinte = (alpha: number) => {
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rayon);
      g.addColorStop(0, `rgba(150,180,255,${alpha})`);
      g.addColorStop(1, 'rgba(150,180,255,0)');
      return g;
    };
    const lignes = (centre: number) => {
      const liste: { p: number; i: number }[] = [];
      for (let i = Math.floor((centre - rayon / s) / monde); i * monde <= centre + rayon / s; i++) liste.push({ p: (i * monde - centre) * s, i });
      return liste;
    };
    const xs = lignes(v.x), ys = lignes(v.y);
    ctx.fillStyle = teinte(0.085);
    for (const { p } of xs) ctx.fillRect(p - 0.7, -rayon, 1.4, 2 * rayon);
    for (const { p } of ys) ctx.fillRect(-rayon, p - 0.7, 2 * rayon, 1.4);
    ctx.fillStyle = teinte(0.34);
    const bras = Math.min(8, pas * 0.12);
    ctx.beginPath();
    for (const a of xs) {
      if (a.i % 2) continue;
      for (const b of ys) {
        if (b.i % 2) continue;
        ctx.rect(a.p - bras, b.p - 1, 2 * bras, 2);
        ctx.rect(a.p - 1, b.p - bras, 2, 2 * bras);
      }
    }
    ctx.fill();
  }

  return async (ctx, { t, largeur: W, hauteur: H }) => {
    await (chargement ??= charger());
    const u = Math.min(W, H) / 1080;
    const v = vue(t);
    ctx.save();
    if (options.fond !== false) ctx.drawImage(nuit(W, H), 0, 0);
    ctx.translate(W / 2, H / 2);
    ctx.scale(u, u);
    if (v.rotation) ctx.rotate((-v.rotation * Math.PI) / 180);
    if (options.fond !== false) quadrillage(ctx, v, Math.hypot(W, H) / 2 / u);
    // Du plus loin au plus près ; le tri est stable.
    for (const n of racines.toSorted((a, b) => (b.e['profondeur'] ?? 0) - (a.e['profondeur'] ?? 0))) {
      const d = 1 / v.zoom + ((n.e['profondeur'] as number) ?? 0);
      if (d <= 0.05) continue;
      const pose = poseDe(n, t);
      if (!pose) continue;
      const s = 1 / d;
      ctx.save();
      placer(ctx, pose, (pose['x']! - v.x) * s, (pose['y']! - v.y) * s, s);
      // Le flou d'un élément est dans son repère : il suit donc sa distance.
      await poser(ctx, n, pose, t, 0);
      ctx.restore();
    }
    ctx.restore();
  };
}

// ── Calage sur la voix ──────────────────────────────────────────────────────

const jetons = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('œ', 'oe').replaceAll('æ', 'ae').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function ecart(a: string, b: string): number {
  let ligne = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const suivante = [i];
    for (let j = 1; j <= b.length; j++) suivante[j] = Math.min(ligne[j]! + 1, suivante[j - 1]! + 1, ligne[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    ligne = suivante;
  }
  return ligne[b.length]!;
}

/**
 * `quand(url, fichier)` lit une fiche de voix ou des sous-titres et rend `(terme, { n, apres, decalage }) => secondes` :
 * le début de la n-ième fois que le terme est dit à partir de `apres`. `origine` (le `debut` du calque) est retranchée
 * de tous les temps : ce qui est dit avant le calque ne compte alors pas.
 */
export function quand(url: string, fichier: string, { origine = 0 } = {}) {
  const chemin = resolve(dirname(fileURLToPath(url)), fichier);
  let lu: { mots?: Mot[]; segments?: { mots?: Mot[] }[] };
  try {
    lu = JSON.parse(readFileSync(chemin, 'utf8'));
  } catch (e) {
    throw erreur(`quand : ${chemin} illisible : ${messageDe(e)}`);
  }
  const mots = lu.mots ?? lu.segments?.flatMap((s) => s.mots ?? []) ?? [];
  if (!mots.length) throw erreur(`quand : aucun mot calé dans ${chemin} (« mots » ou « segments[].mots »)`);
  const dits = mots.flatMap((m) => jetons(m.texte).map((j) => ({ j, texte: m.texte, t: m.debut - origine })));
  return (terme: string, { n = 1, apres = 0, decalage = 0 } = {}): number => {
    const cherches = jetons(terme);
    const trouves = cherches.length
      ? dits.filter((d, i) => d.t >= apres && cherches.every((c, k) => dits[i + k]?.j === c))
      : [];
    const trouve = trouves[n - 1];
    if (trouve) return trouve.t + decalage;
    const uniques = [...new Map(dits.map((d) => [d.j, d])).values()];
    const proches = uniques
      .map((d) => ({ d, e: ecart(cherches[0] ?? '', d.j) / Math.max(d.j.length, cherches[0]?.length ?? 1) }))
      .sort((a, b) => a.e - b.e)
      .slice(0, 8)
      .map(({ d }) => `« ${d.texte} » (${d.t.toFixed(2)} s)`);
    throw erreur(
      `quand : « ${terme} » (n = ${n}${apres ? `, après ${apres} s` : ''}) introuvable dans ${fichier} : dit ${trouves.length} fois`,
      `Mots proches : ${proches.join(', ')}`,
    );
  };
}

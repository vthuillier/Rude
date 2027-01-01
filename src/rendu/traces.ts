// Primitives de dessin vectoriel communes à `rude/infographie` et `rude/habillage`.
import { convertSVGTextToPath, createCanvas, Path2D, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { borner, melanger } from './animation.ts';
import { couvre, fonte, secoursDe } from './polices.ts';
import { largeurDe } from './texte.ts';

export interface Theme {
  /** Une couleur, ou [centre, bords]. */
  fond: string | [string, string];
  carte: string; carteClaire: string; tuile: string; chaud: string; bord: string;
  texte: string; texteDoux: string; encre: string; encreDouce: string;
  accent: [string, string];
  ok: string; alerte: string; police: string;
}

export const THEME: Theme = {
  fond: ['#10223f', '#050c19'],
  carte: '#162441', carteClaire: '#fdfdfc', tuile: '#1d2d50', chaud: '#2c2332', bord: 'rgba(255,255,255,0.09)',
  texte: '#f6f8fd', texteDoux: '#97a7c6', encre: '#182033', encreDouce: '#6b7488',
  accent: ['#ffa94d', '#f0580e'],
  ok: '#23b169', alerte: '#ef5350', police: 'Poppins',
};

// ── Texte ───────────────────────────────────────────────────────────────────

// Les lettres sont tracées en courbes, et non avec `fillText` : celui-ci cale chaque lettre sur la grille des
// pixels, et un texte tremble alors pendant un zoom lent. Les émojis, en couleurs, restent à `fillText`.
const traces = new Map<string, Path2D>();
const EMOJI = /\p{Extended_Pictographic}/u;
const echapper = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Ajoute à `p` le tracé d'un texte d'une seule police, décalé de `dx` (corps 100). */
function convertir(p: Path2D, texte: string, poids: string, police: string, dx: number): void {
  const svg = convertSVGTextToPath(
    `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><text xml:space="preserve" font-family="${police.replaceAll('"', '')}" font-weight="${poids}" font-size="100">${echapper(texte)}</text></svg>`,
  ).toString();
  // Une lettre posée à l'origine n'a pas de `transform`.
  for (const [, x = 0, y = 0, d] of svg.matchAll(/<path (?:transform="translate\(([-\d.e]+)(?:[ ,]+([-\d.e]+))?\)" )?d="([^"]+)"/g)) {
    p.addPath(new Path2D(d), { a: 1, b: 0, c: 0, d: 1, e: Number(x) + dx, f: Number(y) });
  }
}

/** Les morceaux d'une même police : la demandée, ou le secours pour ce qu'elle n'a pas. */
function morceaux(texte: string, police: string): { texte: string; police: string; avant: string }[] {
  const liste: { texte: string; police: string; avant: string }[] = [];
  let avant = '';
  for (const c of texte) {
    // Vide : ni l'une ni l'autre ne l'a, le système choisit. Seul dans son morceau : deux signes voisins peuvent venir de deux polices.
    const pol = couvre(police, c) ? police : couvre(secoursDe(police), c) ? secoursDe(police) : '';
    const dernier = liste.at(-1);
    if (pol && dernier?.police === pol) dernier.texte += c;
    else liste.push({ texte: c, police: pol, avant });
    avant += c;
  }
  return liste;
}

/** Tracé d'une ligne en corps 100, ligne de base à l'origine. */
export function traceDe(texte: string, graisse: number, police: string): Path2D {
  const poids = fonte(graisse, 100, police).split(' ')[0];
  const cle = `${poids}|${police}|${texte}`;
  let p = traces.get(cle);
  if (p) return p;
  p = new Path2D();
  // La conversion s'arrête au premier changement de police : un morceau à la fois.
  for (const m of morceaux(texte, police)) {
    const pol = m.police || 'Poppins';
    convertir(p, m.texte, pol === police ? poids! : String(fonte(graisse, 100, pol).split(' ')[0]), pol, m.avant ? largeurTexte(m.avant, graisse, 100, police) : 0);
  }
  if (traces.size > 2000) traces.clear();
  traces.set(cle, p);
  return p;
}

export const largeurTexte = (texte: string, graisse: number, px: number, police: string) =>
  (largeurDe(texte, { police, graisse, px: 100, couleur: '' }) * px) / 100;

/** `x`, `y` : début de la ligne de base. Deux couleurs : dégradé sur `largeur`, à partir de x + `depart`. */
export function ecrire(ctx: SKRSContext2D, texte: string, x: number, y: number, px: number, graisse: number, police: string, couleur: string | [string, string], largeur = 0, depart = 0): void {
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

export function degrade(ctx: SKRSContext2D, couleurs: [string, string], x0: number, y0: number, x1: number, y1: number) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, couleurs[0]);
  g.addColorStop(1, couleurs[1]);
  return g;
}

// ── Formes ──────────────────────────────────────────────────────────────────

const ombres = new Map<string, Canvas>();

/** Ombre douce d'un rectangle arrondi : floutée une fois, en petit, puis agrandie. */
export function ombre(ctx: SKRSContext2D, l: number, h: number, r: number, couleur: string, opacite: number, dy: number): void {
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

export function rectangle(ctx: SKRSContext2D, l: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(-l / 2, -h / 2, l, h, Math.max(0, Math.min(r, l / 2, h / 2)));
}

/** Le corps d'une carte, d'une fenêtre ou d'une tuile. `actif` : bord orange et fond réchauffé. */
export function plaque(ctx: SKRSContext2D, theme: Theme, l: number, h: number, r: number, fond: string, clair: boolean, actif: number): void {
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
export function partie(points: [number, number][], trace: number): { points: [number, number][]; angle: number; longueur: number } {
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

export function ligne(ctx: SKRSContext2D, points: [number, number][]): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
}

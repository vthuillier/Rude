// Habillage prêt à poser : un calque `code` avec `"module": "rude:habillage/<nom>"`, réglé par ses `parametres`.
// Repère : unités de 1/1080 du petit côté, origine au coin du cadre. L'entrée et la sortie suivent la durée du calque.
import { createCanvas, loadImage, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RACINE } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { cheminMedia } from '../noyau/projet.ts';
import type { InfosDessin, InfosSon } from '../noyau/types.ts';
import { borner, courber, melanger } from './animation.ts';
import { composer, dessinerCinetique, etaler, motsDuCalque, passages, STYLES_CINETIQUE, zoneCinetique, type Contexte, type Options } from './cinetique.ts';
import { insecables } from './blocs.ts';
import { dessinerIcone, iconeDe, STYLES_ICONE, type StyleIcone } from './icones.ts';
import { infographie } from './infographie.ts';
import { fonte } from './polices.ts';
import { couper } from './texte.ts';
import { degrade, ecrire, largeurTexte, ligne, ombre, partie } from './traces.ts';

export const PREFIXE = 'rude:habillage/';

type Dessin = (ctx: SKRSContext2D, infos: InfosDessin) => unknown;
type Parametres = Record<string, any>;

/** Ce que reçoit un élément à chaque image. */
interface Cadre {
  t: number; duree: number; p: number;
  L: number; H: number;
  /** Zone sûre : en vertical, 12 % du haut et 20 % du bas sont couverts par l'interface des plateformes. */
  x0: number; y0: number; x1: number; y1: number;
  vertical: boolean;
  /** `t` pour tout ce qui est arrivée : avec `depart: 'pose'`, elle est déjà passée. */
  age: number;
  /** Entrée (0 à 1) sur les premières `duree` secondes à partir de `apres`. */
  entre(apres?: number, duree?: number): number;
  /** 0, puis 1 à la toute fin du calque. */
  sort: number;
  son: InfosSon | undefined;
  images: Image[];
  /** Ce que `preparer` a lu. */
  donnees?: any;
}

interface Element {
  description: string;
  parametres: Parametres;
  choix?: Record<string, string[]>;
  /** Place par défaut dans la zone sûre : -1, 0 ou 1 sur chaque axe. Absente : l'élément occupe tout le cadre. */
  ancre?: [number, number];
  taille?(p: Parametres, c: Cadre): [number, number];
  /** Dessine centré sur l'origine (avec `ancre`), sinon dans le cadre entier. */
  dessiner(ctx: SKRSContext2D, p: Parametres, c: Cadre, taille: [number, number]): void | Promise<void>;
  /** Rectangle occupé par un élément sans `ancre`, en unités ; absent : il couvre le cadre ou désigne un point. */
  zone?(p: Parametres, c: Cadre): [number, number, number, number] | null;
  /** Reste opaque jusqu'au bout : les fonds. */
  sansFondu?: boolean;
  images?: string[];
  verifier?(p: Parametres): void;
  preparer?(p: Parametres, projet: string, contexte: Contexte): unknown;
  son?: boolean;
  /** Bandeau : 20 % plus grand en vertical, où il est lu sur un téléphone. */
  bandeau?: boolean;
}

const DEPARTS = ['anime', 'pose'];
const COMMUNS = { depart: 'anime', echelle: 1, police: '', accent: '#ff7a1a', couleur: '#ffffff', fond: '#101a2e' };
const PLACE = { x: null, y: null };

// ── Outils ──────────────────────────────────────────────────────────────────

const police = (p: Parametres, defaut = 'Poppins') => p['police'] || defaut;
const large = (s: string, px: number, graisse: number, pol: string) => largeurTexte(s, graisse, px, pol);
/** La plus grande taille (au plus `px`) à laquelle le texte tient sur `l`. */
const ajuster = (s: string, px: number, graisse: number, pol: string, l: number) => Math.min(px, (px * l) / Math.max(1, large(s, px, graisse, pol)));
const lignes = (s: string, px: number, graisse: number, pol: string, l: number) => (s ? couper(insecables(s), { police: pol, graisse, px: 100, couleur: '' }, (l * 100) / px) : []);
/** Les mêmes lignes, de longueurs voisines : un titre ne finit pas sur un mot seul. */
function equilibrer(s: string, px: number, graisse: number, pol: string, l: number): string[] {
  const n = lignes(s, px, graisse, pol, l).length;
  let serre = l;
  const mot = plusLarge(insecables(s).split(/[ \t\n]+/), px, graisse, pol);
  while (n > 1 && serre > l * 0.4 && serre * 0.96 >= mot && lignes(s, px, graisse, pol, serre * 0.96).length === n) serre *= 0.96;
  return lignes(s, px, graisse, pol, serre);
}
const plusLarge = (liste: string[], px: number, graisse: number, pol: string) => Math.max(0, ...liste.map((s) => large(s, px, graisse, pol)));

function mot(ctx: SKRSContext2D, s: string, x: number, y: number, px: number, graisse: number, pol: string, couleur: string, align: 'gauche' | 'centre' | 'droite' = 'gauche'): void {
  if (!s) return;
  const l = large(s, px, graisse, pol);
  ecrire(ctx, s, align === 'gauche' ? x : align === 'droite' ? x - l : x - l / 2, y, px, graisse, pol, couleur, l);
}

/** Le même, avec un contour : lisible sur n'importe quelle vidéo. */
function cerne(ctx: SKRSContext2D, s: string, x: number, y: number, px: number, graisse: number, pol: string, couleur: string, contour = '#0b0d14'): void {
  if (!s) return;
  ctx.save();
  ctx.font = `400 ${px}px "${pol}"`;
  const l = large(s, px, graisse, pol);
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = px * 0.2;
  ctx.shadowOffsetY = px * 0.06;
  // Le contour est le tracé épaissi : quatre directions suffisent à cette taille.
  const e = px * 0.055;
  for (let i = 0; i < 12; i++) {
    ecrire(ctx, s, x - l / 2 + e * Math.cos((i * Math.PI) / 6), y + e * Math.sin((i * Math.PI) / 6), px, graisse, pol, contour);
    ctx.shadowColor = 'transparent';
  }
  ecrire(ctx, s, x - l / 2, y, px, graisse, pol, couleur);
  ctx.restore();
}

function pave(ctx: SKRSContext2D, x: number, y: number, l: number, h: number, r: number, couleur: string | CanvasGradient): void {
  if (l <= 0 || h <= 0) return;
  ctx.fillStyle = couleur;
  ctx.beginPath();
  ctx.roundRect(x, y, l, h, Math.max(0, Math.min(r, l / 2, h / 2)));
  ctx.fill();
}

/** Plaque centrée avec son ombre douce. */
function plaque(ctx: SKRSContext2D, l: number, h: number, r: number, couleur: string | CanvasGradient, force = 0.45): void {
  ombre(ctx, l, h, r, '#000000', force, 14);
  pave(ctx, -l / 2, -h / 2, l, h, r, couleur);
}

function disque(ctx: SKRSContext2D, x: number, y: number, r: number, couleur: string | CanvasGradient): void {
  if (r <= 0) return;
  ctx.fillStyle = couleur;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  ctx.fill();
}

function trait(ctx: SKRSContext2D, points: [number, number][], couleur: string, ep: number, part = 1): void {
  const fait = partie(points, part);
  if (fait.longueur <= 0) return;
  ctx.strokeStyle = couleur;
  ctx.lineWidth = ep;
  ctx.lineCap = ctx.lineJoin = 'round';
  ligne(ctx, fait.points);
}

/** Dépassement léger puis retour : l'arrivée « qui claque ». */
const ressort = (p: number) => {
  const q = borner(p) - 1;
  return 1 + 2.4 * q ** 3 + 1.4 * q ** 2;
};

/** Suite pseudo-aléatoire fixe : la même image à chaque rendu. */
const alea = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const liste = (v: unknown, qui: string, test: (x: any) => boolean, quoi: string) => {
  if (!Array.isArray(v) || !v.every(test)) throw new ErreurRude(`habillage : « ${qui} » attend une liste ${quoi}`);
};
const texte = (v: unknown) => typeof v === 'string';

/** Fond des cartons : dégradé qui dérive, lueurs et deux anneaux qui respirent. */
/** `echelle` des éléments plein cadre : le contenu grossit autour d'un point, le fond ne bouge pas. */
function grossir(ctx: SKRSContext2D, k: number, x: number, y: number): void {
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.translate(-x, -y);
}

function fondCarton(ctx: SKRSContext2D, p: Parametres, c: Cadre): void {
  fond.dessiner(ctx, { style: 'degrade', couleurs: [p['fond'], p['fond2']], vitesse: 1.6, graine: 1, accent: p['accent'] }, c, [c.L, c.H]);
  ctx.save();
  ctx.lineWidth = 3;
  for (const [i, x, y, r] of [[0, 0.06, 0.1, 300], [1, 0.95, 0.9, 380]] as const) {
    const respire = (1 + 0.05 * Math.sin(c.t * 1.3 + i * 2)) * c.entre(i * 0.1, 1);
    const cx = c.L * x + 24 * Math.sin(c.t * 0.5 + i), cy = c.H * y + 24 * Math.cos(c.t * 0.4 + i);
    disque(ctx, cx, cy, r * respire, 'rgba(255,255,255,0.045)');
    ctx.save();
    ctx.globalAlpha *= i ? 0.14 : 0.4;
    ctx.strokeStyle = i ? '#ffffff' : p['accent'];
    ctx.beginPath();
    ctx.arc(cx, cy, (r + 46) * respire, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

/** Lignes centrées, empilées à partir de `y` ; chacune monte et apparaît à son tour. */
function bloc(ctx: SKRSContext2D, c: Cadre, textes: string[], x: number, y: number, px: number, graisse: number, pol: string, couleur: string, apres: number): number {
  const alpha = ctx.globalAlpha;
  textes.forEach((s, i) => {
    const p = c.entre(apres + i * 0.09);
    ctx.globalAlpha = alpha * p;
    mot(ctx, s, x, y + px * 0.98 + i * px * 1.2 + (1 - p) * 40, px, graisse, pol, couleur, 'centre');
  });
  ctx.globalAlpha = alpha;
  return textes.length * px * 1.2;
}

// ── Éléments ────────────────────────────────────────────────────────────────

const mesureNom = (p: Parametres, c: Cadre) => {
  const pol = police(p), max = Math.min(900, c.x1 - c.x0 - (p['style'] === 'carte' ? 220 : 120));
  const px = ajuster(p['nom'], 58, 700, pol, max);
  const sous = lignes(p['fonction'], 38, 500, pol, max);
  const l = Math.max(large(p['nom'], px, 700, pol), plusLarge(sous, 38, 500, pol));
  return { pol, px, sous, l, h: px * 1.3 + sous.length * 50 };
};

const nom: Element = {
  bandeau: true,
  description: 'Bandeau nom et fonction (style : bandeau, carte, ligne)',
  parametres: { nom: 'Prénom Nom', fonction: 'Sa fonction', style: 'bandeau', ...PLACE, ...COMMUNS },
  choix: { style: ['bandeau', 'carte', 'ligne'] },
  ancre: [-1, 1],
  taille(p, c) {
    const m = mesureNom(p, c);
    return p['style'] === 'carte' ? [m.l + 214, m.h + 44] : p['style'] === 'ligne' ? [m.l, m.h + 20] : [m.l + 90, m.h + 40];
  },
  dessiner(ctx, p, c, [l, h]) {
    const { pol, px, sous } = mesureNom(p, c);
    const e = c.entre(0, 0.55), haut = -h / 2, gauche = -l / 2;
    const textes = (x: number, y: number, couleur: string, accent: string, apres: number) => {
      const p1 = c.entre(apres), alpha = ctx.globalAlpha;
      ctx.globalAlpha = alpha * p1;
      mot(ctx, p['nom'], x - (1 - p1) * 46, y + px * 0.98, px, 700, pol, couleur);
      const p2 = c.entre(apres + 0.12);
      ctx.globalAlpha = alpha * p2;
      sous.forEach((s, i) => mot(ctx, s, x - (1 - p2) * 46, y + px * 1.3 + 36 + i * 50, 38, 500, pol, accent));
      ctx.globalAlpha = alpha;
    };
    ctx.translate(-c.sort * 90, 0);
    if (p['style'] === 'ligne') {
      ctx.shadowColor = 'rgba(0,0,0,0.7)';
      ctx.shadowBlur = 18;
      textes(gauche, haut, p['couleur'], p['couleur'], 0.1);
      ctx.shadowColor = 'transparent';
      pave(ctx, gauche, haut + px * 1.22, Math.min(l, 260) * c.entre(0.15, 0.6), 9, 4.5, p['accent']);
    } else if (p['style'] === 'carte') {
      ctx.translate(0, (1 - e) * 70);
      ctx.globalAlpha *= borner(e * 2);
      plaque(ctx, l, h, 34, '#fdfdfc');
      const r = Math.min(58, h / 2 - 18);
      disque(ctx, gauche + 30 + r, 0, r * ressort(c.entre(0.12)), p['accent']);
      mot(ctx, p['nom'].trim().charAt(0).toUpperCase(), gauche + 30 + r, r * 0.37, r * 1.05, 700, pol, '#ffffff', 'centre');
      textes(gauche + 56 + 2 * r, haut + 22, '#182033', p['accent'], 0.15);
    } else {
      ctx.save();
      ctx.beginPath();
      ctx.rect(gauche - 80, haut - 80, (l + 160) * e, h + 160);
      ctx.clip();
      plaque(ctx, l, h, 18, p['fond']);
      ctx.restore();
      pave(ctx, gauche, haut, 14, h * c.entre(0, 0.35), 7, p['accent']);
      textes(gauche + 48, haut + 20, p['couleur'], p['accent'], 0.18);
    }
  },
};

function mesureTitre(p: Parametres, c: Cadre) {
  const style = p['style'] as string;
  const pol = police(p, style === 'contour' ? 'Anton' : style === 'minimal' ? 'DM Serif Display' : 'Poppins');
  const graisse = style === 'contour' || style === 'minimal' ? 400 : 800;
  const max = Math.min(1500, c.L * 0.86) / Math.max(1, p['echelle']);
  const grand = style === 'contour' ? p['titre'].toUpperCase() : p['titre'];
  // La police se réduit jusqu'à tenir en trois lignes.
  let px = style === 'contour' ? 190 : 120;
  while (px > 48 && (lignes(grand, px, graisse, pol, max).length > 3 || lignes(grand, px, graisse, pol, max).some((s) => large(s, px, graisse, pol) > max))) px -= 4;
  const t = equilibrer(grand, px, graisse, pol, max), sous = equilibrer(p['sousTitre'], 44, 500, police(p), max);
  const sur = p['surtitre'].toUpperCase();
  const h = (sur ? 76 : 0) + t.length * px * 1.2 + (sous.length ? 60 + sous.length * 54 : 0);
  return { pol, graisse, px, t, sous, sur, h };
}

const titre: Element = {
  description: 'Carton de titre plein cadre (style : plein, bandes, contour, minimal)',
  parametres: { titre: 'Titre de la vidéo', sousTitre: '', surtitre: '', style: 'plein', ...COMMUNS, fond: '#173272', fond2: '#4a1d63' },
  choix: { style: ['plein', 'bandes', 'contour', 'minimal'] },
  zone(p, c) {
    if (p['style'] !== 'contour') return null;
    const { pol, px, t, sous, sur, h } = mesureTitre(p, c);
    const k = p['echelle'], milieu = c.H * (c.vertical ? 0.46 : 0.5);
    const l = k * Math.max(plusLarge(t, px, 400, pol), plusLarge(sous, 46, 700, police(p)), sur ? large(sur, 34, 700, police(p)) + 60 : 0);
    return [c.L / 2 - l / 2, milieu - (k * h) / 2, l, k * h];
  },
  dessiner(ctx, p, c) {
    const style = p['style'] as string;
    const { pol, graisse, px, t, sous, sur, h } = mesureTitre(p, c);
    const cx = c.L / 2;
    let y = c.H * (c.vertical ? 0.46 : 0.5) - h / 2;
    if (style === 'plein') {
      fondCarton(ctx, p, c);
    } else if (style === 'minimal') {
      ctx.fillStyle = '#f4f1ea';
      ctx.fillRect(0, 0, c.L, c.H);
      const e = c.entre(0, 0.8);
      ctx.strokeStyle = '#1b1f2a';
      ctx.lineWidth = 3;
      ctx.strokeRect(46 + 30 * (1 - e), 46 + 30 * (1 - e), c.L - 92 - 60 * (1 - e), c.H - 92 - 60 * (1 - e));
    } else if (style === 'bandes') {
      // Des bandes obliques traversent, puis le fond reste.
      ctx.fillStyle = p['fond'];
      ctx.fillRect(0, 0, c.L * courber('douce', c.age / 0.35), c.H);
      ctx.save();
      ctx.translate(c.L / 2, c.H / 2);
      ctx.rotate(-0.22);
      const long = Math.hypot(c.L, c.H);
      [[-0.46, 70, p['accent']], [-0.39, 22, '#ffffff'], [0.4, 22, '#ffffff'], [0.47, 70, p['accent']]].forEach(([dy, ep, couleur], i) => {
        const e = c.entre(0.05 + i * 0.07, 0.6), sens = i < 2 ? -1 : 1;
        pave(ctx, -long / 2 + sens * long * (1 - e), (dy as number) * c.H, long, ep as number, 0, couleur as string);
      });
      ctx.restore();
    }
    const encre = style === 'minimal' ? '#1b1f2a' : p['couleur'];
    grossir(ctx, p['echelle'], cx, c.H * (c.vertical ? 0.46 : 0.5));
    if (sur) {
      const l = large(sur, 34, 700, police(p)) + 60, e = c.entre(0.1);
      ctx.save();
      ctx.translate(cx, y + 26);
      ctx.scale(ressort(e), ressort(e));
      pave(ctx, -l / 2, -30, l, 60, 30, p['accent']);
      mot(ctx, sur, 0, 12, 34, 700, police(p), '#ffffff', 'centre');
      ctx.restore();
      y += 76;
    }
    if (style === 'contour') {
      t.forEach((s, i) => {
        const e = c.entre(0.08 + i * 0.12, 0.45);
        if (e <= 0) return;
        ctx.save();
        ctx.translate(cx, y + px * (0.62 + 1.2 * i));
        ctx.scale(ressort(e), ressort(e));
        ctx.globalAlpha *= borner(e * 2);
        cerne(ctx, s, 0, px * 0.36, px, graisse, pol, i === t.length - 1 && t.length > 1 ? p['accent'] : encre);
        ctx.restore();
      });
      y += t.length * px * 1.2;
    } else y += bloc(ctx, c, t, cx, y, px, graisse, pol, encre, 0.2);
    if (sous.length) {
      const e = c.entre(0.4, 0.6);
      pave(ctx, cx - 70 * e, y + 24, 140 * e, 9, 4.5, p['accent']);
      if (style === 'contour') sous.forEach((s, i) => cerne(ctx, s, cx, y + 96 + i * 58, 46, 700, police(p), encre));
      else bloc(ctx, c, sous, cx, y + 54, 44, 500, police(p), style === 'minimal' ? '#4a5064' : '#c3cfe8', 0.45);
    }
  },
};

const chapitre: Element = {
  bandeau: true,
  description: 'Étiquette de chapitre : numéro et intitulé, en haut à gauche',
  parametres: { numero: 1, total: 0, titre: 'Intitulé du chapitre', mot: 'Chapitre', ...PLACE, ...COMMUNS },
  ancre: [-1, -1],
  taille(p, c) {
    const pol = police(p), t = lignes(p['titre'], 46, 700, pol, Math.min(760, c.x1 - c.x0 - 190));
    return [150 + plusLarge(t, 46, 700, pol) + 50, Math.max(140, 88 + t.length * 56)];
  },
  dessiner(ctx, p, c, [l, h]) {
    const pol = police(p), t = lignes(p['titre'], 46, 700, pol, Math.min(760, c.x1 - c.x0 - 190));
    const e = c.entre(0, 0.5), x = -l / 2;
    ctx.translate(-(1 - e) * 120 - c.sort * 120, 0);
    ctx.globalAlpha *= e;
    plaque(ctx, l, h, 26, p['fond']);
    pave(ctx, x, -h / 2, 130, h, 26, degrade(ctx, [p['accent'], p['accent']], x, 0, x + 130, 0));
    const n = String(p['numero']).padStart(2, '0');
    mot(ctx, n, x + 65, 22 * ressort(c.entre(0.1)), ajuster(n, 62, 800, pol, 100), 800, pol, '#ffffff', 'centre');
    const sur = `${p['mot']}${p['total'] ? ` ${p['numero']}/${p['total']}` : ''}`.toUpperCase();
    const haut = -(42 + t.length * 56) / 2;
    mot(ctx, sur, x + 160, haut + 30, 32, 700, pol, p['accent']);
    t.forEach((s, i) => {
      const q = c.entre(0.18 + i * 0.08);
      ctx.save();
      ctx.globalAlpha *= q;
      mot(ctx, s, x + 160 - (1 - q) * 30, haut + 86 + i * 56, 46, 700, pol, p['couleur']);
      ctx.restore();
    });
  },
};

const progression: Element = {
  description: 'Barre de progression : suit la durée du calque (style : barre, segments)',
  parametres: { style: 'barre', position: 'haut', segments: 4, epaisseur: 14, marques: [], y: null, ...COMMUNS, fond: 'rgba(255,255,255,0.28)' },
  choix: { style: ['barre', 'segments'], position: ['haut', 'bas'] },
  sansFondu: true,
  zone(p, c) {
    const ep = p['epaisseur'] * p['echelle'];
    const y = p['y'] !== null ? p['y'] * c.H - ep / 2 : p['position'] === 'haut' ? c.y0 : c.y1 - ep;
    return [c.x0, y - ep / 2, c.x1 - c.x0, 2 * ep];
  },
  dessiner(ctx, p, c) {
    liste(p['marques'], 'marques', (v) => Number.isFinite(v), 'de secondes');
    const ep = p['epaisseur'] * p['echelle'], x = c.x0, l = c.x1 - c.x0;
    const y = p['y'] !== null ? p['y'] * c.H - ep / 2 : p['position'] === 'haut' ? c.y0 : c.y1 - ep;
    const n = p['style'] === 'segments' ? Math.max(1, Math.round(p['segments'])) : 1;
    const trou = n > 1 ? 10 : 0, part = (l - trou * (n - 1)) / n;
    ctx.globalAlpha *= c.entre(0, 0.4);
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 8;
    for (let i = 0; i < n; i++) {
      const gauche = x + i * (part + trou);
      pave(ctx, gauche, y, part, ep, ep / 2, p['fond']);
      const fait = borner(c.p * n - i);
      if (fait > 0) pave(ctx, gauche, y, Math.max(ep, part * fait), ep, ep / 2, p['accent']);
    }
    if (n === 1) {
      for (const m of p['marques'] as number[]) pave(ctx, x + l * borner(m / c.duree) - 3, y - 3, 6, ep + 6, 3, p['couleur']);
      disque(ctx, x + l * c.p, y + ep / 2, ep * 0.95, p['couleur']);
    }
  },
};

const rebours: Element = {
  description: 'Compte à rebours : un chiffre par seconde, puis un mot',
  parametres: { de: 3, fin: 'Go !', ...PLACE, ...COMMUNS, fond: 'rgba(16,26,46,0.85)' },
  ancre: [0, 0],
  taille: () => [520, 520],
  dessiner(ctx, p, c) {
    const depart = Math.max(1, Math.round(p['de'])), pol = police(p);
    // Une seconde par chiffre, ramenée à la durée du calque s'il est plus court.
    const pas = Math.min(1, c.duree / (depart + (p['fin'] ? 1 : 0)));
    const rang = Math.min(depart, Math.floor(c.t / pas));
    if (rang === depart && !p['fin']) return;
    const age = c.t / pas - rang, s = rang === depart ? p['fin'] : String(depart - rang);
    const k = ressort(age / 0.35);
    disque(ctx, 0, 0, 210 * ressort(c.entre(0, 0.35)), p['fond']);
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.arc(0, 0, 232, 0, 2 * Math.PI);
    ctx.stroke();
    if (rang < depart && age < 1) {
      ctx.strokeStyle = p['accent'];
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, 232, -Math.PI / 2 + age * 2 * Math.PI, 1.5 * Math.PI);
      ctx.stroke();
    }
    if (rang === depart) {
      // L'onde du départ.
      ctx.save();
      ctx.globalAlpha *= 1 - borner(age / 0.6);
      ctx.strokeStyle = p['accent'];
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(0, 0, 232 + age * 220, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.restore();
    }
    ctx.scale(0.5 + 0.5 * k, 0.5 + 0.5 * k);
    const px = ajuster(s, rang === depart ? 150 : 250, 800, pol, 360);
    mot(ctx, s, 0, px * 0.36, px, 800, pol, rang === depart ? p['accent'] : p['couleur'], 'centre');
  },
};

/** Chaque chiffre prend la place du plus large : le nombre reste centré et ne tremble pas en grimpant. */
function chiffresFixes(ctx: SKRSContext2D, s: string, y: number, px: number, pol: string, couleur: string): void {
  // Un peu moins que le plus large : les approches des chiffres laissent cette marge sans qu'ils se touchent.
  const chasse = 0.9 * Math.max(...Array.from('0123456789', (d) => large(d, px, 800, pol)));
  const places = [...s].map((d) => ({ d, l: /\d/.test(d) ? chasse : large(d, px, 800, pol) }));
  let x = -places.reduce((a, q) => a + q.l, 0) / 2;
  for (const q of places) {
    if (q.d.trim()) mot(ctx, q.d, x + q.l / 2, y, px, 800, pol, couleur, 'centre');
    x += q.l;
  }
}

const compteur: Element = {
  description: 'Grand nombre qui grimpe, avec son libellé',
  parametres: { de: 0, a: 1000, avant: '', apres: '', libelle: '', decimales: 0, temps: 0, carte: true, ...PLACE, ...COMMUNS },
  verifier(p) {
    if (!(Number.isInteger(p['decimales']) && p['decimales'] >= 0 && p['decimales'] <= 20)) throw new ErreurRude('habillage « compteur » : « decimales » : entier de 0 à 20');
  },
  ancre: [0, 0],
  taille(p, c) {
    const pol = police(p), texteDe = (v: number) => `${p['avant']}${nombre(v, p['decimales'])}${p['apres']}`;
    const max = Math.min(900, c.x1 - c.x0 - 100);
    // Mesuré avec des zéros : la place que prennent les chiffres à chasse fixe.
    const gabarit = (v: number) => texteDe(v).replace(/\d/g, '0');
    const px = Math.min(ajuster(gabarit(p['a']), 190, 800, pol, max), ajuster(gabarit(p['de']), 190, 800, pol, max));
    const sous = lignes(p['libelle'], 42, 500, pol, max);
    return [Math.max(520, large(gabarit(p['a']), px, 800, pol) + 100, plusLarge(sous, 42, 500, pol) + 100), px * 1.25 + sous.length * 54 + 70];
  },
  dessiner(ctx, p, c, [l, h]) {
    const pol = police(p), sous = lignes(p['libelle'], 42, 500, pol, Math.min(900, c.x1 - c.x0 - 100));
    const px = (h - 70 - sous.length * 54) / 1.25;
    const duree = p['temps'] || Math.min(2.2, c.duree * 0.65);
    const av = courber('sortie', (c.t - 0.15) / duree);
    const e = c.entre(0, 0.45);
    ctx.scale(0.85 + 0.15 * ressort(e), 0.85 + 0.15 * ressort(e));
    ctx.globalAlpha *= e;
    if (p['carte']) plaque(ctx, l, h, 40, p['fond']);
    else { ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 24; }
    const s = `${p['avant']}${nombre(melanger(p['de'], p['a'], av), p['decimales'])}${p['apres']}`;
    chiffresFixes(ctx, s, -h / 2 + 30 + px * 0.95, px, pol, p['couleur']);
    pave(ctx, -60, -h / 2 + 30 + px * 1.18, 120 * c.entre(0.25, 0.6), 10, 5, p['accent']);
    sous.forEach((x, i) => mot(ctx, x, 0, -h / 2 + px * 1.25 + 74 + i * 54, 42, 500, pol, '#c3cfe8', 'centre'));
  },
};

const nombre = (v: number, decimales: number) =>
  new Intl.NumberFormat('fr-FR', { minimumFractionDigits: decimales, maximumFractionDigits: decimales }).format(v).replaceAll('\u202f', '\u00a0');

function cloche(ctx: SKRSContext2D, x: number, y: number, k: number, angle: number, couleur: string): void {
  ctx.save();
  ctx.translate(x, y - 26 * k);
  ctx.rotate(angle);
  ctx.translate(0, 26 * k);
  ctx.scale(k, k);
  ctx.fillStyle = couleur;
  ctx.beginPath();
  ctx.moveTo(-24, 14);
  ctx.bezierCurveTo(-17, 6, -18, -2, -18, -8);
  ctx.bezierCurveTo(-18, -20, -9, -26, 0, -26);
  ctx.bezierCurveTo(9, -26, 18, -20, 18, -8);
  ctx.bezierCurveTo(18, -2, 17, 6, 24, 14);
  ctx.closePath();
  ctx.fill();
  disque(ctx, 0, -27, 4.5, couleur);
  disque(ctx, 0, 19, 7, couleur);
  ctx.restore();
}

/** Flèche de souris, pointe à l'origine. */
function curseur(ctx: SKRSContext2D, x: number, y: number, k: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.beginPath();
  [[0, 0], [0, 62], [15, 48], [26, 72], [39, 66], [28, 43], [46, 42]].forEach(([a, b], i) => (i ? ctx.lineTo(a!, b!) : ctx.moveTo(a!, b!)));
  ctx.closePath();
  ctx.shadowColor = 'rgba(0,0,0,0.4)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = '#101014';
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

/** Le bouton tient dans la largeur sûre : la police descend, puis le texte passe sur deux lignes. */
function mesureBouton(p: Parametres, c: Cadre) {
  const pol = police(p), max = c.x1 - c.x0 - 240;
  let px = 50, textes: string[][];
  for (;; px -= 2) {
    textes = [p['texte'], p['apres']].map((s) => equilibrer(s, px, 700, pol, max));
    if (px <= 32 || textes.every((t) => t.length <= 2 && plusLarge(t, px, 700, pol) <= max)) break;
  }
  const n = Math.max(...textes.map((t) => t.length));
  return { pol, px, avant: textes[0]!, apres: textes[1]!, bouton: Math.max(...textes.map((t) => plusLarge(t, px, 700, pol))) + 100, haut: n > 1 ? n * px * 1.2 + 48 : 116 };
}

const abonnement: Element = {
  bandeau: true,
  description: 'Bouton « S’abonner » cliqué par un curseur, puis la cloche sonne',
  parametres: { texte: 'S’abonner', apres: 'Abonné', clic: 0, ...PLACE, ...COMMUNS, accent: '#e62b34' },
  ancre: [0, 1],
  taille(p, c) {
    const m = mesureBouton(p, c);
    return [m.bouton + 140, Math.max(200, m.haut + 84)];
  },
  dessiner(ctx, p, c, [l]) {
    const { pol, px, avant, apres, haut } = mesureBouton(p, c), clic = p['clic'] || Math.max(0.9, c.duree * 0.4);
    const fait = c.t >= clic, age = c.t - clic;
    const bouton = l - 140, cx = -l / 2 + bouton / 2;
    const e = c.entre(0, 0.5);
    ctx.translate(0, (1 - ressort(e)) * 90 - 20);
    ctx.globalAlpha *= borner(e * 2);
    ctx.save();
    ctx.translate(cx, 0);
    const k = 1 - 0.09 * Math.max(0, 1 - Math.abs(age) / 0.14);
    ctx.scale(k, k);
    plaque(ctx, bouton, haut, 58, fait ? '#e9ebf0' : p['accent']);
    const dits = fait ? apres : avant;
    dits.forEach((s, i) => mot(ctx, s, 0, px * 0.36 + (i - (dits.length - 1) / 2) * px * 1.2, px, 700, pol, fait ? '#3a4255' : p['couleur'], 'centre'));
    ctx.restore();
    // La cloche, qui sonne après le clic.
    const bx = l / 2 - 58;
    ctx.save();
    ctx.translate(bx, 0);
    plaque(ctx, 116, 116, 58, p['fond']);
    ctx.restore();
    const sonne = fait ? 0.45 * Math.sin(age * 22) * Math.exp(-age * 2.2) : 0;
    cloche(ctx, bx, 2, 1.5, sonne, fait ? '#ffc83d' : p['couleur']);
    if (fait && age < 1.1) {
      for (const sens of [-1, 1]) {
        ctx.save();
        ctx.globalAlpha *= 1 - age / 1.1;
        ctx.strokeStyle = '#ffc83d';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        for (const r of [70, 88]) {
          ctx.beginPath();
          ctx.arc(bx, 0, r, sens > 0 ? -0.6 : Math.PI - 0.6, sens > 0 ? 0.1 : Math.PI + 0.1);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    if (fait && age < 0.45) {
      ctx.save();
      ctx.globalAlpha *= 1 - age / 0.45;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(cx + bouton * 0.39, haut / 2 - 22, 14 + age * 150, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.restore();
    }
    const va = courber('douce', (c.t - 0.3) / Math.max(0.2, clic - 0.35)), repart = courber('douce', (age - 0.35) / 0.6);
    ctx.save();
    ctx.globalAlpha *= borner((c.t - 0.3) / 0.2) * (1 - repart);
    curseur(ctx, melanger(melanger(cx + bouton * 0.6, cx + bouton * 0.39, va), cx + bouton * 0.55, repart), melanger(melanger(haut / 2, haut / 2 - 22, va), haut / 2, repart), 1.1 * k);
    ctx.restore();
  },
};

/** Pictogrammes génériques : aucun logo de marque. */
const PICTOS: Record<string, (ctx: SKRSContext2D) => void> = {
  video: (x) => { x.beginPath(); x.moveTo(-12, -20); x.lineTo(22, 0); x.lineTo(-12, 20); x.closePath(); x.fill(); },
  photo: (x) => { x.strokeRect(-24, -24, 48, 48); x.beginPath(); x.arc(0, 0, 11, 0, 7); x.stroke(); disque(x, 13, -13, 4, '#ffffff'); },
  message: (x) => { x.beginPath(); x.roundRect(-27, -21, 54, 38, 14); x.stroke(); x.beginPath(); x.moveTo(-14, 17); x.lineTo(-18, 30); x.lineTo(0, 17); x.fill(); },
  son: (x) => { [-22, -11, 0, 11, 22].forEach((a, i) => pave(x, a - 3.5, -[10, 22, 30, 17, 8][i]!, 7, 2 * [10, 22, 30, 17, 8][i]!, 3.5, '#ffffff')); },
  web: (x) => { x.beginPath(); x.arc(0, 0, 26, 0, 7); x.stroke(); x.beginPath(); x.ellipse(0, 0, 11, 26, 0, 0, 7); x.stroke(); x.beginPath(); x.moveTo(-26, 0); x.lineTo(26, 0); x.stroke(); },
};

const reseaux: Element = {
  bandeau: true,
  description: 'Pseudo sur un réseau, avec un pictogramme (reseau : video, photo, message, son, web)',
  parametres: { pseudo: '@pseudo', texte: 'Suis-moi', reseau: 'video', ...PLACE, ...COMMUNS },
  choix: { reseau: Object.keys(PICTOS) },
  ancre: [-1, 1],
  taille(p, c) {
    const pol = police(p), max = c.x1 - c.x0 - 200;
    return [190 + Math.max(large(p['pseudo'], ajuster(p['pseudo'], 50, 700, pol, max), 700, pol), large(p['texte'], ajuster(p['texte'], 32, 500, pol, max), 500, pol)), 136];
  },
  dessiner(ctx, p, c, [l]) {
    const pol = police(p), e = c.entre(0, 0.6), x = -l / 2;
    const ouvert = melanger(136, l, courber('douce', (c.age - 0.2) / 0.45) * (1 - c.sort));
    ctx.globalAlpha *= borner(e * 2);
    pave(ctx, x, -68, ouvert, 136, 68, p['fond']);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, -68, ouvert, 136, 68);
    ctx.clip();
    const px = ajuster(p['pseudo'], 50, 700, pol, c.x1 - c.x0 - 200);
    mot(ctx, p['texte'], x + 148, -12, ajuster(p['texte'], 32, 500, pol, c.x1 - c.x0 - 200), 500, pol, p['accent']);
    mot(ctx, p['pseudo'], x + 148, p['texte'] ? 42 : 17, px, 700, pol, p['couleur']);
    ctx.restore();
    ctx.translate(x + 68, 0);
    ctx.scale(ressort(e), ressort(e));
    disque(ctx, 0, 0, 58, p['accent']);
    ctx.fillStyle = ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5.5;
    ctx.lineJoin = ctx.lineCap = 'round';
    PICTOS[p['reseau']]!(ctx);
  },
};

const spectre: Element = {
  description: 'Visualiseur audio : demande "son" sur le calque et `rude rythme` (style : barres, cercle, onde)',
  parametres: { style: 'barres', nombre: 36, largeur: 0.84, hauteur: 0.16, ...PLACE, ...COMMUNS },
  choix: { style: ['barres', 'cercle', 'onde'] },
  son: true,
  zone(p, c) {
    const l = p['largeur'] * c.L, h = p['hauteur'] * c.H, k = p['echelle'];
    const cx = (p['x'] ?? 0.5) * c.L, cy = p['y'] !== null ? p['y'] * c.H : p['style'] === 'cercle' ? c.H * 0.45 : c.y1 - h / 2;
    // En cercle : l'anneau, plus des barres à fond.
    const r = k * (1.75 * Math.min(l, h * 2.2) * 0.3 + 18);
    return p['style'] === 'cercle' ? [cx - r, cy - r, 2 * r, 2 * r] : [cx - (k * l) / 2, cy - (k * h) / 2, k * l, k * h];
  },
  dessiner(ctx, p, c) {
    const s = c.son!, n = Math.max(8, Math.min(160, Math.round(p['nombre'])));
    const coup = Math.exp(-s.depuisTemps * 7), l = p['largeur'] * c.L, h = p['hauteur'] * c.H;
    const cx = (p['x'] ?? 0.5) * c.L, cy = p['y'] !== null ? p['y'] * c.H : p['style'] === 'cercle' ? c.H * 0.45 : c.y1 - h / 2;
    // Une bande par tiers : les graves au centre, les aigus aux bords, et une ondulation propre à chaque barre.
    const niveau = (i: number) => {
      const d = Math.abs((2 * i) / (n - 1) - 1);
      const base = d < 0.5 ? melanger(s.graves, s.mediums, d * 2) : melanger(s.mediums, s.aigus, d * 2 - 1);
      const vague = 0.62 + 0.38 * Math.sin(c.t * (7 + 5 * alea(i)) + 6.28 * alea(i + 50));
      return borner(base * vague * (1 + 0.35 * coup) * (0.75 + 0.25 * (1 - d)));
    };
    ctx.globalAlpha *= c.entre(0, 0.4);
    grossir(ctx, p['echelle'], cx, cy);
    if (p['style'] === 'cercle') {
      const r = Math.min(l, h * 2.2) * 0.3 * (1 + 0.06 * coup);
      ctx.translate(cx, cy);
      ctx.strokeStyle = p['accent'];
      ctx.lineCap = 'round';
      ctx.lineWidth = Math.max(4, (2 * Math.PI * r) / n * 0.55);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 2 * Math.PI - Math.PI / 2, v = 6 + niveau(i < n / 2 ? i * 2 : (n - 1 - i) * 2) * r * 0.75;
        ctx.strokeStyle = i % 2 ? p['accent'] : p['couleur'];
        ligne(ctx, [[Math.cos(a) * (r + 12), Math.sin(a) * (r + 12)], [Math.cos(a) * (r + 12 + v), Math.sin(a) * (r + 12 + v)]]);
      }
      disque(ctx, 0, 0, r * 0.93, p['fond']);
      disque(ctx, 0, 0, r * 0.2 * (1 + s.volume + 0.3 * coup), p['accent']);
    } else if (p['style'] === 'onde') {
      ctx.translate(cx - l / 2, cy);
      [[p['accent'], 0.35, 1], [p['accent'], 0.65, 0.72], [p['couleur'], 1, 0.42]].forEach(([couleur, alpha, ampleur], k) => {
        ctx.save();
        ctx.globalAlpha *= alpha as number;
        ctx.strokeStyle = couleur as string;
        ctx.lineWidth = 7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        const fort = [s.graves, s.mediums, s.aigus][k]!;
        for (let i = 0; i <= 160; i++) {
          const u = i / 160, y = Math.sin(u * (9 + k * 5) - c.t * (4 + k * 2)) * Math.sin(Math.PI * u) ** 2 * (h / 2) * (ampleur as number) * (0.12 + 0.88 * fort + 0.2 * coup);
          if (i) ctx.lineTo(u * l, y);
          else ctx.moveTo(0, y);
        }
        ctx.stroke();
        ctx.restore();
      });
    } else {
      ctx.translate(cx - l / 2, cy);
      const pas = l / n, g = degrade(ctx, [p['couleur'], p['accent']], 0, -h / 2, 0, h / 2);
      for (let i = 0; i < n; i++) {
        const v = Math.max(pas * 0.6, niveau(i) * h);
        pave(ctx, i * pas + pas * 0.2, -v / 2, pas * 0.6, v, pas * 0.3, g);
      }
    }
  },
};

function mesureCitation(p: Parametres, c: Cadre) {
  const pol = police(p), max = Math.min(1100, c.x1 - c.x0) - 134;
  for (let px = p['taille'] as number; ; px -= 2) {
    const texte = equilibrer(p['texte'], px, 600, pol, max - 4);
    const signature = Math.max(large(p['auteur'], px * 0.66, 700, pol), large(p['role'], px * 0.52, 500, pol));
    const l = Math.min(max, Math.max(plusLarge(texte, px, 600, pol) + 4, signature ? signature + px * 1.65 : 0, 320)) + 134;
    // Du haut du guillemet à la dernière ligne, la même marge de 56 unités.
    const h = px * 1.7 + texte.length * px * 1.34 + (p['auteur'] ? px * 1.4 + (p['role'] ? px * 0.75 : 0) : 0) + 112;
    if (px <= 28 || h <= c.y1 - c.y0 - 80) return { px, l, h };
  }
}

const citation: Element = {
  description: 'Citation sur une carte, avec son auteur',
  parametres: { texte: 'La phrase à retenir.', auteur: '', role: '', taille: 54, ...PLACE, ...COMMUNS },
  ancre: [0, 0],
  taille(p, c) {
    const { l, h } = mesureCitation(p, c);
    return [l, h];
  },
  async dessiner(ctx, p, c, [l, h]) {
    // Composée par l'infographie : le bloc « citation » sur sa carte.
    const avance = c.age - c.t, cle = JSON.stringify([p, c.duree, l]);
    let d = CITATIONS.get(cle);
    if (!d) {
      const { px } = mesureCitation(p, c);
      const bloc = { type: 'citation', texte: p['texte'], auteur: p['auteur'], role: p['role'], taille: px, l: l - 130, y: px * 0.1 };
      const theme = { police: police(p), accent: [p['accent'], p['accent']] as [string, string], carte: p['fond'], texte: p['couleur'] };
      CITATIONS.set(cle, (d = infographie(import.meta.url, { fond: false, theme, elements: [{ type: 'carte', l, h, fin: c.duree + avance, enfants: [bloc] }] })));
    }
    ctx.translate(-c.L / 2, -c.H / 2);
    await d(ctx, { t: c.age, p: c.p, duree: c.duree + avance, largeur: c.L, hauteur: c.H, parametres: {} });
  },
  sansFondu: true,
};
const CITATIONS = new Map<string, (ctx: SKRSContext2D, infos: InfosDessin) => Promise<void>>();

const generique: Element = {
  description: 'Générique défilant : intertitres (texte) et lignes [rôle, nom]',
  parametres: { titre: 'Générique', lignes: [], ...COMMUNS, fond: 'rgba(6,9,18,0.94)' },
  dessiner(ctx, p, c) {
    liste(p['lignes'], 'lignes', (v) => texte(v) || (Array.isArray(v) && v.length === 2 && v.every(texte)), 'de textes et de paires [rôle, nom]');
    const k = p['echelle'], pol = police(p), cx = c.L / 2, colonne = Math.min(c.L * 0.42 / Math.max(1, k), 560);
    ctx.fillStyle = p['fond'];
    ctx.fillRect(0, 0, c.L, c.H);
    const rangees: { h: number; dessiner(y: number): void }[] = [];
    const centre = (s: string, px: number, graisse: number, couleur: string, avant: number) => {
      lignes(s, px, graisse, pol, c.L * 0.84 / Math.max(1, k)).forEach((x, i) => rangees.push({ h: px * 1.3 + (i ? 0 : avant), dessiner: (y) => mot(ctx, x, cx, y + (i ? 0 : avant) + px, px, graisse, pol, couleur, 'centre') }));
    };
    centre(p['titre'], 76, 800, p['couleur'], 0);
    if (p['titre']) rangees.push({ h: 40, dessiner: () => {} });
    for (const v of p['lignes'] as (string | [string, string])[]) {
      if (typeof v === 'string') centre(v.toUpperCase(), 32, 700, p['accent'], 72);
      else {
        const gauche = lignes(v[0], 34, 500, pol, colonne - 30), droite = lignes(v[1], 38, 700, pol, colonne - 30);
        rangees.push({
          h: Math.max(gauche.length, droite.length) * 50 + 12,
          dessiner: (y) => {
            gauche.forEach((s, i) => mot(ctx, s, cx - 24, y + 40 + i * 50, 34, 500, pol, '#9fadca', 'droite'));
            droite.forEach((s, i) => mot(ctx, s, cx + 24, y + 40 + i * 50, 38, 700, pol, p['couleur']));
          },
        });
      }
    }
    const total = rangees.reduce((a, r) => a + r.h, 0);
    // Du bas du cadre jusqu'au-dessus : tout le texte passe pendant la durée du calque.
    grossir(ctx, k, cx, c.H / 2);
    const haut = c.H / 2 - c.H / (2 * k), bas = c.H - haut;
    let y = melanger(bas, haut - total, c.p);
    for (const r of rangees) {
      if (y < bas && y + r.h > haut) r.dessiner(y);
      y += r.h;
    }
  },
};

const fin: Element = {
  description: 'Écran de fin : titre et emplacements pour les vignettes de la plateforme',
  parametres: { titre: 'Merci d’avoir regardé !', videos: ['Vidéo suivante', 'À voir aussi'], abonner: 'S’abonner', ...COMMUNS, fond: '#173272', fond2: '#4a1d63' },
  dessiner(ctx, p, c) {
    liste(p['videos'], 'videos', texte, 'de libellés');
    const pol = police(p), videos = (p['videos'] as string[]).slice(0, 2), cx = c.L / 2;
    fondCarton(ctx, p, c);
    let px = 76;
    while (px > 32 && lignes(p['titre'], px, 800, pol, c.L * 0.84).length > 3) px -= 4;
    const t = lignes(p['titre'], px, 800, pol, c.L * 0.84);
    const l = c.vertical ? Math.min(680, c.L * 0.66) : 640, h = (l * 9) / 16;
    const rangs = c.vertical ? videos.length : Math.min(1, videos.length);
    const total = t.length * px * 1.2 + 60 + rangs * (h + 40) + (p['abonner'] ? 250 : 0);
    const milieu = (c.y0 + c.y1) / 2 + 20;
    // Un titre trop haut fait réduire l'ensemble ; `echelle` s'applique ensuite.
    grossir(ctx, p['echelle'] * Math.min(1, (c.y1 - c.y0 - 40) / total), cx, milieu);
    let y = milieu - total / 2;
    y += bloc(ctx, c, t, cx, y, px, 800, pol, p['couleur'], 0.05) + 60;
    videos.forEach((s, i) => {
      const e = c.entre(0.25 + i * 0.15, 0.5);
      if (e <= 0) return;
      ctx.save();
      ctx.translate(c.vertical ? cx : cx + (i - (videos.length - 1) / 2) * (l + 70), y + h / 2 + (c.vertical ? i * (h + 40) : 0));
      ctx.scale(ressort(e), ressort(e));
      ctx.globalAlpha *= borner(e * 2);
      plaque(ctx, l, h, 30, 'rgba(255,255,255,0.07)');
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-l / 2, -h / 2, l, h, 30);
      ctx.stroke();
      disque(ctx, 0, -28, 48 * (1 + 0.05 * Math.sin(c.t * 4 + i)), p['accent']);
      ctx.translate(0, -28);
      ctx.fillStyle = '#ffffff';
      PICTOS['video']!(ctx);
      mot(ctx, s, 0, 110, ajuster(s, 36, 700, pol, l - 40), 700, pol, p['couleur'], 'centre');
      ctx.restore();
    });
    y += rangs * (h + 40);
    if (p['abonner']) {
      const e = c.entre(0.55, 0.5);
      ctx.save();
      ctx.translate(cx, y + 90);
      ctx.scale(ressort(e), ressort(e));
      ctx.globalAlpha *= borner(e * 2);
      const r = 76 * (1 + 0.04 * Math.sin(c.t * 5));
      disque(ctx, 0, 0, r + 14, 'rgba(255,255,255,0.12)');
      disque(ctx, 0, 0, r, p['accent']);
      cloche(ctx, 0, 4, 1.9, 0.25 * Math.sin(c.t * 9) * Math.max(0, Math.sin(c.t * 2)), '#ffffff');
      mot(ctx, p['abonner'], 0, 144, ajuster(p['abonner'], 40, 700, pol, c.x1 - c.x0), 700, pol, p['couleur'], 'centre');
      ctx.restore();
    }
  },
};

const localisation: Element = {
  bandeau: true,
  description: 'Lieu : un repère tombe, le nom se déroule',
  parametres: { lieu: 'Ville', detail: '', ...PLACE, ...COMMUNS },
  ancre: [-1, -1],
  taille(p, c) {
    const pol = police(p), max = c.x1 - c.x0 - 200;
    return [190 + Math.max(large(p['lieu'], ajuster(p['lieu'], 52, 700, pol, max), 700, pol), large(p['detail'], ajuster(p['detail'], 34, 500, pol, max), 500, pol)), 136];
  },
  dessiner(ctx, p, c, [l]) {
    const pol = police(p), x = -l / 2, max = c.x1 - c.x0 - 200;
    const tombe = courber('rebond', c.age / 0.7), ouvert = courber('douce', (c.age - 0.45) / 0.45) * (1 - c.sort);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 40, -100, (l - 40) * ouvert, 200);
    ctx.clip();
    pave(ctx, x + 30, -62, l - 30, 124, 24, p['fond']);
    mot(ctx, p['lieu'], x + 148, p['detail'] ? -2 : 19, ajuster(p['lieu'], 52, 700, pol, max), 700, pol, p['couleur']);
    mot(ctx, p['detail'], x + 148, 42, ajuster(p['detail'], 34, 500, pol, max), 500, pol, p['accent']);
    ctx.restore();
    // L'ombre au sol et le repère.
    ctx.save();
    ctx.globalAlpha *= 0.35 * tombe;
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.ellipse(x + 62, 66, 34 * tombe, 9 * tombe, 0, 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
    ctx.translate(x + 62, 62 - (1 - tombe) * 260);
    ctx.globalAlpha *= borner(c.age / 0.2);
    ctx.fillStyle = p['accent'];
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-18, -38, -52, -60, -52, -94);
    ctx.arc(0, -94, 52, Math.PI, 0);
    ctx.bezierCurveTo(52, -60, 18, -38, 0, 0);
    ctx.fill();
    disque(ctx, 0, -94, 21, '#ffffff');
  },
};

const GENRES: Record<string, [string, string]> = { attention: ['#ffb020', '!'], info: ['#3d8bff', 'i'], ok: ['#23b169', ''], erreur: ['#ef4444', ''] };

const alerte: Element = {
  bandeau: true,
  description: 'Bandeau d’alerte en haut (genre : attention, info, ok, erreur)',
  parametres: { titre: 'Attention', texte: '', genre: 'attention', ...PLACE, ...COMMUNS, accent: '' },
  choix: { genre: Object.keys(GENRES) },
  ancre: [0, -1],
  taille(p, c) {
    const pol = police(p), max = Math.min(760, c.x1 - c.x0 - 210);
    const t = lignes(p['titre'], 46, 700, pol, max), s = lignes(p['texte'], 34, 500, pol, max);
    return [180 + Math.max(plusLarge(t, 46, 700, pol), plusLarge(s, 34, 500, pol)) + 40, Math.max(156, 52 + t.length * 58 + s.length * 46)];
  },
  dessiner(ctx, p, c, [l, h]) {
    const pol = police(p), max = Math.min(760, c.x1 - c.x0 - 210), x = -l / 2;
    const t = lignes(p['titre'], 46, 700, pol, max), s = lignes(p['texte'], 34, 500, pol, max);
    const [teinte0, signe] = GENRES[p['genre']]!;
    const teinte = p['accent'] || teinte0;
    const e = c.entre(0, 0.55);
    ctx.translate(0, -(1 - ressort(e)) * 140 - c.sort * 100);
    ctx.globalAlpha *= borner(e * 2);
    plaque(ctx, l, h, 30, p['fond']);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, -h / 2, l, h, 30);
    ctx.clip();
    pave(ctx, x, -h / 2, 14, h, 0, teinte);
    ctx.restore();
    const r = 46 * ressort(c.entre(0.15, 0.45));
    disque(ctx, x + 94, 0, r, teinte);
    if (signe) mot(ctx, signe, x + 94, 21, 62, 800, pol, '#ffffff', 'centre');
    else {
      const d: [number, number][][] = p['genre'] === 'ok' ? [[[-18, 2], [-5, 15], [20, -13]]] : [[[-14, -14], [14, 14]], [[14, -14], [-14, 14]]];
      for (const points of d) trait(ctx, points.map(([a, b]) => [x + 94 + a, b]), '#ffffff', 10, c.entre(0.3, 0.35));
    }
    let y = -(t.length * 58 + s.length * 46) / 2;
    for (const v of t) { mot(ctx, v, x + 170, y + 44, 46, 700, pol, p['couleur']); y += 58; }
    for (const v of s) { mot(ctx, v, x + 170, y + 34, 34, 500, pol, '#b9c5de'); y += 46; }
  },
};

const DEPUIS: Record<string, [number, number]> = { 'haut-gauche': [-0.75, -0.66], 'haut-droite': [0.75, -0.66], 'bas-gauche': [-0.75, 0.66], 'bas-droite': [0.75, 0.66], haut: [0.15, -1], bas: [-0.15, 1], gauche: [-1, -0.15], droite: [1, 0.15] };

const fleche: Element = {
  description: 'Flèche dessinée qui désigne le point (x, y), avec un mot',
  parametres: { x: 0.5, y: 0.5, depuis: 'haut-gauche', texte: '', longueur: 300, cercle: 60, ...COMMUNS, couleur: '#ffffff' },
  choix: { depuis: Object.keys(DEPUIS) },
  dessiner(ctx, p, c) {
    const pol = police(p), [dx, dy] = DEPUIS[p['depuis']]!, k = p['echelle'];
    const x = p['x'] * c.L, y = p['y'] * c.H, rayon = p['cercle'] * k, long = p['longueur'] * k;
    const n = Math.hypot(dx, dy), ux = dx / n, uy = dy / n;
    const bout: [number, number] = [x + ux * (rayon + 22), y + uy * (rayon + 22)];
    const queue: [number, number] = [bout[0] + ux * long, bout[1] + uy * long];
    // Une courbe : le milieu est poussé de côté.
    const milieu: [number, number] = [(bout[0] + queue[0]) / 2 - uy * long * 0.22, (bout[1] + queue[1]) / 2 + ux * long * 0.22];
    const points = Array.from({ length: 25 }, (_, i): [number, number] => {
      const u = i / 24;
      return [0, 1].map((a) => (1 - u) ** 2 * queue[a]! + 2 * u * (1 - u) * milieu[a]! + u * u * bout[a]!) as [number, number];
    });
    const trace = c.entre(0.05, 0.6);
    const pointe = c.entre(0.55, 0.2);
    const respire = 7 * Math.sin(c.t * 5) * c.entre(0.8, 0.3);
    ctx.translate(ux * respire, uy * respire);
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 14;
    trait(ctx, points, p['accent'], 16 * k, trace);
    if (pointe > 0) {
      const a = Math.atan2(bout[1] - milieu[1], bout[0] - milieu[0]);
      for (const s of [-1, 1]) trait(ctx, [bout, [bout[0] - 58 * k * Math.cos(a + s * 0.55), bout[1] - 58 * k * Math.sin(a + s * 0.55)]], p['accent'], 16 * k, pointe);
    }
    ctx.translate(-ux * respire, -uy * respire);
    if (rayon > 0) {
      const tour = c.entre(0.6, 0.5);
      ctx.strokeStyle = p['accent'];
      ctx.lineWidth = 10 * k;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (tour > 0) ctx.arc(x, y, rayon, -Math.PI / 2, -Math.PI / 2 + tour * 2 * Math.PI);
      ctx.stroke();
    }
    ctx.shadowColor = 'transparent';
    if (p['texte']) {
      const px = 56 * k, max = Math.min(640, c.x1 - c.x0);
      const t = lignes(p['texte'], px, 800, pol, max);
      const demi = plusLarge(t, px, 800, pol) / 2 + 12;
      const tx = borner(queue[0], c.x0 + demi, c.x1 - demi);
      const ty = borner(queue[1] + (uy < 0 ? -30 - (t.length - 0.5) * px * 0.6 : 40 + px * 0.5), c.y0 + px, c.y1 - t.length * px);
      ctx.globalAlpha *= c.entre(0.25, 0.35);
      t.forEach((s, i) => cerne(ctx, s, tx, ty + i * px * 1.2, px, 800, pol, p['couleur']));
    }
  },
};

const avantApres: Element = {
  description: 'Deux images et un volet qui glisse de l’une à l’autre (images : chemins du projet)',
  parametres: { avant: '', apres: '', libelleAvant: 'Avant', libelleApres: 'Après', largeur: 0.9, hauteur: 0.56, ...PLACE, ...COMMUNS },
  ancre: [0, 0],
  images: ['avant', 'apres'],
  taille: (p, c) => [p['largeur'] * c.L, p['hauteur'] * c.H],
  dessiner(ctx, p, c, [l, h]) {
    const pol = police(p), e = c.entre(0, 0.5);
    ctx.scale(0.94 + 0.06 * e, 0.94 + 0.06 * e);
    ctx.globalAlpha *= e;
    ombre(ctx, l, h, 32, '#000000', 0.5, 18);
    // Le volet montre d'abord « avant », découvre « après », puis revient au milieu.
    const u = (c.t - 0.3) / Math.max(0.5, c.duree - 0.8);
    const part = u < 0.55 ? melanger(0.92, 0.08, courber('douce', (u - 0.12) / 0.43)) : melanger(0.08, 0.5, courber('douce', (u - 0.68) / 0.24));
    const x = -l / 2 + l * part;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-l / 2, -h / 2, l, h, 32);
    ctx.clip();
    const poser = (image: Image) => {
      const f = Math.max(l / image.width, h / image.height);
      ctx.drawImage(image, (image.width - l / f) / 2, (image.height - h / f) / 2, l / f, h / f, -l / 2, -h / 2, l, h);
    };
    poser(c.images[1]!);
    ctx.save();
    ctx.beginPath();
    ctx.rect(-l / 2, -h / 2, x + l / 2, h);
    ctx.clip();
    poser(c.images[0]!);
    ctx.restore();
    const etiquette = (s: string, gauche: boolean) => {
      if (!s) return;
      const large0 = large(s, 38, 700, pol) + 52, ex = gauche ? -l / 2 + 24 : l / 2 - 24 - large0;
      // Une étiquette s'efface quand son image n'est presque plus visible.
      ctx.save();
      ctx.globalAlpha *= borner(((gauche ? x + l / 2 : l / 2 - x) - large0 * 0.6) / (large0 * 0.6));
      pave(ctx, ex, -h / 2 + 24, large0, 68, 34, gauche ? 'rgba(10,14,24,0.82)' : p['accent']);
      mot(ctx, s, ex + 26, -h / 2 + 71, 38, 700, pol, '#ffffff');
      ctx.restore();
    };
    etiquette(p['libelleAvant'], true);
    etiquette(p['libelleApres'], false);
    pave(ctx, x - 4, -h / 2, 8, h, 0, '#ffffff');
    ctx.restore();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 16;
    disque(ctx, x, 0, 40, '#ffffff');
    ctx.shadowColor = 'transparent';
    for (const s of [-1, 1]) trait(ctx, [[x + s * 9, -13], [x + s * 22, 0], [x + s * 9, 13]], '#182033', 6);
  },
};

const fond: Element = {
  description: 'Fond animé léger (style : degrade, bokeh, grille, vagues, papier)',
  parametres: { depart: 'anime', style: 'degrade', couleurs: ['#101f44', '#3a1656'], vitesse: 1, graine: 1, accent: '#ff7a1a' },
  choix: { style: ['degrade', 'bokeh', 'grille', 'vagues', 'papier'] },
  sansFondu: true,
  dessiner(ctx, p, c) {
    liste(p['couleurs'], 'couleurs', texte, 'de deux couleurs');
    const [a = '#101f44', b = a] = p['couleurs'] as string[];
    const t = c.t * p['vitesse'], g0 = p['graine'] * 100, { L, H } = c;
    if (p['style'] === 'papier') {
      ctx.fillStyle = '#f3efe6';
      ctx.fillRect(0, 0, L, H);
      // Lignes de cahier et grain fixes ; une tache de lumière dérive.
      for (let y = 90 + ((t * 6) % 64); y < H; y += 64) pave(ctx, 0, y, L, 2, 0, 'rgba(60,90,140,0.13)');
      pave(ctx, 110, 0, 3, H, 0, 'rgba(210,70,70,0.35)');
      for (let i = 0; i < 2600; i++) pave(ctx, alea(i + g0) * L, alea(i + 9000 + g0) * H, 2.2, 2.2, 0, 'rgba(80,60,30,0.14)');
      const lum = ctx.createRadialGradient(L * (0.5 + 0.3 * Math.sin(t * 0.25)), H * 0.35, 0, L / 2, H * 0.5, Math.hypot(L, H) * 0.65);
      lum.addColorStop(0, 'rgba(255,255,255,0.55)');
      lum.addColorStop(1, 'rgba(120,90,40,0.12)');
      ctx.fillStyle = lum;
      ctx.fillRect(0, 0, L, H);
      return;
    }
    const angle = 0.9 + 0.5 * Math.sin(t * 0.21);
    const r = Math.hypot(L, H) / 2;
    ctx.fillStyle = degrade(ctx, [a, b], L / 2 - Math.cos(angle) * r, H / 2 - Math.sin(angle) * r, L / 2 + Math.cos(angle) * r, H / 2 + Math.sin(angle) * r);
    ctx.fillRect(0, 0, L, H);
    const lueur = (x: number, y: number, rayon: number, couleur: string, alpha: number) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, rayon);
      g.addColorStop(0, couleur);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.fillStyle = g;
      ctx.fillRect(x - rayon, y - rayon, 2 * rayon, 2 * rayon);
      ctx.restore();
    };
    if (p['style'] === 'degrade') {
      for (let i = 0; i < 4; i++) {
        lueur(L * (0.5 + 0.42 * Math.sin(t * (0.17 + 0.05 * i) + 6.28 * alea(i + g0))), H * (0.5 + 0.42 * Math.cos(t * (0.13 + 0.04 * i) + 6.28 * alea(i + 7 + g0))),
          Math.max(L, H) * 0.45, i % 2 ? p['accent'] : '#4f8cff', 0.28);
      }
    } else if (p['style'] === 'bokeh') {
      for (let i = 0; i < 34; i++) {
        const rayon = 18 + 90 * alea(i + 3 + g0) ** 2;
        const y = H + rayon - ((alea(i + 5 + g0) * (H + 2 * rayon) + t * (14 + 40 * alea(i + 11 + g0))) % (H + 2 * rayon));
        const x = alea(i + 17 + g0) * L + 30 * Math.sin(t * 0.4 + i);
        ctx.save();
        ctx.globalAlpha *= 0.07 + 0.16 * alea(i + 23 + g0) * (0.6 + 0.4 * Math.sin(t * 0.8 + i * 2));
        disque(ctx, x, y, rayon, i % 3 ? '#ffffff' : p['accent']);
        ctx.restore();
      }
    } else if (p['style'] === 'grille') {
      // Une grille qui file vers l'horizon.
      const hz = H * 0.56;
      lueur(L / 2, hz, L * 0.7, p['accent'], 0.4);
      ctx.save();
      ctx.strokeStyle = p['accent'];
      ctx.globalAlpha *= 0.55;
      ctx.lineWidth = 2.5;
      for (let i = -12; i <= 12; i++) ligne(ctx, [[L / 2 + i * L * 0.035, hz], [L / 2 + i * L * 0.3, H]]);
      for (let i = 0; i < 12; i++) {
        const u = ((i + t * 0.9) % 12) / 12, y = hz + u ** 2.2 * (H - hz);
        ligne(ctx, [[0, y], [L, y]]);
      }
      ctx.restore();
      for (let i = 0; i < 60; i++) {
        ctx.save();
        ctx.globalAlpha *= 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 2 + i * 3));
        disque(ctx, alea(i + g0) * L, alea(i + 70 + g0) * hz * 0.9, 1.5 + 2 * alea(i + 140), '#ffffff');
        ctx.restore();
      }
    } else {
      for (let k = 0; k < 4; k++) {
        ctx.save();
        ctx.globalAlpha *= 0.13 + 0.05 * k;
        ctx.fillStyle = k % 2 ? p['accent'] : '#6ea8ff';
        ctx.beginPath();
        ctx.moveTo(0, H);
        for (let i = 0; i <= 60; i++) {
          const u = i / 60;
          ctx.lineTo(u * L, H * (0.58 + 0.1 * k) + Math.sin(u * (5 + k) + t * (0.6 + 0.2 * k) + k * 2) * H * 0.035 + Math.sin(u * 11 - t * 0.5 + k) * H * 0.012);
        }
        ctx.lineTo(L, H);
        ctx.fill();
        ctx.restore();
      }
    }
  },
};

const mesureLegende = (p: Parametres, c: Cadre) => {
  const pol = police(p), max = Math.min(900, c.x1 - c.x0);
  const t = equilibrer(p['legende'], 56, 700, pol, max);
  return { pol, t, l: Math.max(p['taille'], plusLarge(t, 56, 700, pol)), h: p['taille'] + (t.length ? 30 + t.length * 68 : 0) };
};

const icone: Element = {
  bandeau: true,
  description: 'Icône dessinée qui se trace (style : tuile, trait, plein), avec sa légende ; noms : rude icones',
  parametres: { nom: 'ampoule', style: 'tuile', legende: '', taille: 340, ...PLACE, ...COMMUNS },
  choix: { style: STYLES_ICONE },
  ancre: [0, 0],
  verifier: (p) => void iconeDe(p['nom']),
  taille(p, c) {
    const { l, h } = mesureLegende(p, c);
    return [l, h];
  },
  dessiner(ctx, p, c, [, h]) {
    const { pol, t } = mesureLegende(p, c);
    const taille = p['taille'] as number, style = p['style'] as StyleIcone, e = c.entre(0, 0.45);
    const trace = borner((c.age - 0.1) / 1.1);
    ctx.save();
    ctx.translate(0, -h / 2 + taille / 2);
    ctx.scale(0.6 + 0.4 * ressort(e), 0.6 + 0.4 * ressort(e));
    ctx.globalAlpha *= borner(e * 2);
    const options = { style, taille, trace, couleur: p['couleur'], accent: p['accent'] === COMMUNS.accent ? undefined : p['accent'] };
    if (style === 'tuile') dessinerIcone(ctx, p['nom'], options);
    else {
      // Dessinée à part, puis posée avec son ombre : trait par trait, elle salirait le plein.
      const m = ctx.getTransform(), densite = Math.hypot(m.a, m.b), cote = Math.ceil(taille * 1.1 * densite);
      const toile = createCanvas(cote, cote), x = toile.getContext('2d');
      x.translate(cote / 2, cote / 2);
      x.scale(densite, densite);
      dessinerIcone(x, p['nom'], options);
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 20 * densite;
      ctx.drawImage(toile, -cote / densite / 2, -cote / densite / 2, cote / densite, cote / densite);
    }
    ctx.restore();
    t.forEach((s, i) => {
      const q = c.entre(0.3 + i * 0.09);
      ctx.save();
      ctx.globalAlpha *= q;
      cerne(ctx, s, 0, -h / 2 + taille + 30 + 52 + i * 68 + (1 - q) * 30, 56, 700, pol, p['couleur']);
      ctx.restore();
    });
  },
};

const DEMO = 'Les mots deviennent l’image.';
const cinetique: Element = {
  description: 'Texte cinétique : les mots dits deviennent l’image (style : bloc, elegant, brut). Plein cadre ; « fond » : transparent pour le poser sur la vidéo',
  parametres: { voix: '', texte: DEMO, style: 'bloc', couleur: '', accent: '', fond: '', accents: [], police: '', echelle: 1, depart: 'anime' },
  choix: { style: [...STYLES_CINETIQUE] },
  verifier: (p) => liste(p['accents'], 'accents', texte, 'de mots ou d’expressions'),
  // Une voix désignée l'emporte, puis un texte écrit ; sinon la voix du projet.
  preparer: (p, projet, contexte) => ({ mots: p['voix'] || p['texte'] === DEMO || !p['texte'].trim() ? motsDuCalque(projet, p['voix'], contexte) : null, cache: new Map() }),
  zone(p, c) {
    const z = zoneCinetique(c.L, c.H, p['echelle']);
    return [z.cx - z.l / 2, z.cy - z.h / 2, z.l, z.h];
  },
  dessiner(ctx, p, c) {
    const { mots, cache } = c.donnees as { mots: ReturnType<typeof motsDuCalque>; cache: Map<string, [ReturnType<typeof composer>, ReturnType<typeof passages>]> };
    const cle = `${c.L}|${c.H}|${c.duree}`;
    let vu = cache.get(cle);
    if (!vu) {
      // Sans voix, le texte est dit à un rythme de lecture.
      const dits = mots ?? etaler(p['texte'].trim() || DEMO, 0.2, Math.min(c.duree * 0.85, 0.2 + String(p['texte']).split(/\s+/).length * 0.42));
      const pages = composer(dits, p as unknown as Options, c.L, c.H);
      cache.set(cle, (vu = [pages, passages(pages, p['style'])]));
    }
    dessinerCinetique(ctx, vu[0], vu[1], p['style'], c.t, c.L, c.H, p['depart'] === 'pose');
  },
};

export const ELEMENTS: Record<string, Element> = {
  icone, nom, titre, chapitre, progression, rebours, compteur, abonnement, reseaux, spectre, citation, generique, fin, localisation, alerte, fleche,
  'avant-apres': avantApres, fond, cinetique,
};

/** Rectangle occupé, en fractions du cadre. */
export interface Boite { g: number; d: number; haut: number; bas: number }

function cadreDe(largeur: number, hauteur: number): { u: number; L: number; H: number; vertical: boolean; x0: number; y0: number; x1: number; y1: number } {
  const u = Math.min(largeur, hauteur) / 1080;
  const L = largeur / u, H = hauteur / u, vertical = H > L;
  return { u, L, H, vertical, x0: L * 0.05, x1: L * 0.95, y0: H * (vertical ? 0.12 : 0.06), y1: H * (vertical ? 0.8 : 0.94) };
}

/** Place d'un élément ancré : son centre, son grossissement, sa taille avant grossissement. */
function placer(e: Element, p: Parametres, c: Cadre) {
  const grossi = e.bandeau && c.vertical ? 1.2 : 1;
  // La largeur disponible est comptée avant grossissement.
  const interne = { ...c, x1: c.x0 + (c.x1 - c.x0) / (grossi * Math.max(1, p['echelle'])) };
  const [l, h] = e.taille!(p, interne);
  const k = p['echelle'] * grossi;
  const [ax, ay] = e.ancre!;
  const x = p['x'] !== null ? p['x'] * c.L : ax ? (ax < 0 ? c.x0 + (l * k) / 2 : c.x1 - (l * k) / 2) : c.L / 2;
  // 40 unités en retrait du haut et du bas : la place de la barre de progression.
  const y = p['y'] !== null ? p['y'] * c.H : ay ? (ay < 0 ? c.y0 + 40 + (h * k) / 2 : c.y1 - 40 - (h * k) / 2) : (c.y0 + c.y1) / 2;
  return { x, y, k, l, h, interne };
}

/**
 * Le rectangle qu'un habillage occupe une fois en place, sans le dessiner.
 * `null` : il couvre tout le cadre (fond, fin, generique, titre autre que contour), désigne un point (fleche), ou ses paramètres ne se mesurent pas.
 */
export function boiteHabillage(module: string, parametres: Record<string, unknown> = {}, cadre: { largeur: number; hauteur: number }): Boite | null {
  const cle = module.startsWith(PREFIXE) ? module.slice(PREFIXE.length) : module;
  const e = Object.hasOwn(ELEMENTS, cle) ? ELEMENTS[cle]! : undefined;
  if (!e) return null;
  const p: Parametres = { ...e.parametres, ...parametres };
  const c: Cadre = { ...cadreDe(cadre.largeur, cadre.hauteur), t: 0, age: 0, duree: 4, p: 0, images: [], son: undefined, entre: () => 1, sort: 0 };
  let r: [number, number, number, number] | null;
  try {
    if (e.ancre) {
      const { x, y, k, l, h } = placer(e, p, c);
      r = [x - (l * k) / 2, y - (h * k) / 2, l * k, h * k];
    } else r = e.zone?.(p, c) ?? null;
  } catch { return null; }
  return r && r.every(Number.isFinite) ? { g: r[0] / c.L, d: (r[0] + r[2]) / c.L, haut: r[1] / c.H, bas: (r[1] + r[3]) / c.H } : null;
}

export const catalogue = () => ({
  usage: '{ "id": "x", "type": "code", "module": "rude:habillage/<nom>", "debut": 0, "duree": 4, "parametres": {…} }',
  boite: 'place par défaut, en fractions du cadre (gauche, droite, haut, bas) ; null : plein cadre ou sans place propre',
  elements: Object.entries(ELEMENTS).map(([nom, e]) => {
    const boite = (largeur: number, hauteur: number) => {
      const b = boiteHabillage(nom, {}, { largeur, hauteur });
      return b && (Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Math.round(v * 1000) / 1000])) as unknown as Boite);
    };
    return { nom, description: e.description, parametres: e.parametres, choix: { depart: DEPARTS, ...e.choix }, boite: { vertical: boite(1080, 1920), horizontal: boite(1920, 1080) } };
  }),
});

const temoin = createCanvas(1, 1).getContext('2d');
/** Skia ignore une couleur qu'il ne lit pas : elle laisse alors les deux témoins différents. */
function couleurValide(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  return ['#000001', '#000002'].some((t) => {
    temoin.fillStyle = t;
    temoin.fillStyle = v;
    return temoin.fillStyle !== t;
  });
}

function verifierStyle(qui: string, p: Parametres): void {
  if (p['police']) {
    try {
      fonte(400, 10, p['police']);
    } catch {
      const connues = (JSON.parse(readFileSync(join(RACINE, 'polices/polices.json'), 'utf8')) as { famille: string }[]).map((f) => f.famille);
      throw new ErreurRude(`${qui} : police inconnue « ${p['police']} »`, `Polices : ${connues.join(', ')} (ou une police installée sur la machine)`);
    }
  }
  for (const k of ['couleur', 'accent', 'fond', 'fond2', 'couleurs']) {
    // Vide : la couleur par défaut de l'élément.
    for (const v of [p[k] ?? []].flat()) {
      if (v !== '' && !couleurValide(v)) throw new ErreurRude(`${qui} : « ${k} » : couleur invalide ${JSON.stringify(v)}`, 'Couleur CSS attendue : #ff7a1a, rgba(0,0,0,0.5), white…');
    }
  }
}

/** Vérifie le module et ses paramètres, charge ses images, et rend la fonction de dessin du calque. */
export async function preparerHabillage(projet: string, module: string, donnes: Record<string, unknown> = {}, ecoute = false, contexte: Contexte = { debut: 0, duree: Infinity, sons: [] }): Promise<Dessin> {
  const cle = module.slice(PREFIXE.length);
  const e = Object.hasOwn(ELEMENTS, cle) ? ELEMENTS[cle]! : undefined;
  if (!e) throw new ErreurRude(`habillage inconnu : « ${cle} »`, `Éléments : ${Object.keys(ELEMENTS).join(', ')}`);
  const qui = `habillage « ${cle} »`;
  for (const [k, v] of Object.entries(donnes)) {
    if (!Object.hasOwn(e.parametres, k)) throw new ErreurRude(`${qui} : paramètre inconnu « ${k} » (admis : ${Object.keys(e.parametres).join(', ')})`);
    const defaut = e.parametres[k];
    const bon = defaut === null ? v === null || Number.isFinite(v) : Array.isArray(defaut) ? Array.isArray(v) : typeof v === typeof defaut && (typeof v !== 'number' || Number.isFinite(v));
    if (!bon) throw new ErreurRude(`${qui} : « ${k} » attend ${defaut === null ? 'un nombre' : Array.isArray(defaut) ? 'une liste' : { number: 'un nombre', string: 'un texte', boolean: 'true ou false' }[typeof defaut as 'number']}, pas ${JSON.stringify(v)}`);
    const choix = k === 'depart' ? DEPARTS : e.choix?.[k];
    if (choix && !choix.includes(v as string)) throw new ErreurRude(`${qui} : ${k} inconnu « ${v} » (${choix.join(', ')})`);
  }
  if (e.son && !ecoute) throw new ErreurRude(`${qui} : ajoute "son": "<id de la piste>" sur le calque`, 'Puis : rude rythme <projet> --son medias/…');
  const p: Parametres = { ...e.parametres, ...donnes };
  verifierStyle(qui, p);
  e.verifier?.(p);
  const images: Image[] = [];
  for (const k of e.images ?? []) {
    if (!p[k]) throw new ErreurRude(`${qui} : « ${k} » manque (chemin d'une image du projet)`);
    const chemin = cheminMedia(projet, p[k]);
    if (!existsSync(chemin)) throw new ErreurRude(`${qui} : image introuvable : ${chemin}`);
    try { images.push(await loadImage(chemin)); } catch (err) { throw new ErreurRude(`${qui} : image illisible : ${chemin} (${messageDe(err)})`); }
  }

  const donnees = e.preparer?.(p, projet, contexte);
  return async (ctx, infos) => {
    const { u, ...repere } = cadreDe(infos.largeur, infos.hauteur);
    const { t, duree } = infos;
    const age = p['depart'] === 'pose' ? t + 30 : t;
    const c: Cadre = {
      ...repere, t, age, duree, p: infos.p, images, son: infos.son, donnees,
      entre: (apres = 0, long = 0.4) => courber('sortie', (age - apres) / long),
      sort: courber('entree', (t - (duree - 0.35)) / 0.33),
    };
    ctx.save();
    ctx.scale(u, u);
    if (!e.sansFondu) ctx.globalAlpha *= 1 - c.sort;
    if (e.ancre) {
      const { x, y, k, l, h, interne } = placer(e, p, c);
      ctx.translate(x, y);
      ctx.scale(k, k);
      await e.dessiner(ctx, p, interne, [l, h]);
    } else await e.dessiner(ctx, p, c, [c.L, c.H]);
    ctx.restore();
  };
}

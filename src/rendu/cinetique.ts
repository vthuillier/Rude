// Texte cinétique (`rude:habillage/cinetique`) : les mots dits deviennent l'image. Ils sont lus avec leurs temps,
// groupés en pages, composés en typographie, et chaque page chasse la précédente. Tout est fonction de t.
// Repère : celui de `habillage.ts`, en unités de 1/1080 du petit côté.
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import { existsSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { cheminMedia, dossierDe } from '../noyau/projet.ts';
import type { Mot, PisteSon } from '../noyau/types.ts';
import { borner, courber, melanger } from './animation.ts';
import { fonte } from './polices.ts';
import { lettresDe } from './texte.ts';
import { ecrire, traceDe } from './traces.ts';

export const STYLES_CINETIQUE = ['bloc', 'elegant', 'brut'] as const;
export type StyleCinetique = (typeof STYLES_CINETIQUE)[number];

// ── Les mots ────────────────────────────────────────────────────────────────

/** Ce que le calque sait de sa place dans la vidéo. */
export interface Contexte { debut: number; duree: number; sons: PisteSon[]; sousTitres?: string | undefined }

function lireMots(chemin: string): { mots: Mot[]; absolu: boolean } | null {
  if (!existsSync(chemin)) return null;
  let lu: { mots?: Mot[]; segments?: { texte?: string; debut: number; fin: number; mots?: Mot[] }[]; format?: unknown };
  try { lu = JSON.parse(readFileSync(chemin, 'utf8')); } catch (e) { throw new ErreurRude(`cinetique : ${chemin} illisible : ${messageDe(e)}`); }
  if (lu.mots?.length) return { mots: lu.mots, absolu: false };
  // Sous-titres sans calage mot à mot (texte traduit) : le temps du segment est partagé selon les longueurs.
  const mots = (lu.segments ?? []).flatMap((s) => (s.mots?.length ? s.mots : etaler(s.texte ?? '', s.debut, s.fin)));
  return mots.length ? { mots, absolu: true } : null;
}

/** Des mots sans calage, répartis selon leur longueur. */
export function etaler(texte: string, debut: number, fin: number): Mot[] {
  const mots = texte.split(/[ \t\n]+/).filter(Boolean);
  const total = mots.reduce((n, m) => n + m.length + 2, 0);
  let t = debut;
  return mots.map((m) => {
    const d = ((m.length + 2) / total) * (fin - debut);
    const mot = { texte: m, debut: t, fin: t + d };
    t += d;
    return mot;
  });
}

/** Les temps d'une source ramenés à ceux de la vidéo, selon la piste qui la joue. */
function surPiste(mots: Mot[], s: PisteSon): Mot[] {
  const depart = s.depart ?? 0, v = s.vitesse ?? 1, fin = s.duree === undefined ? Infinity : depart + s.duree * v;
  const t = (x: number) => s.debut + (x - depart) / v;
  return mots.filter((m) => m.debut >= depart - 0.02 && m.debut < fin).map((m) => ({ texte: m.texte, debut: t(m.debut), fin: t(Math.min(m.fin, fin)) }));
}

function motsDeSource(projet: string, source: string): { mots: Mot[]; absolu: boolean } | null {
  const chemin = cheminMedia(projet, source);
  // La fiche d'une voix générée, sinon l'analyse d'un son enregistré.
  return lireMots(extname(chemin) === '.json' ? chemin : `${chemin}.json`)
    ?? (extname(chemin) === '.json' ? null : lireMots(join(dossierDe(projet), 'analyses', `${basename(chemin, extname(chemin))}.json`)));
}

/**
 * Les mots d'un calque, en secondes depuis son début. `voix` : id d'une piste de `sons`, son, fiche ou sous-titres.
 * Sans `voix` : les pistes de rôle « voix », sinon les sous-titres du projet. `null` : rien à lire, on prendra `texte`.
 */
export function motsDuCalque(projet: string, voix: string, ctx: Contexte): Mot[] | null {
  const deLaPiste = (s: PisteSon) => {
    const lu = motsDeSource(projet, s.source);
    return lu ? surPiste(lu.mots, s) : null;
  };
  let mots: Mot[] | null = null;
  const piste = ctx.sons.find((s) => s.id === voix);
  if (piste) mots = deLaPiste(piste);
  else if (voix) {
    const lu = motsDeSource(projet, voix);
    const joue = ctx.sons.find((s) => s.source === voix || `${s.source}.json` === voix);
    // Les sous-titres sont déjà au temps de la vidéo ; une fiche suit sa piste, ou à défaut le calque.
    mots = lu && (lu.absolu ? lu.mots : joue ? surPiste(lu.mots, joue) : lu.mots.map((m) => ({ ...m, debut: m.debut + ctx.debut, fin: m.fin + ctx.debut })));
  } else {
    const trouves = ctx.sons.filter((s) => s.role === 'voix').flatMap((s) => deLaPiste(s) ?? []);
    mots = trouves.length ? trouves.sort((a, b) => a.debut - b.debut) : ctx.sousTitres ? (lireMots(cheminMedia(projet, ctx.sousTitres))?.mots ?? null) : null;
    if (!mots) return null;
  }
  if (!mots) throw new ErreurRude(`cinetique : aucun mot calé pour « ${voix} »`, 'Attendu : id d’une piste de sons, son avec sa fiche .json, ou soustitres/fr.json (rude analyser le donne)');
  const locaux = mots.map((m) => ({ texte: m.texte, debut: m.debut - ctx.debut, fin: m.fin - ctx.debut })).filter((m) => m.debut > -0.05 && m.debut < ctx.duree);
  if (!locaux.length) throw new ErreurRude('cinetique : aucun mot dit pendant ce calque', 'Règle « debut » et « duree » du calque sur la voix');
  return locaux;
}

// ── Les pages ───────────────────────────────────────────────────────────────

const INSECABLE = ' ';
const OUTILS = new Set(('le la les un une des de du au aux à en ce cet cette ces mon ma mes ton ta tes son sa ses notre votre leur leurs nos vos je tu il elle on nous vous ils elles '
  + 'ne se me te y et ou mais donc car ni que qui dont où très plus trop si pas sur sous dans par pour avec sans chez vers quel quelle tout toute tous toutes est sont a ont').split(' '));
const nu = (s: string) => s.toLocaleLowerCase('fr').replace(/[^\p{L}\p{N}'’ -]+/gu, '').trim().replace(/^(qu|[cdjlmnst])['’](?=.)/, '');
/** Mot-outil sans ponctuation après lui : on ne coupe pas la page entre lui et le suivant. */
const lie = (s: string) => !/[,.;:!?…]$/.test(s) && (OUTILS.has(nu(s)) || /['’]$/.test(s));
const finPhrase = (s: string) => /[.!?…]["»)]?$/.test(s);
const UNITE = /^(€|%|\$|°|euros?|millions?|milliards?|mille|km|kg|cm|mm|h|ans?)([,.;:!?…]*)$/i;

/** Colle la ponctuation isolée, les milliers et les unités à leur mot. */
export function souder(mots: Mot[]): Mot[] {
  const r: Mot[] = [];
  for (const m of mots) {
    const texte = m.texte.trim().replace(/[ \t\n]+/g, INSECABLE);
    if (!texte) continue;
    const avant = r.at(-1);
    const colle = avant && (!/[\p{L}\p{N}%€$]/u.test(texte) && !/^[«(“]/.test(texte) ? INSECABLE
      : /[«(“]$/.test(avant.texte) ? INSECABLE
      : /\d$/.test(avant.texte) && (UNITE.test(texte) || /^\d{3}\b/.test(texte)) ? INSECABLE
      : /^-/.test(texte) ? '' : null);
    if (avant && colle !== null && colle !== undefined) { avant.texte += colle + texte; avant.fin = m.fin; }
    else r.push({ texte, debut: m.debut, fin: m.fin });
  }
  return r;
}

/** Coupe en pages de 1 à 6 mots : on suit la ponctuation et les pauses, jamais au milieu d'un groupe serré. */
export function paginer(mots: Mot[]): Mot[][] {
  const n = mots.length;
  const cout = new Array<number>(n + 1).fill(Infinity), depuis = new Array<number>(n + 1).fill(0);
  cout[0] = 0;
  const pause = (i: number) => (i + 1 < n ? mots[i + 1]!.debut - mots[i]!.fin : 9);
  for (let j = 1; j <= n; j++) {
    for (let i = j - 1; i >= Math.max(0, j - 6); i--) {
      if (i < j - 1 && finPhrase(mots[i]!.texte)) break;
      const page = mots.slice(i, j), k = page.length, dernier = mots[j - 1]!.texte;
      const isole = k === 1 && /[,.;:!?…]$/.test(dernier) && (i === 0 || /[,.;:!?…]$/.test(mots[i - 1]!.texte));
      let c = isole ? 0.8 : [0, 4, 1, 0, 0.4, 1.6, 3.2][k]!;
      const lettres = page.reduce((s, m) => s + m.texte.length + 1, 0);
      if (lettres > 30 && k > 1) c += (lettres - 30) * 0.4;
      if (j < n) {
        c += finPhrase(dernier) ? 0 : /[,;:]$/.test(dernier) ? 0.2 : pause(j - 1) > 0.35 ? 0.5 : pause(j - 1) > 0.15 ? 3 : 5;
        if (lie(dernier)) c += 60;
        // Une page trop brève n'a pas le temps d'être lue.
        const d = mots[j]!.debut - mots[i]!.debut;
        if (d < 0.55) c += (0.55 - d) * 12;
      }
      for (let m = i; m < j - 1; m++) c += (/[,;:]$/.test(mots[m]!.texte) ? 2.5 : 0) + (pause(m) > 0.45 ? 3 : 0);
      if (cout[i]! + c < cout[j]!) { cout[j] = cout[i]! + c; depuis[j] = i; }
    }
  }
  const pages: Mot[][] = [];
  for (let j = n; j > 0; j = depuis[j]!) pages.unshift(mots.slice(depuis[j]!, j));
  return pages;
}

// ── La composition ──────────────────────────────────────────────────────────

export interface Palette { fond: string; encre: string; accent: string }
export interface Options { style: StyleCinetique; couleur: string; accent: string; fond: string; police: string; accents: string[]; echelle: number }

const PALETTES: Record<StyleCinetique, Palette[]> = {
  bloc: [{ fond: '#141416', encre: '#f3efe6', accent: '#ff5b22' }, { fond: '#ff5b22', encre: '#141416', accent: '#fff6ea' }, { fond: '#f3efe6', encre: '#141416', accent: '#e0440a' }],
  elegant: [{ fond: '#efe8da', encre: '#201c17', accent: '#9c3b22' }, { fond: '#17302b', encre: '#efe8da', accent: '#dcab5e' }],
  brut: [{ fond: '#f6e11a', encre: '#0d0d0d', accent: '#e8173d' }, { fond: '#0d0d0d', encre: '#f6e11a', accent: '#e8173d' }],
};
/** Ordre des palettes d'une page à l'autre. */
const CYCLES: Record<StyleCinetique, number[]> = { bloc: [0, 1, 0, 2], elegant: [0, 0, 1, 1], brut: [0, 1] };

function palettes(o: Options): Palette[] {
  const base = PALETTES[o.style];
  if (!o.couleur && !o.accent && !o.fond) return CYCLES[o.style].map((i) => base[i]!);
  const a = { fond: o.fond || base[0]!.fond, encre: o.couleur || base[0]!.encre, accent: o.accent || base[0]!.accent };
  // Sur la vidéo (fond transparent), une seule palette ; sinon une page sur deux est inversée.
  return a.fond === 'transparent' ? [a] : [a, { fond: a.accent, encre: a.fond, accent: a.encre }];
}

interface Fonte { police: string; graisse: number; capitales: boolean }
interface Mesure { g: number; d: number; haut: number; bas: number; espace: number }

const mesureur = createCanvas(8, 8).getContext('2d');
const mesures = new Map<string, Mesure>();
/** Encre réelle du mot en corps 100 : c'est elle qu'on justifie et qu'on empile, pas la chasse. */
function mesurer(s: string, f: Fonte): Mesure {
  const cle = `${f.police}|${f.graisse}|${s}`;
  let m = mesures.get(cle);
  if (m) return m;
  mesureur.font = fonte(f.graisse, 100, f.police);
  const x = mesureur.measureText(s);
  m = { g: x.actualBoundingBoxLeft, d: x.actualBoundingBoxRight, haut: x.actualBoundingBoxAscent, bas: x.actualBoundingBoxDescent, espace: mesureur.measureText(' ').width };
  if (mesures.size > 4000) mesures.clear();
  mesures.set(cle, m);
  return m;
}

/** Un mot posé : centre et taille de son encre (avant rotation). */
export interface Pose {
  mot: Mot; texte: string; fonte: Fonte; px: number; interlettre: number; couleur: string;
  cx: number; cy: number; l: number; h: number; droit: boolean;
  /** Étirement en hauteur des lettres : en 9:16, une capitale condensée remplit le cadre en grandissant. */
  etire: number;
  /** Écrit sur un aplat : pas d'ombre portée, qui le salirait. */
  aplat?: true;
  /** Pour les tests : faux, le mot n'est pas dessiné. */
  visible: boolean;
}
type Decor =
  | { genre: 'barre'; x: number; y: number; l: number; h: number; couleur: string; debut: number; aplat?: true }
  | { genre: 'fantome'; texte: string; fonte: Fonte; px: number; cx: number; cy: number; droit: boolean; etire: number; couleur: string; debut: number; opacite: number };

export interface Page {
  debut: number; mots: Pose[]; decors: Decor[]; palette: Palette; angle: number;
  /** Centre de la composition, pour l'angle et les zooms. */
  cx: number; cy: number;
  cle: Pose;
}

/** Plus court, un filet n'est qu'une miette. */
const FILET = 170;
const affiche = (s: string) => s.replace(/(?<!\.)[.,;]+$/, '').replace(/,$/, '');

/** Un mot prêt à poser, à la taille `px`, sans position. */
function poseDe(mot: Mot, f: Fonte, px: number, couleur: string, interlettre = 0): Pose {
  const texte = f.capitales ? affiche(mot.texte).toLocaleUpperCase('fr') : affiche(mot.texte);
  const m = mesurer(texte, f);
  const trous = lettresDe(texte).length - 1;
  return { mot, texte, fonte: f, px, couleur, interlettre, cx: 0, cy: 0, l: ((m.g + m.d) * px) / 100 + interlettre * px * trous, h: ((m.haut + m.bas) * px) / 100, droit: false, etire: 1, visible: true };
}

/** Une ligne en corps 100 : largeur d'encre, hauteurs au-dessus et au-dessous de la ligne de base. */
function ligneDe(mots: Mot[], f: Fonte, interlettre = 0) {
  const poses = mots.map((m) => poseDe(m, f, 100, '', interlettre));
  const ms = poses.map((p) => mesurer(p.texte, f));
  const espace = Math.max(22, ms[0]!.espace) + interlettre * 100;
  return { poses, ms, espace, l: poses.reduce((s, p) => s + p.l, 0) + espace * (poses.length - 1), haut: Math.max(...ms.map((m) => m.haut)), bas: Math.max(...ms.map((m) => m.bas)) };
}

interface Rang {
  mots: Mot[]; f: Fonte; px: number; interlettre: number; couleur: string; cle: boolean;
  /** Place laissée à gauche et à droite, et au-dessus et au-dessous (aplat du style brut). */
  marge: number; aplat: string | null; filet: boolean;
}

/** Répartit une suite de mots en une ou deux lignes de longueurs voisines, sans séparer un groupe serré. */
function couperRangs(mots: Mot[], max: number): Mot[][] {
  if (!mots.length) return [];
  const long = (l: Mot[]) => l.reduce((s, m) => s + m.texte.length + 1, -1);
  if (mots.length < 2 || long(mots) <= max) return [mots];
  let mieux = 0, score = Infinity;
  for (let i = 1; i < mots.length; i++) {
    const s = Math.max(long(mots.slice(0, i)), long(mots.slice(i))) + (lie(mots[i - 1]!.texte) ? 40 : 0);
    if (s < score) { score = s; mieux = i; }
  }
  const [a, b] = [mots.slice(0, mieux), mots.slice(mieux)];
  return [...couperRangs(a, max), ...couperRangs(b, max)];
}

/** Le mot qui porte la page : un mot accentué, sinon le plus long des mots pleins. */
function motCle(page: Mot[], accentues: Set<Mot>): number {
  const a = page.findIndex((m) => accentues.has(m));
  if (a >= 0) return a;
  let k = 0, score = -1;
  page.forEach((m, i) => {
    const s = nu(m.texte).length + (OUTILS.has(nu(m.texte)) ? 0 : 100);
    if (s >= score) { score = s; k = i; }
  });
  return k;
}

function accentuer(mots: Mot[], expressions: string[]): Set<Mot> {
  const formes = mots.map((m) => nu(m.texte));
  const trouves = new Set<Mot>();
  for (const e of expressions) {
    const voulu = e.split(/\s+/).map(nu).filter(Boolean);
    for (let i = 0; voulu.length && i + voulu.length <= mots.length; i++) {
      if (voulu.every((v, j) => formes[i + j]!.split(INSECABLE)[0] === v)) voulu.forEach((_, j) => trouves.add(mots[i + j]!));
    }
  }
  return trouves;
}

/** La zone de composition : sûre en vertical (interface des plateformes en haut et en bas). */
export function zoneCinetique(L: number, H: number, echelle = 1) {
  const vertical = H > L, k = Math.min(1, Math.max(0.3, echelle));
  const x0 = L * 0.07, x1 = L * 0.93, y0 = H * (vertical ? 0.14 : 0.09), y1 = H * (vertical ? 0.77 : 0.91);
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, l: (x1 - x0) * k, h: (y1 - y0) * k };
}

function composerPage(page: Mot[], i: number, palette: Palette, o: Options, accentues: Set<Mot>, zone: ReturnType<typeof zoneCinetique>): Page {
  const { style } = o;
  const grosse: Fonte = { bloc: { police: 'Anton', graisse: 400, capitales: true }, elegant: { police: 'DM Serif Display', graisse: 400, capitales: false }, brut: { police: 'Archivo Black', graisse: 400, capitales: true } }[style];
  if (o.police) grosse.police = o.police;
  const petite: Fonte = style === 'bloc' ? grosse : style === 'elegant' ? { police: 'Poppins', graisse: 500, capitales: true } : { police: 'Space Mono', graisse: 700, capitales: true };
  const k = motCle(page, accentues);
  const W = style === 'elegant' ? zone.l * 0.94 : Math.min(zone.l, 1400);
  const decors: Decor[] = [], mots: Pose[] = [];
  const accent = (m: Mot, d: number) => (accentues.has(m) || d === k ? palette.accent : palette.encre);
  const sombre = (c: string) => contraste(c);

  const cle = page[k]!;
  let largeur = W, hauteur = 0;
  const fin = () => {
    // Tout le bloc, incliné ou non, doit tenir dans la zone.
    const angle = style === 'brut' ? (i % 2 ? 0.05 : -0.05) : 0;
    const c = Math.cos(angle), s = Math.abs(Math.sin(angle));
    const f = Math.min(1, zone.l / (largeur * c + hauteur * s), zone.h / (largeur * s + hauteur * c));
    const x = (v: number) => zone.cx + v * f, y = (v: number) => zone.cy + v * f;
    for (const m of mots) { m.cx = x(m.cx); m.cy = y(m.cy); m.px *= f; m.l *= f; m.h *= f; }
    for (const d of decors) {
      if (d.genre === 'barre') { d.x = x(d.x); d.y = y(d.y); d.l *= f; d.h *= f; }
      else { d.cx = x(d.cx); d.cy = y(d.cy); d.px *= f; }
    }
    return { debut: page[0]!.debut, mots, decors, palette, angle, cx: zone.cx, cy: zone.cy, cle: mots.find((m) => m.mot === cle)! };
  };

  // Un mot seul : plein cadre, debout quand il y gagne.
  if (page.length === 1) {
    const l = ligneDe(page, grosse);
    const couche = Math.min(W / l.l, (zone.h * (style === 'elegant' ? 0.3 : 0.45)) / (l.haut + l.bas));
    const debout = Math.min(zone.h * 0.96 / l.l, (W * (style === 'elegant' ? 0.5 : 0.7)) / (l.haut + l.bas));
    const droit = debout > couche * 1.2;
    const f = droit ? debout : couche;
    const p = poseDe(cle, grosse, f * 100, palette.accent);
    p.droit = droit;
    mots.push(p);
    largeur = droit ? p.h : p.l;
    hauteur = droit ? p.l : p.h;
    const pas = (droit ? p.h : p.h) * 1.12;
    if (style === 'elegant') {
      const e = Math.max(3, p.px * 0.008);
      for (const s of [-1, 1]) {
        decors.push(droit ? { genre: 'barre', x: s * (p.h / 2 + 44) - e / 2, y: -p.l * 0.18, l: e, h: p.l * 0.36, couleur: palette.encre, debut: cle.debut }
          : { genre: 'barre', x: -Math.min(W, p.l) * 0.18, y: s * (p.h / 2 + 56) - e / 2, l: Math.min(W, p.l) * 0.36, h: e, couleur: palette.encre, debut: cle.debut });
      }
      if (droit) largeur = p.h + 100;
      else hauteur = p.h + 120;
    } else {
      // Échos en contour, au-dessus et au-dessous (ou de part et d'autre d'un mot debout).
      const place = droit ? W : zone.h;
      const n = Math.min(style === 'brut' ? 3 : 2, Math.floor((place - p.h) / (2 * pas)));
      for (let e = 1; e <= n; e++) {
        for (const s of [-1, 1]) {
          decors.push({ genre: 'fantome', texte: p.texte, fonte: grosse, px: p.px, cx: droit ? s * e * pas : 0, cy: droit ? 0 : s * e * pas, droit, etire: 1, couleur: palette.encre, debut: cle.debut + 0.05 + e * 0.05, opacite: 0.85 / e });
        }
      }
      if (droit) largeur = p.h + 2 * n * pas;
      else hauteur = p.h + 2 * n * pas;
    }
    return fin();
  }

  const haute = zone.h > zone.l;
  const autres = (l: Mot[]) => couperRangs(l, style === 'elegant' ? (haute ? 9 : 22) : haute ? 9 : 15);
  const rang = (liste: Mot[], estCle: boolean): Rang => {
    const outils = liste.every((m) => OUTILS.has(nu(m.texte)) || nu(m.texte).length <= 2);
    const accentue = !estCle && liste.some((m) => accentues.has(m));
    return {
      mots: liste, cle: estCle, f: estCle ? grosse : petite, px: 0, interlettre: style === 'elegant' && !estCle ? (haute ? 0.12 : 0.2) : 0,
      couleur: estCle || accentue ? palette.accent : palette.encre, marge: 0, aplat: null, filet: !estCle && outils,
    };
  };
  const rangs = [...autres(page.slice(0, k)).map((l) => rang(l, false)), rang([cle], true), ...autres(page.slice(k + 1)).map((l) => rang(l, false))];

  // Une page élégante sur deux est ferrée à gauche, en retrait de son filet : ses lignes ont d'autant moins de place.
  const gauche = style === 'elegant' && i % 2 === 1, utile = gauche ? W - 56 : W;
  // La clé d'abord : les autres lignes se règlent sur son corps.
  const rCle = rangs.find((r) => r.cle)!;
  if (style === 'brut') { rCle.aplat = palette.fond === 'transparent' ? palette.accent : palette.encre === palette.accent ? palette.encre : i % 4 < 2 ? palette.encre : palette.accent; rCle.marge = 0.14; rCle.couleur = sombre(rCle.aplat); }
  const lCle = ligneDe(rCle.mots, rCle.f);
  rCle.px = 100 * Math.min(utile / (lCle.l + 200 * rCle.marge), (zone.h * (style === 'elegant' ? 0.24 : 0.42)) / (lCle.haut + lCle.bas + 200 * rCle.marge));

  // Une page sur quatre du style bloc : la clé debout et les autres mots en colonne. On lit la colonne puis la clé,
  // de gauche à droite : la clé doit donc ouvrir ou fermer la phrase, et se place de ce côté.
  if (style === 'bloc' && i % 4 === 3 && (k === 0 || k === page.length - 1) && lCle.l < 620 && nu(cle.texte).length >= 3) {
    const reste = rangs.filter((r) => !r.cle);
    const hBloc = haute ? Math.min(zone.h * 0.85, W * 1.35) : Math.min(zone.h, W * 1.05);
    const f = Math.min(hBloc / lCle.l, (W * 0.42) / (lCle.haut + lCle.bas));
    const debout = poseDe(cle, grosse, f * 100, palette.accent);
    const col = W - debout.h - 36, haut = debout.l;
    const lignes = reste.map((r) => {
      const l = ligneDe(r.mots, r.f);
      return { r, l, f: Math.min(col / l.l, (haut * 0.4) / (l.haut + l.bas)) };
    });
    const total = lignes.reduce((s, x) => s + (x.l.haut + x.l.bas) * x.f, 0) + 24 * (lignes.length - 1);
    if (total <= haut) {
      debout.droit = true;
      const devant = k === 0;
      debout.cx = (devant ? -1 : 1) * (W / 2 - debout.h / 2);
      const bord = devant ? -W / 2 + debout.h + 36 : -W / 2;
      mots.push(debout);
      // Le premier groupe en haut de colonne, le dernier en bas : la colonne est justifiée elle aussi.
      const libre = lignes.length > 1 ? (haut - total) / (lignes.length - 1) : 0;
      let yy = lignes.length > 1 ? -haut / 2 : haut / 2 - total;
      for (const { r, l, f: fr } of lignes) {
        const base = yy + l.haut * fr;
        let xx = bord;
        l.poses.forEach((_, j) => {
          const m = l.ms[j]!, p = poseDe(r.mots[j]!, r.f, fr * 100, r.couleur);
          p.cx = xx + p.l / 2; p.cy = base + ((m.bas - m.haut) * fr) / 2;
          xx += p.l + l.espace * fr;
          mots.push(p);
        });
        const occupee = l.l * fr;
        if (col - occupee > FILET) decors.push({ genre: 'barre', x: bord + occupee + 24, y: base - l.haut * fr * 0.5 - 8, l: col - occupee - 24, h: 16, couleur: palette.accent, debut: r.mots.at(-1)!.debut });
        yy += (l.haut + l.bas) * fr + 24 + libre;
      }
      largeur = W; hauteur = haut;
      mots.sort((a, b) => a.mot.debut - b.mot.debut);
      return fin();
    }
  }

  for (const r of rangs) {
    if (r.cle) continue;
    const l = ligneDe(r.mots, r.f, r.interlettre);
    const plein = (100 * utile) / l.l;
    if (style === 'elegant') r.px = Math.min(plein, Math.max(62, Math.min(100, rCle.px * 0.32)));
    else r.px = Math.min(plein, rCle.px * (style === 'brut' ? (r.filet ? 0.6 : 0.95) : r.filet ? 0.55 : 0.8));
    // Sur un téléphone tenu debout, les petites lignes se lisent de loin.
    if (style === 'elegant' && haute) r.px = Math.min(plein, Math.max(128, rCle.px * 0.6));
    // Jamais illisible, même sous une clé très longue.
    r.px = Math.max(r.px, Math.min(plein, style === 'elegant' ? 56 : 100));
  }

  const air = haute ? 2 : 1;
  const interligne = (a: Rang, b: Rang) => air * (style === 'elegant' ? (a.cle || b.cle ? 66 : 26) : style === 'brut' ? 16 + Math.min(a.px, b.px) * 0.05 : 14 + Math.min(a.px, b.px) * 0.07);
  const poses = rangs.map((r) => {
    const l = ligneDe(r.mots, r.f, r.interlettre), f = r.px / 100;
    return { r, l, f, h: (l.haut + l.bas) * f + 2 * r.marge * r.px };
  });
  const empiler = () => poses.reduce((s, p, j) => s + p.h + (j ? interligne(poses[j - 1]!.r, p.r) : 0), 0);
  // En 9:16 les capitales grandissent en hauteur jusqu'à faire vivre le tiers du milieu ; le romain, lui, ne s'étire pas.
  const etire = !haute || style === 'elegant' ? 1 : borner((zone.h * 0.6) / empiler(), 1, style === 'bloc' ? 1.7 : 1.45);
  for (const p of poses) p.h = (p.l.haut + p.l.bas) * p.f * etire + 2 * p.r.marge * p.r.px;
  hauteur = empiler();
  let y = -hauteur / 2;
  poses.forEach(({ r, l, f, h }, j) => {
    if (j) y += interligne(poses[j - 1]!.r, r);
    const marge = r.marge * r.px, dispo = W - 2 * marge;
    let occupee = l.l * f, interlettre = r.interlettre, espace = l.espace * f;
    if (style !== 'elegant') {
      // Justification : un peu d'air entre les lettres et les mots ; sinon un filet, qui remplit le reste.
      const lettres = l.poses.reduce((s, p) => s + lettresDe(p.texte).length, 0);
      const manque = dispo - occupee, trous = Math.max(1, lettres - 1);
      // Un reste trop court pour un filet se répartit de toute façon.
      if (manque > 0 && (manque <= FILET || manque / trous <= r.px * (r.cle ? 0.1 : 0.07))) {
        interlettre = manque / trous / r.px;
        espace += manque / trous;
        occupee = dispo;
      }
    }
    const reste = dispo - occupee;
    const filet = style !== 'elegant' && reste > FILET;
    let x = gauche ? -W / 2 + 56 : style === 'elegant' ? -occupee / 2 : -W / 2 + marge;
    if (style === 'brut' && r.aplat) decors.push({ genre: 'barre', x: -W / 2, y, l: W, h, couleur: r.aplat, debut: r.mots[0]!.debut, aplat: true });
    const base = y + marge + l.haut * f * etire;
    // Le filet est avant le texte sur une ligne sur deux : la page ne penche pas d'un côté.
    const avant = filet && !r.cle && j > k % 2 && j % 2 === 0;
    if (avant) x += reste;
    r.mots.forEach((mot, n) => {
      const m = l.ms[n]!, p = poseDe(mot, r.f, r.px, style === 'brut' && r.aplat ? r.couleur : accentues.has(mot) || r.cle ? accent(mot, page.indexOf(mot)) : r.couleur, interlettre);
      if (style === 'brut' && r.aplat) { p.couleur = r.couleur; p.aplat = true; }
      p.etire = etire; p.h *= etire;
      p.cx = x + p.l / 2; p.cy = base + ((m.bas - m.haut) * f * etire) / 2;
      x += p.l + espace;
      mots.push(p);
    });
    if (filet) {
      const gras = (style === 'brut' ? 1.6 : 1) * (haute ? 1.5 : 1);
      const e = Math.max(10, Math.min(30, l.haut * f * 0.18)) * gras, blanc = Math.min(28, reste * 0.25);
      decors.push({ genre: 'barre', x: avant ? -W / 2 + marge : -W / 2 + marge + occupee + blanc, y: base - l.haut * f * etire * 0.5 - e / 2, l: reste - blanc, h: e, couleur: r.cle && r.aplat ? r.couleur : palette.accent, debut: r.mots.at(-1)!.debut });
    }
    if (style === 'elegant' && !r.cle && rangs.length > 1 && (rangs[j + 1]?.cle || rangs[j - 1]?.cle)) {
      // Un filet fin entre les petites capitales et le mot principal.
      const bas = rangs[j + 1]?.cle === true;
      decors.push({ genre: 'barre', x: gauche ? -W / 2 + 56 : -44 * air, y: bas ? y + h + 40 * air : y - 28 * air, l: 88 * air, h: 4 * air, couleur: palette.accent, debut: r.mots[0]!.debut });
    }
    y += h;
  });
  if (gauche) decors.push({ genre: 'barre', x: -W / 2, y: -hauteur / 2, l: 6, h: hauteur, couleur: palette.accent, debut: page[0]!.debut });
  // Une page sur deux, la clé se répète en contour et le cadre debout est habité. Seulement du côté où elle ouvre ou
  // ferme la phrase : un écho au-dessus des premiers mots se lirait avant eux.
  const cote = rangs[0]!.cle ? -1 : rangs.at(-1)!.cle ? 1 : 0;
  if (haute && cote && style !== 'elegant' && i % 2 === 0) {
    const porteur = mots.find((m) => m.mot === cle)!;
    const pas = porteur.h + 34, n = Math.min(3, Math.floor((zone.h * 0.92 - hauteur) / pas));
    if (n > 0) {
      // La page et ses échos restent centrés ensemble.
      const recul = (-cote * n * pas) / 2;
      for (const m of mots) m.cy += recul;
      for (const d of decors) { if (d.genre === 'barre') d.y += recul; else d.cy += recul; }
      for (let e = 1; e <= n; e++) {
        const cy = recul + cote * (hauteur / 2 + 34 + porteur.h / 2 + (e - 1) * pas);
        decors.push({ genre: 'fantome', texte: porteur.texte, fonte: porteur.fonte, px: porteur.px, cx: porteur.cx, cy, droit: false, etire, couleur: palette.encre, debut: cle.debut + 0.05 * e, opacite: 0.7 / e });
      }
      hauteur += n * pas;
    }
  }
  return fin();
}

const temoin = createCanvas(1, 1).getContext('2d');
/** Noir ou blanc, selon ce qui se lit sur cette couleur. */
function contraste(couleur: string): string {
  temoin.clearRect(0, 0, 1, 1);
  temoin.fillStyle = couleur;
  temoin.fillRect(0, 0, 1, 1);
  const [r = 0, v = 0, b = 0] = temoin.getImageData(0, 0, 1, 1).data;
  return 0.299 * r + 0.587 * v + 0.114 * b > 140 ? '#0d0d0d' : '#ffffff';
}

/** Toutes les pages d'un calque, placées pour un cadre de L × H unités. */
export function composer(mots: Mot[], o: Options, L: number, H: number): Page[] {
  const soudes = souder(mots);
  const zone = zoneCinetique(L, H, o.echelle), pals = palettes(o), accentues = accentuer(soudes, o.accents);
  return paginer(soudes).map((p, i) => composerPage(p, i, pals[i % pals.length]!, o, accentues, zone));
}

// ── Le dessin ───────────────────────────────────────────────────────────────

/** Les mots partent un peu avant d'être dits : à l'instant dit, ils sont là. */
const AVANCE = 0.07;
/** Temps qu'un mot reste en place après avoir été dit. */
const TENUE = 0.35;
const sortie4 = (p: number) => 1 - (1 - borner(p)) ** 4;

function texteSeul(ctx: SKRSContext2D, p: Pose): void {
  const m = mesurer(p.texte, p.fonte), k = p.px / 100;
  let x = -p.l / 2 + m.g * k;
  const y = ((m.haut - m.bas) * k) / 2;
  if (!p.interlettre) return ecrire(ctx, p.texte, x, y, p.px, p.fonte.graisse, p.fonte.police, p.couleur);
  mesureur.font = fonte(p.fonte.graisse, 100, p.fonte.police);
  const lettres = lettresDe(p.texte);
  const chasses = lettres.map((l) => mesureur.measureText(l).width * k);
  lettres.forEach((l, i) => {
    ecrire(ctx, l, x, y, p.px, p.fonte.graisse, p.fonte.police, p.couleur);
    x += chasses[i]! + p.interlettre * p.px;
  });
}

function dessinerMot(ctx: SKRSContext2D, p: Pose, style: StyleCinetique, depuis: number, ombre: boolean): void {
  if (depuis <= 0 || !p.visible) return;
  ctx.save();
  ctx.translate(p.cx, p.cy);
  if (p.droit) ctx.rotate(-Math.PI / 2);
  if (ombre && !p.aplat) {
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 4;
  }
  if (style === 'bloc') {
    // Le mot monte derrière le bord de sa propre ligne.
    const e = sortie4(depuis / 0.2), m = p.px * 0.05 + (ombre ? 24 : 0);
    ctx.beginPath();
    ctx.rect(-p.l / 2 - p.px * 0.2, -p.h / 2 - m, p.l + p.px * 0.4, p.h + 2 * m);
    if (e < 1) ctx.clip();
    ctx.translate(0, (1 - e) * p.h);
  } else if (style === 'elegant') {
    const e = sortie4(depuis / 0.45);
    ctx.globalAlpha *= borner(depuis / 0.1);
    ctx.translate(0, (1 - e) * p.px * 0.3);
  } else {
    // Frappé comme un tampon ; sur un aplat il grandit au contraire, pour ne jamais en déborder.
    const k = melanger(p.aplat ? 0.9 : 1.09, 1, sortie4(depuis / 0.16));
    ctx.scale(k, k);
  }
  ctx.scale(1, p.etire);
  texteSeul(ctx, p);
  ctx.restore();
}

function dessinerDecor(ctx: SKRSContext2D, d: Decor, depuis: number): void {
  if (depuis <= 0) return;
  ctx.save();
  if (d.genre === 'barre') {
    // Un aplat porte le texte : il est là d'un coup, sinon le mot se lirait à moitié.
    const e = d.aplat ? 1 : sortie4(depuis / 0.25);
    ctx.fillStyle = d.couleur;
    // Elle se déploie dans le sens de sa longueur.
    if (d.l >= d.h) ctx.fillRect(d.x, d.y, d.l * e, d.h);
    else ctx.fillRect(d.x, d.y + (d.h * (1 - e)) / 2, d.l, d.h * e);
  } else {
    const m = mesurer(d.texte, d.fonte), k = d.px / 100;
    ctx.globalAlpha *= d.opacite * borner(depuis / 0.15);
    ctx.translate(d.cx, d.cy);
    if (d.droit) ctx.rotate(-Math.PI / 2);
    ctx.scale(1, d.etire);
    ctx.translate((-(m.g + m.d) * k) / 2 + m.g * k, ((m.haut - m.bas) * k) / 2);
    ctx.scale(k, k);
    ctx.strokeStyle = d.couleur;
    ctx.lineWidth = 3.5 / k;
    ctx.stroke(traceDe(d.texte, d.fonte.graisse, d.fonte.police));
  }
  ctx.restore();
}

/** `porte` : la page arrive par un mouvement, son premier mot avec elle ; il se pose à l'instant dit. */
function dessinerPage(ctx: SKRSContext2D, page: Page, style: StyleCinetique, t: number, L: number, H: number, pose: boolean, sansFond = false, porte = false): void {
  const { fond } = page.palette;
  if (!sansFond && fond !== 'transparent') {
    ctx.fillStyle = fond;
    // Un peu plus grand que le cadre : pas de liseré entre deux pages qui glissent.
    ctx.fillRect(-1, -1, L + 2, H + 2);
  }
  ctx.save();
  // Une lente avancée : la page tenue n'est jamais figée.
  const zoom = 1 + 0.018 * borner((t - page.debut) / 3);
  ctx.translate(page.cx, page.cy);
  ctx.rotate(page.angle);
  ctx.scale(zoom, zoom);
  ctx.translate(-page.cx, -page.cy);
  const depuis = (debut: number) => (pose ? 9 : t - debut + AVANCE);
  for (const d of page.decors) dessinerDecor(ctx, d, depuis(d.debut));
  for (const [i, m] of page.mots.entries()) dessinerMot(ctx, m, style, porte && !i ? 9 : depuis(m.mot.debut), fond === 'transparent');
  ctx.restore();
}

export type Transition = 'coupe' | 'lettre' | 'gauche' | 'haut' | 'rotation' | 'fondu';
export interface Passage { debut: number; fin: number; genre: Transition }

/** Le passage qui amène chaque page : il commence après le dernier mot de la précédente et finit quand le suivant est dit. */
export function passages(pages: Page[], style: StyleCinetique): Passage[] {
  return pages.map((p, i) => {
    const avant = pages[i - 1];
    if (!avant) return { debut: p.debut - AVANCE, fin: p.debut - AVANCE, genre: 'coupe' };
    // Le dernier mot se lit encore avant de partir, quand la voix le permet.
    const libre = avant.mots.at(-1)!.mot.debut + TENUE;
    const meme = p.palette.fond === avant.palette.fond;
    let genre: Transition = style === 'elegant' ? (meme ? 'fondu' : 'haut') : style === 'brut' ? (['rotation', 'gauche', 'haut'] as const)[i % 3]! : (['gauche', 'haut'] as const)[i % 2]!;
    // Zoomer dans une lettre de la couleur du fond suivant : le raccord est invisible.
    if (style !== 'elegant' && p.palette.fond !== 'transparent' && p.palette.fond === avant.cle.couleur && trou(avant.cle)) genre = 'lettre';
    const voulue = genre === 'lettre' ? p.debut : p.debut + 0.05;
    const duree = genre === 'lettre' ? 0.28 : style === 'elegant' ? 0.36 : 0.3;
    const debut = Math.max(voulue - duree, libre);
    // Trop serré pour un mouvement : on coupe, juste avant le mot suivant.
    if (debut > p.debut - 0.08) {
      const t = borner(libre, p.debut - AVANCE, p.debut - 0.01);
      return { debut: t, fin: t, genre: 'coupe' };
    }
    return { debut, fin: genre === 'lettre' ? voulue : Math.max(voulue, debut + 0.16), genre };
  });
}

const trous = new Map<string, { x: number; y: number; r: number } | null>();
/** Le plus gros point plein d'un mot, près de son centre : on y plonge. En fractions de sa boîte. */
function trou(p: Pose): { x: number; y: number; r: number } | null {
  const cle = `${p.fonte.police}|${p.texte}`;
  if (trous.has(cle)) return trous.get(cle)!;
  const m = mesurer(p.texte, p.fonte), k = 0.6;
  const l = Math.ceil((m.g + m.d) * k), h = Math.ceil((m.haut + m.bas) * k);
  const x = createCanvas(Math.max(1, l), Math.max(1, h)).getContext('2d');
  ecrire(x, p.texte, m.g * k, m.haut * k, 100 * k, p.fonte.graisse, p.fonte.police, '#000000');
  const px = x.getImageData(0, 0, Math.max(1, l), Math.max(1, h)).data;
  // Distance au vide, par deux balayages ; le bord de l'image compte comme vide.
  const d = new Float32Array(l * h);
  const lire = (i: number, j: number) => (i < 0 || j < 0 || i >= l || j >= h ? 0 : d[j * l + i]!);
  for (let j = 0; j < h; j++) for (let i = 0; i < l; i++) if (px[(j * l + i) * 4 + 3]! > 200) d[j * l + i] = 1 + Math.min(lire(i - 1, j), lire(i, j - 1));
  let meilleur: { x: number; y: number; r: number } | null = null, score = 0;
  for (let j = h - 1; j >= 0; j--) {
    for (let i = l - 1; i >= 0; i--) {
      if (!d[j * l + i]) continue;
      const v = (d[j * l + i] = Math.min(d[j * l + i]!, 1 + lire(i + 1, j), 1 + lire(i, j + 1)));
      const s = v * (1.6 - Math.abs(i / l - 0.5) * 1.2);
      if (s > score) { score = s; meilleur = { x: i / l - 0.5, y: j / h - 0.5, r: v / k }; }
    }
  }
  trous.set(cle, meilleur);
  return meilleur;
}

/** L'image du calque à l'instant `t`. */
export function dessinerCinetique(ctx: SKRSContext2D, pages: Page[], trajet: Passage[], style: StyleCinetique, t: number, L: number, H: number, pose = false): void {
  let i = 0;
  while (i + 1 < pages.length && t >= trajet[i + 1]!.fin) i++;
  const suivant = trajet[i + 1];
  if (!suivant || t < suivant.debut) return dessinerPage(ctx, pages[i]!, style, t, L, H, pose && i === 0);
  const a = pages[i]!, b = pages[i + 1]!;
  const q = (t - suivant.debut) / (suivant.fin - suivant.debut);
  const transparent = b.palette.fond === 'transparent';
  const dans = (dessin: () => void) => { ctx.save(); dessin(); ctx.restore(); };

  if (suivant.genre === 'lettre') {
    const c = a.cle, v = trou(c)!;
    // Le point visé, dans le repère de la page (mot debout : sa boîte est tournée).
    const dx = v.x * c.l, dy = v.y * c.h;
    let x = c.cx + (c.droit ? dy : dx), y = c.cy + (c.droit ? -dx : dy);
    const zoomPage = 1 + 0.018 * borner((t - a.debut) / 3);
    const rx = (x - a.cx) * zoomPage, ry = (y - a.cy) * zoomPage;
    x = a.cx + rx * Math.cos(a.angle) - ry * Math.sin(a.angle);
    y = a.cy + rx * Math.sin(a.angle) + ry * Math.cos(a.angle);
    const rayon = (v.r * c.px) / 100;
    const total = (Math.hypot(L, H) * 1.15) / Math.max(4, rayon);
    // La lettre a couvert l'écran : la page suivante y est déjà, avec son premier mot. Jamais d'écran nu.
    if (q >= 0.55) return dessinerPage(ctx, b, style, t, L, H, false, false, true);
    const z = q / 0.55;
    const k = total ** (z * z * (2 - z));
    ctx.fillStyle = a.palette.fond;
    ctx.fillRect(0, 0, L, H);
    const centre = sortie4(z * 1.2);
    return dans(() => {
      ctx.translate(melanger(x, L / 2, centre), melanger(y, H / 2, centre));
      ctx.scale(k, k);
      ctx.translate(-x, -y);
      dessinerPage(ctx, a, style, t, L, H, pose && i === 0, true);
    });
  }

  const e = style === 'elegant' ? courber('douce', q) * 0.5 + sortie4(q) * 0.5 : sortie4(q);
  if (suivant.genre === 'fondu') {
    dessinerPage(ctx, b, style, t, L, H, false, false, q > 0.45);
    // L'ancienne page reste par-dessus et s'efface en grandissant.
    return dans(() => {
      ctx.globalAlpha *= 1 - borner(q * 1.7);
      ctx.translate(L / 2, H / 2);
      ctx.scale(1 + 0.1 * q, 1 + 0.1 * q);
      ctx.translate(-L / 2, -H / 2);
      dessinerPage(ctx, a, style, t, L, H, pose && i === 0, true);
    });
  }
  if (suivant.genre === 'rotation') {
    if (!transparent) { ctx.fillStyle = b.palette.fond; ctx.fillRect(0, 0, L, H); }
    for (const [page, angle] of [[a, -e], [b, 1 - e]] as const) {
      dans(() => {
        if (transparent && page === a) ctx.globalAlpha *= 1 - e;
        ctx.translate(0, H);
        ctx.rotate((angle * Math.PI) / 2);
        ctx.translate(0, -H);
        dessinerPage(ctx, page, style, t, L, H, false, page === b, page === b);
      });
    }
    return;
  }
  const [sx, sy] = suivant.genre === 'gauche' ? [L, 0] : [0, H];
  for (const [page, d] of [[a, -e], [b, 1 - e]] as const) {
    dans(() => {
      if (transparent && page === a) ctx.globalAlpha *= 1 - e;
      ctx.translate(sx * d, sy * d);
      dessinerPage(ctx, page, style, t, L, H, false, false, page === b);
    });
  }
}

// Capture d'écran brute vers démonstration : repérer l'action dans l'image (sans données de souris), zoomer
// dessus sans va-et-vient, resserrer les temps morts, poser l'écran dans une carte sur un fond.
// Tout est écrit en calques ordinaires. Guide : docs/ECRAN.md.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, ffmpeg } from '../noyau/processus.ts';
import { dossierDe, ecrireFiche, ecrireJson, ecrireProjet, lireProjet, nouveauMedia } from '../noyau/projet.ts';
import type { Calque, CalqueVideo, Cle } from '../noyau/types.ts';
import { fonte } from '../rendu/polices.ts';
import { avecDossier, enveloppe, extraireWav, ms, ouvrirMedia, PAS, sousDossier } from './commun.ts';
import { ausculter } from './importer.ts';

/** Images regardées par seconde, largeur de travail, côté d'une case et écart de gris qui compte. */
const CADENCE = 10;
const LARGEUR = 960;
const CASE = 8;
const SEUIL = 24;

/** Rectangle en fractions de l'image. */
export interface Rect { x: number; y: number; l: number; h: number }
export interface Action { debut: number; fin: number; boite: Rect; genre: 'local' | 'large' | 'defilement' }
export interface AnalyseEcran {
  source: string; duree: number; largeur: number; hauteur: number;
  actions: Action[];
  /** `fiable` faux : aucun curseur suivi, `positions` est vide et rien n'en est déduit. */
  curseur: { fiable: boolean; positions: { t: number; x: number; y: number }[] };
  clics: { t: number; x: number; y: number }[];
  /** Zones écartées : ce qui clignote (curseur de texte, horloge) et ce qui bouge sans arrêt (vidéo). */
  clignotants: Rect[];
  videos: (Rect & { debut: number; fin: number })[];
  /** Passages où quelque chose bouge à l'écran, et où l'on entend quelque chose. Temps de la source. */
  mouvements: [number, number][];
  sons: [number, number][];
}

/** Boîte en pixels de travail, bornes hautes exclues. */
interface Px { x0: number; y0: number; x1: number; y1: number }
const unir = (a: Px, b: Px): Px => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });

/** Groupes de cases actives voisines (une case de jour au plus). */
function composantes(cases: Uint8Array, nx: number, ny: number): number[][] {
  const vu = new Uint8Array(cases.length), rendu: number[][] = [];
  for (let i = 0; i < cases.length; i++) {
    if (!cases[i] || vu[i]) continue;
    const groupe = [i];
    vu[i] = 1;
    for (let k = 0; k < groupe.length; k++) {
      const cx = groupe[k]! % nx, cy = (groupe[k]! / nx) | 0;
      for (let y = Math.max(0, cy - 2); y <= Math.min(ny - 1, cy + 2); y++) for (let x = Math.max(0, cx - 2); x <= Math.min(nx - 1, cx + 2); x++) {
        const j = y * nx + x;
        if (cases[j] && !vu[j]) { vu[j] = 1; groupe.push(j); }
      }
    }
    rendu.push(groupe);
  }
  return rendu;
}

interface Objet extends Px { /** Le même objet a été retrouvé ailleurs, à l'image d'avant (`vers`) ou d'après. */ suivi?: boolean }

/** Écart moyen entre ce qu'une boîte contient et son pourtour : un objet posé là se détache, un fond non. */
function relief(image: Uint8Array, b: Px, l: number): number {
  const h = image.length / l, bord: number[] = [];
  for (let x = Math.max(0, b.x0 - 2); x < Math.min(l, b.x1 + 2); x++) for (const y of [b.y0 - 2, b.y1 + 1]) if (y >= 0 && y < h) bord.push(image[y * l + x]!);
  for (let y = b.y0; y < b.y1; y++) for (const x of [b.x0 - 2, b.x1 + 1]) if (x >= 0 && x < l) bord.push(image[y * l + x]!);
  const fond = bord.sort((a, b) => a - b)[bord.length >> 1] ?? 0;
  let s = 0;
  for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) s += Math.abs(image[y * l + x]! - fond);
  return s / ((b.x1 - b.x0) * (b.y1 - b.y0));
}

/**
 * Objets qui se sont déplacés entre deux images : ce qui était visible en A avant se retrouve en B après, à
 * l'identique là où les deux endroits ont changé. Rend la position d'arrivée.
 */
function deplaces(avant: Uint8Array, apres: Uint8Array, boites: Objet[], l: number): { de: Objet; vers: Objet }[] {
  const petits = boites.filter((b) => b.x1 - b.x0 >= 5 && b.y1 - b.y0 >= 7 && b.x1 - b.x0 <= 48 && b.y1 - b.y0 <= 48);
  const change = (i: number) => Math.abs(apres[i]! - avant[i]!) > SEUIL;
  const rendu: { de: Objet; vers: Objet }[] = [];
  for (const a of petits) for (const b of petits) {
    const la = a.x1 - a.x0, ha = a.y1 - a.y0;
    if (a === b || Math.abs(la - (b.x1 - b.x0)) > 2 || Math.abs(ha - (b.y1 - b.y0)) > 2) continue;
    let communs = 0, pareils = 0, uns = 0;
    for (let y = 0; y < Math.min(ha, b.y1 - b.y0); y++) for (let x = 0; x < Math.min(la, b.x1 - b.x0); x++) {
      const i = (a.y0 + y) * l + a.x0 + x, j = (b.y0 + y) * l + b.x0 + x;
      const ma = change(i), mb = change(j);
      if (ma || mb) uns++;
      if (!ma || !mb) continue;
      communs++;
      // Tolérance large : à la réduction, un décalage d’un demi-pixel change beaucoup les bords.
      if (Math.abs(avant[i]! - apres[j]!) < 64) pareils++;
    }
    // Sur un fond uni, la place quittée ressemble aussi à la place quittée : l'objet est là où l'image se détache.
    if (communs >= 20 && communs >= 0.6 * uns && pareils >= 0.7 * communs && relief(apres, b, l) > relief(avant, b, l) && relief(avant, a, l) > relief(apres, a, l)) rendu.push({ de: a, vers: b });
  }
  return rendu;
}

interface Modele { l: number; h: number; points: Int32Array; gris: Uint8Array }

/** L'apparence du curseur : les pixels qui se distinguaient du fond là où il est arrivé. */
function modeleDe(avant: Uint8Array, apres: Uint8Array, b: Px, largeur: number): Modele {
  const points: number[] = [], gris: number[] = [];
  const change = (i: number) => Math.abs(apres[i]! - avant[i]!) > SEUIL;
  // Seulement l'intérieur : les pixels du bord sont mêlés au fond, qui n'est pas le même ailleurs.
  for (let y = b.y0 + 1; y < b.y1 - 1; y++) for (let x = b.x0 + 1; x < b.x1 - 1; x++) {
    const i = y * largeur + x;
    if (change(i) && change(i - 1) && change(i + 1) && change(i - largeur) && change(i + largeur)) { points.push((y - b.y0) * largeur + x - b.x0); gris.push(apres[i]!); }
  }
  return { l: b.x1 - b.x0, h: b.y1 - b.y0, points: Int32Array.from(points), gris: Uint8Array.from(gris) };
}

/** Deux apparences du même objet : l'essentiel de leurs points, de même gris. */
function ressemble(a: Modele, b: Modele, largeur: number): boolean {
  const gris = new Map([...a.points].map((p, k) => [p, a.gris[k]!]));
  let communs = 0;
  for (let k = 0; k < b.points.length; k++) {
    const v = gris.get(b.points[k]!);
    if (v !== undefined && Math.abs(v - b.gris[k]!) < 48) communs++;
  }
  return communs >= 0.7 * Math.max(a.points.length, b.points.length);
}

/** Où est le curseur : toujours au même endroit, ou là où l'image vient de changer ; null s'il ne s'y voit pas. */
function retrouver(image: Uint8Array, m: Modele, l: number, h: number, grille: Uint8Array, nx: number, ici: { x: number; y: number } | null): { x: number; y: number } | null {
  const permis = Math.floor(m.points.length * 0.15);
  let mieux: { x: number; y: number } | null = null, score = 18 * m.points.length;
  const essayer = (x: number, y: number) => {
    const o = y * l + x;
    let faux = 0, somme = 0;
    for (let k = 0; k < m.points.length && faux <= permis && somme < score; k++) {
      const d = Math.abs(image[o + m.points[k]!]! - m.gris[k]!);
      if (d > 48) faux++;
      somme += d;
    }
    if (faux <= permis && somme < score) { score = somme; mieux = { x, y }; }
  };
  if (ici) {
    essayer(ici.x, ici.y);
    // Encore ressemblant : il n'a pas bougé. Chercher mieux ailleurs le ferait sauter sur une lettre.
    if (score < 14 * m.points.length) return ici;
  }
  const vus = new Set<number>();
  for (let c = 0; c < grille.length; c++) {
    if (!grille[c]) continue;
    const gx = (c % nx) * CASE, gy = ((c / nx) | 0) * CASE;
    for (let y = Math.max(0, gy - m.h + 1); y < Math.min(h - m.h + 1, gy + CASE); y++) {
      for (let x = Math.max(0, gx - m.l + 1); x < Math.min(l - m.l + 1, gx + CASE); x++) {
        if (vus.has(y * l + x)) continue;
        vus.add(y * l + x);
        essayer(x, y);
      }
    }
  }
  return mieux;
}

/** Le contenu de la boîte a glissé verticalement : le profil des lignes se retrouve décalé. */
function defile(avant: Uint8Array, apres: Uint8Array, b: Px, l: number): boolean {
  const h = b.y1 - b.y0, pa = new Float64Array(h), pb = new Float64Array(h);
  for (let y = 0; y < h; y++) {
    for (let x = b.x0; x < b.x1; x++) { const i = (b.y0 + y) * l + x; pa[y]! += avant[i]!; pb[y]! += apres[i]!; }
    pa[y]! /= b.x1 - b.x0;
    pb[y]! /= b.x1 - b.x0;
  }
  const ecart = (d: number) => {
    let s = 0, n = 0;
    for (let y = Math.max(0, d); y < Math.min(h, h + d); y++, n++) s += Math.abs(pb[y]! - pa[y - d]!);
    return s / n;
  };
  const fixe = ecart(0);
  if (fixe < 1.5) return false;
  for (let d = 2; d <= Math.min(150, h * 0.6); d++) if (ecart(d) < 0.3 * fixe || ecart(-d) < 0.3 * fixe) return true;
  return false;
}

/** Images grises de la source à cadence fixe. */
async function* images(fichier: string, l: number, h: number): AsyncGenerator<Uint8Array> {
  const p = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', fichier, '-map', '0:v:0',
    '-vf', `fps=${CADENCE}:start_time=0,scale=${l}:${h}:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let erreurs = '';
  p.stderr.on('data', (d: Buffer) => { erreurs = (erreurs + d).slice(-2000); });
  const fin = once(p, 'close');
  const taille = l * h;
  let image = new Uint8Array(taille), rempli = 0;
  try {
    for await (const bloc of p.stdout as AsyncIterable<Buffer>) {
      for (let i = 0; i < bloc.length;) {
        const n = Math.min(taille - rempli, bloc.length - i);
        image.set(bloc.subarray(i, i + n), rempli);
        rempli += n; i += n;
        if (rempli === taille) { yield image; image = new Uint8Array(taille); rempli = 0; }
      }
    }
    const [code] = (await fin) as [number];
    if (code !== 0) throw new ErreurRude(`Lecture de la vidéo impossible : ${erreurs.trim()}`);
  } finally {
    p.kill();
  }
}

/** Intervalles où `actif` est vrai, ceux séparés de moins de `jour` secondes réunis. */
function intervalles(actif: ArrayLike<number | boolean>, pas: number, jour: number): [number, number][] {
  const rendu: [number, number][] = [];
  for (let i = 0; i < actif.length; i++) {
    if (!actif[i]) continue;
    const u = rendu.at(-1);
    if (u && i * pas - u[1] <= jour) u[1] = (i + 1) * pas;
    else rendu.push([i * pas, (i + 1) * pas]);
  }
  return rendu.map(([a, b]) => [ms(a), ms(b)]);
}

/** Où l'on entend quelque chose : nettement au-dessus du fond, sur au moins 0,15 s. */
async function sonsDe(fichier: string): Promise<[number, number][]> {
  return avecDossier(async (d) => {
    const env = enveloppe(await extraireWav(fichier, join(d, 'son.wav'), 16000));
    if (!env.length) return [];
    const tries = [...env].sort((a, b) => a - b);
    const seuil = Math.max(-45, Math.min(-25, tries[Math.floor(env.length * 0.15)]! + 12));
    return intervalles(env.map((v) => (v > seuil ? 1 : 0)), PAS, 0.4).filter(([a, b]) => b - a >= 0.15);
  });
}

export async function analyserEcran(fichier: string, source: string): Promise<AnalyseEcran> {
  const sonde = await ausculter(fichier);
  if (!sonde.video) throw new ErreurRude(`Pas d’image dans ${source}`, 'monter-ecran attend une capture d’écran filmée');
  const largeur = sonde.video.width!, hauteur = sonde.video.height!;
  const l = LARGEUR, h = 2 * Math.round((LARGEUR * hauteur) / largeur / 2);
  const nx = Math.ceil(l / CASE), ny = Math.ceil(h / CASE), total = nx * ny;

  // Première passe : les cases qui changent, les objets qui se déplacent, les défilements.
  const grilles: Uint8Array[] = [], boitesCases: (Px | undefined)[][] = [], glisse: boolean[] = [];
  const candidats: { i: number; de: Objet; vers: Objet; modele: Modele }[] = [];
  let avant: Uint8Array | undefined;
  for await (const image of images(fichier, l, h)) {
    const grille = new Uint8Array(total), boites: (Px | undefined)[] = new Array(total);
    const compte = new Uint16Array(total);
    if (avant) {
      for (let y = 0; y < h; y++) for (let x = 0; x < l; x++) {
        if (Math.abs(image[y * l + x]! - avant[y * l + x]!) <= SEUIL) continue;
        const c = ((y / CASE) | 0) * nx + ((x / CASE) | 0);
        compte[c]!++;
        const b = boites[c];
        if (!b) boites[c] = { x0: x, y0: y, x1: x + 1, y1: y + 1 };
        else { b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x + 1); b.y1 = y + 1; }
      }
      for (let c = 0; c < total; c++) if (compte[c]! >= 3) grille[c] = 1;
    }
    const groupes = composantes(grille, nx, ny).map((g) => g.reduce<Px>((u, c) => unir(u, boites[c]!), boites[g[0]!]!));
    const i = grilles.length;
    for (const d of avant ? deplaces(avant, image, groupes, l) : []) candidats.push({ i, ...d, modele: modeleDe(avant!, image, d.vers, l) });
    const grand = groupes.find((g) => (g.x1 - g.x0) * (g.y1 - g.y0) > 0.15 * l * h);
    glisse.push(!!avant && !!grand && defile(avant, image, grand, l));
    grilles.push(grille);
    boitesCases.push(boites);
    avant = image;
  }
  const n = grilles.length;
  if (n < 2) throw new ErreurRude(`Capture trop courte : ${source}`);

  // Le curseur : le plus fréquent des objets déplacés, à condition qu'il ait vraiment parcouru l'écran.
  const taille = (o: Px) => [o.x1 - o.x0, o.y1 - o.y0] as const;
  const proche = (a: Px, b: Px) => Math.abs(taille(a)[0] - taille(b)[0]) <= 3 && Math.abs(taille(a)[1] - taille(b)[1]) <= 3;
  const modele = candidats.map((c) => ({ c, n: candidats.filter((d) => proche(c.vers, d.vers)).length })).sort((a, b) => b.n - a.n)[0]?.c.vers;
  let vus = modele ? candidats.filter((c) => proche(c.vers, modele)) : [];
  const chemin = vus.reduce((s, c) => s + Math.hypot(c.vers.x0 - c.de.x0, c.vers.y0 - c.de.y0), 0);
  const etalement = (v: number[]) => (v.length ? Math.max(...v) - Math.min(...v) : 0);
  const fiable = vus.length >= 5 && chemin > 0.25 * l && etalement(vus.map((c) => c.vers.y0)) > 0.06 * h && etalement(vus.map((c) => c.vers.x0)) > 0.1 * l;
  if (!fiable) vus = [];
  // Son apparence la plus complète sert à le retrouver sur chaque image, arrêts et fins de course compris.
  const apparence = vus.filter((c) => c.modele.points.length >= 12).map((c) => ({ m: c.modele, n: vus.filter((d) => ressemble(c.modele, d.modele, l)).length }))
    .sort((a, b) => b.n - a.n || b.m.points.length - a.m.points.length)[0]?.m;
  const positions: { i: number; x: number; y: number }[] = [];
  /** Cases que le curseur quitte ou occupe quand il bouge : ce n'est pas de l'action. */
  const curseur = Array.from({ length: n }, () => new Set<number>());
  if (apparence) {
    const couvrir = (i: number, p: { x: number; y: number }) => {
      for (let cy = Math.max(0, ((p.y - 3) / CASE) | 0); cy <= Math.min(ny - 1, ((p.y + apparence.h + 3) / CASE) | 0); cy++) {
        for (let cx = Math.max(0, ((p.x - 3) / CASE) | 0); cx <= Math.min(nx - 1, ((p.x + apparence.l + 3) / CASE) | 0); cx++) curseur[i]!.add(cy * nx + cx);
      }
    };
    // Les déplacements déjà reconnus disent aussi d'où il vient, la toute première fois comprise.
    for (const c of vus) for (const b of [c.de, c.vers]) couvrir(c.i, { x: b.x0, y: b.y0 });
    let i = 0;
    let ici: { x: number; y: number } | null = null;
    for await (const image of images(fichier, l, h)) {
      const vu: { x: number; y: number } | null = retrouver(image, apparence, l, h, grilles[i]!, nx, ici);
      if (vu && (!ici || vu.x !== ici.x || vu.y !== ici.y)) {
        if (ici) couvrir(i, ici);
        couvrir(i, vu);
        positions.push({ i, ...vu });
        ici = vu;
      }
      i++;
    }
  }

  // Ce qui bouge sans arrêt (vidéo, animation) : active plus d'une image sur deux pendant 4 s, hors défilement.
  const video = grilles.map(() => new Uint8Array(total));
  const fenetre = Math.min(40, n - 1);
  const somme = new Uint16Array(total);
  const compte = (i: number, signe: number) => { if (!glisse[i]) for (let c = 0; c < total; c++) somme[c]! += signe * grilles[i]![c]!; };
  for (let i = 0; i < n; i++) {
    compte(i, 1);
    if (i >= fenetre) compte(i - fenetre, -1);
    if (i >= fenetre - 1 && fenetre >= 20) {
      for (let c = 0; c < total; c++) if (somme[c]! >= 0.25 * fenetre) for (let k = i - fenetre + 1; k <= i; k++) video[k]![c] = 1;
    }
  }
  // Seules les grandes zones comptent (un indicateur isolé reste de l'action), prises en rectangle : une vidéo en est un.
  for (let i = 0; i < n; i++) {
    const pleine = new Uint8Array(total);
    for (const g of composantes(video[i]!, nx, ny)) {
      if (g.length < 40) continue;
      const xs = g.map((c) => c % nx), ys = g.map((c) => (c / nx) | 0);
      for (let y = Math.max(0, Math.min(...ys) - 1); y <= Math.min(ny - 1, Math.max(...ys) + 1); y++) {
        for (let x = Math.max(0, Math.min(...xs) - 1); x <= Math.min(nx - 1, Math.max(...xs) + 1); x++) pleine[y * nx + x] = 1;
      }
    }
    video[i] = pleine;
  }

  // Ce qui clignote : une case qui change souvent, par petites touches, longtemps au même endroit.
  const episodes: number[][] = Array.from({ length: total }, () => []);
  for (let i = 1; i < n; i++) {
    for (const g of composantes(grilles[i]!, nx, ny)) {
      if (g.length > 12) continue;
      for (const c of g) if (!video[i]![c] && !curseur[i]!.has(c)) episodes[c]!.push(i);
    }
  }
  const clignote = new Uint8Array(total);
  for (let c = 0; c < total; c++) {
    // Écarts réguliers : un curseur de texte ou une horloge battent la mesure, la frappe non.
    const e = episodes[c]!;
    let suite = 1;
    for (let k = 2; k < e.length && !clignote[c]; k++) {
      const a = e[k - 1]! - e[k - 2]!, b = e[k]! - e[k - 1]!;
      suite = Math.abs(a - b) <= 1 && a >= 3 ? suite + 1 : 1;
      if (suite >= 3) clignote[c] = 1;
    }
  }

  // Seconde passe : les boîtes qui restent, image par image.
  const surface = (p: Px) => (p.x1 - p.x0) * (p.y1 - p.y0);
  const vives: { i: number; p: Px; genre: Action['genre'] }[] = [];
  const bouge = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    const reste = new Uint8Array(total);
    for (let c = 0; c < total; c++) if (grilles[i]![c] && !clignote[c]) reste[c] = 1;
    let u: Px | undefined, cases = 0;
    for (const g of composantes(reste, nx, ny)) {
      // Une touche minuscule et sans suite (le chiffre d'une horloge) n'est ni une action ni de la vie à l'écran.
      if (g.length < 4 && !g.some((c) => [-3, -2, -1, 1, 2, 3].some((d) => grilles[i + d]?.[c]))) continue;
      bouge[i] = 1;
      for (const c of g) {
        if (video[i]![c] || curseur[i]!.has(c)) continue;
        cases++;
        u = u ? unir(u, boitesCases[i]![c]!) : { ...boitesCases[i]![c]! };
      }
    }
    if (!u) continue;
    const genre = glisse[i] ? 'defilement' : surface(u) > 0.3 * l * h && cases > 0.08 * total ? 'large' : 'local';
    vives.push({ i, p: u, genre });
  }

  const rect = (p: Px): Rect => ({ x: ms(p.x0 / l), y: ms(p.y0 / h), l: ms((p.x1 - p.x0) / l), h: ms((p.y1 - p.y0) / h) });
  // Des changements rapprochés dans le temps et dans l'espace font une action.
  const actions: (Action & { p: Px })[] = [];
  for (const v of vives) {
    const t = v.i / CADENCE, u = actions.at(-1);
    const ensemble = u && unir(u.p, v.p);
    if (u && t - u.fin <= 1.2 && v.genre === u.genre && (v.genre !== 'local' || (ensemble!.x1 - ensemble!.x0 <= 0.3 * l && ensemble!.y1 - ensemble!.y0 <= 0.3 * h))) {
      u.fin = ms(t);
      u.p = ensemble!;
      u.boite = rect(ensemble!);
    } else actions.push({ debut: ms(t), fin: ms(t), p: v.p, boite: rect(v.p), genre: v.genre });
  }

  // Clic : le curseur s'arrête, et juste après quelque chose change sous lui.
  const clics: AnalyseEcran['clics'] = [];
  positions.forEach((p, k) => {
    const repart = positions[k + 1]?.i ?? n;
    if (repart - p.i < 4 || k === 0) return;
    // Il doit être posé avant le changement et le rester après : un survol change pendant qu'on passe.
    const v = vives.find((v) => v.i > p.i + 1 && v.i <= Math.min(p.i + 15, repart - 4) &&
      Math.hypot(Math.max(v.p.x0 - p.x, 0, p.x - v.p.x1), Math.max(v.p.y0 - p.y, 0, p.y - v.p.y1)) < 0.025 * l);
    if (v) clics.push({ t: ms(v.i / CADENCE), x: ms(p.x / l), y: ms(p.y / h) });
  });

  const zones = (masque: Uint8Array) => composantes(masque, nx, ny).map((g) => g.reduce<Px>((u, c) => {
    const x = (c % nx) * CASE, y = ((c / nx) | 0) * CASE;
    return unir(u, { x0: x, y0: y, x1: Math.min(l, x + CASE), y1: Math.min(h, y + CASE) });
  }, { x0: l, y0: h, x1: 0, y1: 0 }));
  const toutes = new Uint8Array(total);
  let premiere = n, derniere = 0;
  for (let i = 0; i < n; i++) for (let c = 0; c < total; c++) if (video[i]![c]) { toutes[c] = 1; premiere = Math.min(premiere, i); derniere = i; }

  return {
    source, duree: ms(sonde.duree), largeur, hauteur,
    actions: actions.map(({ p: _, ...a }) => a),
    curseur: { fiable, positions: positions.map((p) => ({ t: ms(p.i / CADENCE), x: ms(p.x / l), y: ms(p.y / h) })) },
    clics,
    clignotants: zones(clignote).map(rect),
    videos: zones(toutes).map((z) => ({ ...rect(z), debut: ms(premiere / CADENCE), fin: ms((derniere + 1) / CADENCE) })),
    mouvements: intervalles(bouge, 1 / CADENCE, 0.3),
    sons: sonde.audio ? await sonsDe(fichier) : [],
  };
}

// ---- Temps morts ----

export interface Troncon { de: number; a: number; vitesse: number; debut: number }
export const MORTS = ['couper', 'accelerer', 'garder'] as const;
const RAPIDE = 8;

/** Ce qu'on garde de la source, et où cela tombe dans le montage. Bornes à l'image près. */
export function troncons(a: AnalyseEcran, mode: (typeof MORTS)[number], ips: number): Troncon[] {
  const vivants = [...a.mouvements, ...a.sons].sort((x, y) => x[0] - y[0]);
  const morts: [number, number][] = [];
  let jusque = 0;
  // On garde un peu avant et après : un geste coupé net se voit, et un résultat doit pouvoir être lu.
  for (const [de, fin] of [...vivants, [a.duree, a.duree] as const]) {
    const dernier = de >= a.duree;
    // Au début on laisse voir l'écran ; à la fin, le temps de lire le résultat. Rien nulle part : rien à couper.
    const x = jusque ? jusque + (dernier ? 1.5 : 0.8) : 0, y = dernier ? (jusque ? de : 0) : jusque ? de - 0.4 : de - 1.2;
    if (mode !== 'garder' && y - x > 0.8) morts.push([x, y]);
    jusque = Math.max(jusque, fin);
  }
  const image = (t: number) => Math.round(t * ips);
  const parts: { de: number; a: number; vitesse: number }[] = [];
  let depuis = 0;
  for (const [x, y] of morts) {
    parts.push({ de: depuis, a: image(x), vitesse: 1 });
    if (mode === 'accelerer') parts.push({ de: image(x), a: image(y), vitesse: RAPIDE });
    depuis = image(y);
  }
  parts.push({ de: depuis, a: image(a.duree), vitesse: 1 });
  let debut = 0;
  return parts.filter((p) => p.a > p.de).map((p) => {
    const duree = Math.max(1, Math.round((p.a - p.de) / p.vitesse));
    const t: Troncon = { de: p.de / ips, a: p.a / ips, vitesse: duree === p.a - p.de ? 1 : (p.a - p.de) / duree, debut: debut / ips };
    debut += duree;
    return t;
  });
}

const dureeDe = (t: Troncon) => (t.a - t.de) / t.vitesse;
/** Instant du montage où tombe l'instant `s` de la source (la coupe la plus proche s'il a été retiré). */
export function auMontage(parts: Troncon[], s: number): number {
  for (const p of parts) if (s < p.a) return p.debut + Math.max(0, s - p.de) / p.vitesse;
  const u = parts.at(-1)!;
  return u.debut + dureeDe(u);
}

// ---- Caméra ----

/** Grossissement `e` de toute la composition et point de la source (cx, cy) amené au centre de la carte. */
export interface Vue { e: number; cx: number; cy: number }
/** Place de la carte dans le cadre, en fractions : centre et taille. */
export interface Carte { x: number; y: number; l: number; h: number }
export interface Mouvement { t: number; duree: number; vue: Vue }
const LARGE: Vue = { e: 1, cx: 0.5, cy: 0.5 };
/** Durée d'un mouvement de caméra, et temps minimal entre deux. */
const GLISSE = 0.8;
const TENUE = 2.5;

const unirRect = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, l: Math.max(a.x + a.l, b.x + b.l) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};
const borne = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Centre du calque et échelle qui réalisent une vue : la carte agrandie ne laisse jamais de vide au bord. */
export function poseDe(v: Vue, c: Carte): { x: number; y: number; echelle: number } {
  const axe = (centre: number, point: number, taille: number) => {
    const t = taille * v.e;
    // Plus petite que le cadre : elle reste à sa place. Sinon elle vise le point, sans découvrir de bord.
    const vise = borne(0.5 - (point - 0.5) * t, 1 - t / 2, t / 2);
    const part = borne((t - taille) / Math.max(1e-6, 1 - taille), 0, 1);
    return t >= 1 ? vise : centre + (0.5 - (point - 0.5) * t - centre) * part;
  };
  return { x: axe(c.x, v.cx, c.l), y: axe(c.y, v.cy, c.h), echelle: v.e };
}

/** Partie de la source visible dans le cadre. */
export function visible(v: Vue, c: Carte): Rect {
  const p = poseDe(v, c), l = c.l * v.e, h = c.h * v.e;
  const x0 = borne((0 - (p.x - l / 2)) / l, 0, 1), x1 = borne((1 - (p.x - l / 2)) / l, 0, 1);
  const y0 = borne((0 - (p.y - h / 2)) / h, 0, 1), y1 = borne((1 - (p.y - h / 2)) / h, 0, 1);
  return { x: x0, y: y0, l: x1 - x0, h: y1 - y0 };
}

/** La vue la plus serrée qui montre toute la boîte avec de l'air autour ; la vue large si le gain est trop faible. */
export function viser(b: Rect, c: Carte, maxi: number): Vue {
  const e = Math.min(maxi, 1 / (c.l * (b.l + 0.08)), 1 / (c.h * (b.h + 0.08)));
  return e < Math.min(1.25, maxi) || e <= 1 ? LARGE : { e: ms(e), cx: ms(b.x + b.l / 2), cy: ms(b.y + b.h / 2) };
}

const contient = (v: Rect, b: Rect) => b.x >= v.x - 0.005 && b.y >= v.y - 0.005 && b.x + b.l <= v.x + v.l + 0.005 && b.y + b.h <= v.y + v.h + 0.005;

/**
 * Les mouvements de caméra, en temps du montage. La vue ne bouge que si l'action sort du champ, reste au moins
 * `TENUE`, et deux endroits visités tour à tour sont cadrés ensemble au lieu de faire la navette.
 */
export function camera(actions: Action[], carte: Carte, maxi: number, fin: number): Mouvement[] {
  const plans: { t: number; boite: Rect | null; dernier: number; vue: Vue }[] = [{ t: 0, boite: null, dernier: 0, vue: LARGE }];
  // Un changement minuscule et unique ne mérite pas un déplacement.
  const utiles = actions.filter((a) => a.genre !== 'local' || a.fin > a.debut || a.boite.l * a.boite.h > 0.0008);
  for (const a of utiles) {
    const boite = a.genre === 'local' ? a.boite : null;
    // L'écran entier se voit un instant avant le premier zoom.
    const t = Math.max(0.6, a.debut - 0.5);
    let u = plans.at(-1)!;
    // Après un long calme, on revient d'abord en vue large.
    if (u.boite && a.debut - u.dernier > 4) plans.push((u = { t: u.dernier + 2, boite: null, dernier: u.dernier + 2, vue: LARGE }));
    const avant = plans.at(-2);
    if (boite && u.boite && contient(visible(u.vue, carte), boite)) {
      u.boite = unirRect(u.boite, boite);
    } else if (!boite && !u.boite) {
      // déjà large
    } else if (avant && u.boite && t - u.t < TENUE) {
      // Trop tôt pour repartir : le plan précédent est refait pour contenir les deux.
      const ensemble = boite && u.boite ? unirRect(u.boite, boite) : null;
      u.boite = ensemble;
      u.vue = ensemble ? viser(ensemble, carte, maxi) : LARGE;
    } else if (avant?.boite && u.boite && boite && t - u.t < 6 && contient(visible(avant.vue, carte), boite)) {
      // Retour là d'où l'on vient : les deux ensemble.
      const ensemble = unirRect(unirRect(avant.boite, u.boite), boite);
      plans.pop();
      Object.assign(avant, { boite: ensemble, vue: viser(ensemble, carte, maxi) });
    } else {
      plans.push((u = { t, boite, dernier: a.fin, vue: boite ? viser(boite, carte, maxi) : LARGE }));
    }
    const courant = plans.at(-1)!;
    courant.dernier = Math.max(courant.dernier, a.fin);
  }
  const u = plans.at(-1)!;
  if (u.boite) plans.push({ t: Math.max(u.t + GLISSE, Math.min(u.dernier + 2, fin - 1.3)), boite: null, dernier: fin, vue: LARGE });

  const rendu: Mouvement[] = [];
  let vue = LARGE;
  for (const p of plans) {
    if (Math.abs(p.vue.e - vue.e) < 0.08 && Math.hypot(p.vue.cx - vue.cx, p.vue.cy - vue.cy) < 0.04) continue;
    const t = Math.max(p.t, rendu.length ? rendu.at(-1)!.t + rendu.at(-1)!.duree : 0);
    const duree = Math.min(GLISSE, fin - t);
    if (duree <= 0.2) continue;
    rendu.push({ t: ms(t), duree: ms(duree), vue: p.vue });
    vue = p.vue;
  }
  return rendu;
}

// ---- Montage ----

export interface OptionsEcran {
  source: string; visage?: string; zoom?: number; tempsMorts?: string; ondes?: boolean; fond?: string;
}

const micro = (t: number) => Math.round(t * 1e6) / 1e6;

/** Taille de la carte : l'écran entier, le plus grand possible avec ses marges. */
export function placer(source: { largeur: number; hauteur: number }, cadre: { largeur: number; hauteur: number }, visage: boolean): Carte {
  const vertical = cadre.hauteur > cadre.largeur * 1.15, carre = !vertical && cadre.largeur < cadre.hauteur * 1.15;
  const lMax = vertical ? 0.94 : 0.9, hMax = vertical ? 0.56 : visage && carre ? 0.62 : 0.84;
  const k = Math.min((lMax * cadre.largeur) / source.largeur, (hMax * cadre.hauteur) / source.hauteur);
  return { x: 0.5, y: vertical ? (visage ? 0.4 : 0.46) : carre && visage ? 0.4 : 0.5, l: (k * source.largeur) / cadre.largeur, h: (k * source.hauteur) / cadre.hauteur };
}

/** Clés d'un calque qui commence à `debut` et dure `duree` : la pose aux bornes et à chaque clé du montage. */
function cles(trajet: { t: number; v: number }[], debut: number, duree: number): Cle[] {
  const a = (t: number): number => {
    const k = trajet.findIndex((c) => c.t > t);
    if (k === 0) return trajet[0]!.v;
    if (k < 0) return trajet.at(-1)!.v;
    const p = trajet[k - 1]!, q = trajet[k]!;
    const u = (t - p.t) / (q.t - p.t), s = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
    return p.v + (q.v - p.v) * s;
  };
  const dedans = trajet.filter((c) => c.t > debut + 1e-3 && c.t < debut + duree - 1e-3);
  return [{ t: 0, v: a(debut) }, ...dedans, { t: duree, v: a(debut + duree) }].map((c, i) => ({
    t: micro(i ? (c.t === duree ? duree : c.t - debut) : 0), v: Math.round(c.v * 1e5) / 1e5, ...(i ? { courbe: 'douce' as const } : {}),
  }));
}

/** Une coupe au milieu d'un mouvement en romprait la courbe : le mouvement passe entièrement d'un côté. */
export function ecarter(mouvements: Mouvement[], coupes: number[]): Mouvement[] {
  let libre = 0;
  return mouvements.map((m) => {
    let t = Math.max(m.t, libre);
    const c = coupes.find((c) => c > t + 1e-3 && c < t + m.duree - 1e-3);
    if (c !== undefined) t = c - m.duree >= libre && c - t < m.duree / 2 ? c - m.duree : c;
    libre = t + m.duree;
    return { ...m, t: ms(t) };
  });
}

/** Ombre portée de la carte, dans une image de la taille du cadre : elle suit la caméra comme la vidéo. */
async function ombre(projet: string, carte: Carte, W: number, H: number, rayon: number): Promise<string> {
  // Relancé avec la même carte, on reprend la même image au lieu d'en empiler une nouvelle.
  const base = `ecran-ombre-${W}x${H}-${Math.round(carte.l * W)}x${Math.round(carte.h * H)}`;
  if (existsSync(join(dossierDe(projet), 'medias', `${base}.png`))) return `medias/${base}.png`;
  // Deux fois le cadre : agrandie par la caméra, elle reste douce sans se pixelliser.
  const toile = createCanvas(2 * W, 2 * H), x = toile.getContext('2d');
  x.scale(2, 2);
  const l = carte.l * W, h = carte.h * H, petit = Math.min(W, H);
  x.shadowColor = 'rgba(0,0,0,0.5)';
  // L'ombre ignore la mise à l'échelle de la toile.
  x.shadowBlur = 0.1 * petit;
  x.shadowOffsetY = 0.032 * petit;
  x.fillStyle = '#000';
  x.beginPath();
  x.roundRect((W - l) / 2, (H - h) / 2, l, h, rayon);
  x.fill();
  // Seule l'ombre reste : la carte noire déborderait d'un liseré sous la vidéo.
  x.shadowColor = 'transparent';
  x.globalCompositeOperation = 'destination-out';
  x.beginPath();
  x.roundRect((W - l) / 2 + 1, (H - h) / 2 + 1, l - 2, h - 2, rayon);
  x.fill();
  const { chemin, relatif } = nouveauMedia(projet, base, 'png');
  writeFileSync(chemin, await toile.encode('png'));
  ecrireFiche(chemin, { fichier: relatif, outil: 'monter-ecran', cree: new Date().toISOString(), largeur: 2 * W, hauteur: 2 * H, demande: { carte } });
  return relatif;
}

/** Vignettes des actions, avec ce qui a été repéré : à regarder avant de faire confiance aux zooms. */
async function planche(fichier: string, a: AnalyseEcran, sortie: string): Promise<void> {
  const instants = a.actions.length ? a.actions : [{ debut: a.duree / 2, fin: a.duree / 2, boite: null, genre: 'local' as const }];
  const pas = Math.max(1, instants.length / 16);
  const montres = Array.from({ length: Math.min(16, instants.length) }, (_, i) => instants[Math.floor(i * pas)]!);
  const L = 480, H = Math.round((L * a.hauteur) / a.largeur), colonnes = Math.min(4, montres.length);
  const toile = createCanvas(colonnes * L, Math.ceil(montres.length / colonnes) * (H + 30)), x = toile.getContext('2d');
  x.fillStyle = '#111';
  x.fillRect(0, 0, toile.width, toile.height);
  x.font = fonte(600, 18);
  await avecDossier(async (d) => {
    for (const [i, m] of montres.entries()) {
      const vue = join(d, `${i}.png`), t = Math.min(a.duree - 0.1, m.fin + 0.05);
      await ffmpeg(['-ss', String(t), '-i', fichier, '-frames:v', '1', '-vf', `scale=${L}:${H}`, vue]);
      const px = (i % colonnes) * L, py = Math.floor(i / colonnes) * (H + 30);
      x.drawImage(await loadImage(vue), px, py + 30, L, H);
      x.fillStyle = '#fff';
      x.fillText(`${m.debut.toFixed(1)}–${m.fin.toFixed(1)} s · ${m.genre}`, px + 8, py + 22);
      const cadre = (r: Rect, couleur: string) => { x.strokeStyle = couleur; x.lineWidth = 3; x.strokeRect(px + r.x * L, py + 30 + r.y * H, r.l * L, r.h * H); };
      for (const r of a.clignotants) cadre(r, '#888');
      for (const r of a.videos) if (t >= r.debut && t <= r.fin) cadre(r, '#f44');
      if (m.boite) cadre(m.boite, '#2e6');
      const c = a.curseur.positions.filter((p) => p.t <= t).at(-1);
      if (c) { x.strokeStyle = '#fc0'; x.beginPath(); x.arc(px + c.x * L, py + 30 + c.y * H, 12, 0, 2 * Math.PI); x.stroke(); }
    }
  });
  writeFileSync(sortie, await toile.encode('jpeg', 85));
}

export async function monterEcran(nom: string, options: OptionsEcran) {
  const mode = (options.tempsMorts ?? 'couper') as (typeof MORTS)[number];
  if (!MORTS.includes(mode)) throw new ErreurRude(`--temps-morts : ${MORTS.join(', ')}`);
  if (options.zoom !== undefined && !(options.zoom >= 1 && options.zoom <= 4)) throw new ErreurRude('--zoom : de 1 (aucun zoom) à 4');
  const fonds = (options.fond ?? '#1e2a4a,#4a2d6b').split(',').map((c) => c.trim()).filter(Boolean);
  if (!fonds.length) throw new ErreurRude('--fond : une couleur, ou deux séparées par une virgule');
  const media = ouvrirMedia(nom, options.source);
  const visage = options.visage ? ouvrirMedia(nom, options.visage) : null;
  const sondeVisage = visage && (await ausculter(visage.chemin));
  if (visage && !sondeVisage!.video) throw new ErreurRude(`Pas d’image dans ${options.visage}`, '--visage attend une vidéo de la caméra');

  dire(`${media.racine} : repérage de l’action…`);
  const analyse = await analyserEcran(media.chemin, media.relatif);
  const dossier = sousDossier(nom, 'analyses');
  const fichierAnalyse = join(dossier, `${media.racine}.ecran.json`), image = join(dossier, `${media.racine}.ecran.jpg`);
  ecrireJson(fichierAnalyse, analyse);
  await planche(media.chemin, analyse, image);

  const sonde = await ausculter(media.chemin);
  // Le son vient de la capture ; à défaut, de la caméra.
  const sonVisage = !!sondeVisage?.audio && !analyse.sons.length;
  if (sonVisage) analyse.sons = await sonsDe(visage!.chemin);

  const format = lireProjet(nom).format;
  const { largeur: W, hauteur: H, ips } = format;
  const petit = Math.min(W, H);
  const parts = troncons(analyse, mode, ips);
  const total = auMontage(parts, analyse.duree);
  const carte = placer(analyse, { largeur: W, hauteur: H }, !!visage);
  const maxi = options.zoom ?? (H > W * 1.15 ? 2.8 : W > H * 1.15 ? 2 : 2.4);
  const actions = analyse.actions.flatMap((a) => {
    // Ce qui n'a pas été gardé tel quel (accéléré ou coupé) n'attire pas la caméra.
    if (!parts.some((p) => p.vitesse === 1 && a.fin >= p.de && a.debut <= p.a)) return [];
    return [{ ...a, debut: auMontage(parts, a.debut), fin: auMontage(parts, a.fin) }];
  });
  const mouvements = ecarter(camera(actions, carte, maxi, total), parts.slice(1).map((p) => p.debut));

  // Le trajet de la caméra sur tout le montage : x, y et echelle du centre de la carte.
  const trajet = { x: [{ t: 0, v: carte.x }], y: [{ t: 0, v: carte.y }], echelle: [{ t: 0, v: 1 }] };
  for (const m of mouvements) {
    const p = poseDe(m.vue, carte);
    for (const k of ['x', 'y', 'echelle'] as const) {
      trajet[k].push({ t: m.t, v: trajet[k].at(-1)!.v }, { t: ms(m.t + m.duree), v: p[k] });
    }
  }
  const camDe = (debut: number, duree: number) => ({ x: cles(trajet.x, debut, duree), y: cles(trajet.y, debut, duree), echelle: cles(trajet.echelle, debut, duree) });

  const projet = lireProjet(nom);
  const prefixe = `ec_${media.racine}_`;
  projet.calques = projet.calques.filter((c) => !c.id.startsWith(prefixe));
  projet.sons = projet.sons.filter((s) => !s.id.startsWith(prefixe));
  const calques: Calque[] = [];
  const duree = micro(Math.round(total * ips) / ips);
  const arrondi = 0.018;
  calques.push({
    id: `${prefixe}fond`, type: 'forme', forme: 'rectangle', debut: 0, duree, largeur: 1, hauteur: 1,
    ...(fonds.length > 1 ? { degrade: { angle: 60, couleurs: fonds } } : { couleur: fonds[0]! }),
  });
  calques.push({
    id: `${prefixe}ombre`, type: 'image', source: await ombre(nom, carte, W, H, arrondi * petit), debut: 0, duree,
    x: carte.x, y: carte.y, ...(mouvements.length ? { cles: camDe(0, duree) } : {}),
  });
  const parle = analyse.sons.length > 0;
  parts.forEach((p, i) => {
    const d = micro(Math.round(dureeDe(p) * ips) / ips);
    const debut = micro(p.debut);
    const commun = { debut, duree: d, depart: Math.floor(p.de * 1e4) / 1e4, ...(p.vitesse === 1 ? {} : { vitesse: micro(p.vitesse) }) };
    // Un passage accéléré est silencieux par définition : pas de son étiré.
    const son = p.vitesse === 1 && (sonVisage ? !!visage : !!sonde.audio);
    calques.push({
      id: `${prefixe}${String(i + 1).padStart(3, '0')}`, type: 'video', source: media.relatif, ...commun,
      x: carte.x, y: carte.y, largeur: micro(carte.l), hauteur: micro(carte.h), arrondi,
      ...(mouvements.length ? { cles: camDe(debut, d) } : {}),
      ...(son && !sonVisage ? { gain: 0, ...(parle ? { parle: true } : {}) } : {}),
    });
  });

  // Onde à chaque clic, à l'endroit où il tombe une fois la caméra posée.
  if (options.ondes) {
    analyse.clics.forEach((c, i) => {
      if (!parts.some((p) => p.vitesse === 1 && c.t >= p.de && c.t < p.a)) return;
      const t = micro(Math.max(0, auMontage(parts, c.t) - 0.1));
      const d = micro(Math.min(0.55, duree - t));
      if (d < 0.2) return;
      const cam = camDe(t, d);
      const la = (k: 'x' | 'y' | 'echelle', fin: boolean) => cam[k].at(fin ? -1 : 0)!.v;
      const point = (fin: boolean) => ({ x: la('x', fin) + (c.x - 0.5) * carte.l * la('echelle', fin), y: la('y', fin) + (c.y - 0.5) * carte.h * la('echelle', fin) });
      calques.push({
        id: `${prefixe}onde${i + 1}`, type: 'forme', forme: 'ellipse', debut: t, duree: d,
        largeur: micro((0.09 * petit) / W), hauteur: micro((0.09 * petit) / H), couleur: 'rgba(255,190,40,0.28)', contour: { couleur: '#ffbe28', epaisseur: 0.005 },
        cles: {
          x: [{ t: 0, v: ms(point(false).x) }, { t: d, v: ms(point(true).x) }],
          y: [{ t: 0, v: ms(point(false).y) }, { t: d, v: ms(point(true).y) }],
          echelle: [{ t: 0, v: 0.35 }, { t: d, v: 1.4, courbe: 'sortie' }],
          opacite: [{ t: 0, v: 1 }, { t: micro(d * 0.4), v: 0.9 }, { t: d, v: 0 }],
        },
      });
    });
  }

  if (visage) {
    const vertical = H > W * 1.15, paysage = W > H * 1.15;
    const cote = (vertical ? 0.34 : paysage ? 0.28 : 0.3) * petit;
    const x = vertical || !paysage ? 0.5 : 1 - (0.035 * petit + cote / 2) / W;
    // En vertical, au-dessus des 20 % du bas couverts par l'interface des plateformes.
    const y = vertical ? 0.71 : paysage ? 1 - (0.035 * petit + cote / 2) / H : 1 - (0.03 * petit + cote / 2) / H;
    parts.forEach((p, i) => {
      const d = micro(Math.round(dureeDe(p) * ips) / ips);
      if (p.de >= sondeVisage!.duree) return;
      const son = sonVisage && p.vitesse === 1;
      const calque: CalqueVideo = {
        id: `${prefixe}visage${String(i + 1).padStart(3, '0')}`, type: 'video', source: visage.relatif,
        debut: micro(p.debut), duree: d, depart: Math.floor(p.de * 1e4) / 1e4, ...(p.vitesse === 1 ? {} : { vitesse: micro(p.vitesse) }),
        x: micro(x), y: micro(y), largeur: micro(cote / W), hauteur: micro(cote / H), masque: 'ellipse',
        contour: { couleur: '#ffffff', epaisseur: 0.006 }, ombre: { couleur: 'rgba(0,0,0,0.45)', flou: 0.02, dy: 0.008 },
        ...(son ? { gain: 0, parle: true } : {}),
      };
      calques.push(calque);
    });
  }

  // La démonstration passe au fond : titres et sous-titres déjà posés restent devant.
  projet.calques.unshift(...calques);
  ecrireProjet(projet);
  const avertissements = [
    ...(analyse.actions.length ? [] : ['aucune action repérée : l’écran reste en vue large']),
    ...(options.ondes && !analyse.curseur.fiable ? ['curseur non suivi de façon fiable : aucune onde de clic'] : []),
    ...(projet.duree !== undefined && duree > projet.duree ? [`projet.duree (${projet.duree} s) tronque le montage`] : []),
  ];
  for (const a of avertissements) dire(a);
  return {
    calques: calques.map((c) => c.id), duree, dureeSource: analyse.duree,
    zooms: mouvements.map((m) => ({ t: m.t, zoom: m.vue.e, x: m.vue.cx, y: m.vue.cy })),
    coupes: parts.length - 1, curseur: analyse.curseur.fiable, clics: analyse.clics.length,
    videos: analyse.videos.length, clignotants: analyse.clignotants.length,
    analyse: relative(dossierDe(nom), fichierAnalyse), planche: image,
    ...(avertissements.length ? { avertissements } : {}),
  };
}

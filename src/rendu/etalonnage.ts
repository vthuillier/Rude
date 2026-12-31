// Étalonnage : tous les réglages (et la table .cube fournie) sont fondus en une seule table de couleurs.
// Les vidéos la reçoivent de ffmpeg (lut3d), les images d'ici : même table, même interpolation tétraédrique.
import { readFileSync } from 'node:fs';
import type { SKRSContext2D } from '@napi-rs/canvas';
import { ErreurRude } from '../noyau/erreurs.ts';
import type { Etalonnage } from '../noyau/types.ts';
import { borner, melanger } from './animation.ts';

export interface Lut {
  taille: number;
  /** taille³ triplets, le rouge variant le plus vite (ordre .cube). */
  valeurs: Float32Array;
}

interface Cube extends Lut { min: number[]; max: number[] }

export function lireCube(fichier: string): Cube {
  let taille = 0, min = [0, 0, 0], max = [1, 1, 1];
  const nombres: number[] = [];
  for (const ligne of readFileSync(fichier, 'utf8').split('\n')) {
    const mots = ligne.trim().split(/\s+/);
    const cle = mots[0]!;
    if (!cle || cle.startsWith('#') || cle === 'TITLE') continue;
    if (cle === 'LUT_1D_SIZE') throw new ErreurRude('table .cube à une dimension non prise en charge : il faut LUT_3D_SIZE');
    if (cle === 'LUT_3D_SIZE') taille = Number(mots[1]);
    else if (cle === 'DOMAIN_MIN') min = mots.slice(1).map(Number);
    else if (cle === 'DOMAIN_MAX') max = mots.slice(1).map(Number);
    else if (/^[-+.\d]/.test(cle)) nombres.push(...mots.map(Number));
  }
  if (!Number.isInteger(taille) || taille < 2 || taille > 129 || nombres.length !== taille ** 3 * 3 || !nombres.every(Number.isFinite)) {
    throw new ErreurRude(`table .cube invalide : ${nombres.length} valeurs pour LUT_3D_SIZE ${taille || 'absent'}`);
  }
  return { taille, valeurs: Float32Array.from(nombres), min, max };
}

/** Interpolation tétraédrique ; r, g, b de 0 à 1. */
function lire(lut: Lut, r: number, g: number, b: number, sortie: number[]): void {
  const n = lut.taille - 1, v = lut.valeurs;
  const pr = r * n, pg = g * n, pb = b * n;
  const ir = Math.min(n - 1, pr | 0), ig = Math.min(n - 1, pg | 0), ib = Math.min(n - 1, pb | 0);
  const dr = pr - ir, dg = pg - ig, db = pb - ib;
  const R = 3, G = 3 * lut.taille, B = G * lut.taille;
  const o = ir * R + ig * G + ib * B;
  // Le cube unité est découpé en six tétraèdres selon l'ordre des trois écarts.
  let a: number, c: number, p: number, q: number, s: number;
  if (dr > dg) {
    if (dg > db) { a = R; c = R + G; p = dr; q = dg; s = db; }
    else if (dr > db) { a = R; c = R + B; p = dr; q = db; s = dg; }
    else { a = B; c = R + B; p = db; q = dr; s = dg; }
  } else if (db > dg) { a = B; c = G + B; p = db; q = dg; s = dr; }
  else if (db > dr) { a = G; c = G + B; p = dg; q = db; s = dr; }
  else { a = G; c = R + G; p = dg; q = dr; s = db; }
  const d = R + G + B;
  for (let k = 0; k < 3; k++) {
    sortie[k] = (1 - p) * v[o + k]! + (p - q) * v[o + a + k]! + (q - s) * v[o + c + k]! + s * v[o + d + k]!;
  }
}

const versLineaire = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const versEcran = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const clarte = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Poids « teinte de peau » : maximal vers 25°, nul au-delà de 0 et 50°. */
function peau(r: number, g: number, b: number): number {
  if (!(r > g && g >= b)) return 0;
  const teinte = (60 * (g - b)) / (r - b);
  return Math.max(0, 1 - ((teinte - 25) / 25) ** 2);
}

/** Les réglages appliqués à une couleur, dans l'ordre : lumière (en linéaire), contraste, saturation. */
function corriger(e: Etalonnage, rvb: number[]): number[] {
  let [r, g, b] = rvb as [number, number, number];
  const exposition = 2 ** (1.5 * (e.exposition ?? 0));
  const t = e.temperature ?? 0;
  if (exposition !== 1 || t) {
    const gains = [2 ** (0.45 * t), 1, 2 ** (-0.45 * t)];
    const k = clarte(gains[0]!, 1, gains[2]!); // un gris garde sa clarté
    // Épaule douce : un gain supérieur à 1 ne brûle jamais les hautes lumières.
    [r, g, b] = [r, g, b].map((v, i) => {
      const gain = (gains[i]! / k) * exposition;
      const x = versLineaire(v);
      return versEcran((gain * x) / (1 + Math.max(0, gain - 1) * x));
    }) as [number, number, number];
  }
  if (e.contraste) {
    // Courbe en S sur la seule clarté : noir et blanc restent en place, les teintes aussi.
    const y = clarte(r, g, b);
    const d = -e.contraste * 0.14 * Math.sin(2 * Math.PI * y);
    r = borner(r + d); g = borner(g + d); b = borner(b + d);
  }
  if (e.saturation) {
    const y = clarte(r, g, b);
    const s = e.saturation;
    // En hausse, les couleurs déjà vives et la peau bougent moins.
    const f = s < 0 ? 1 + s : 1 + s * (1 - 0.5 * (Math.max(r, g, b) - Math.min(r, g, b))) * (1 - 0.6 * peau(r, g, b));
    [r, g, b] = [r, g, b].map((v) => borner(y + (v - y) * f)) as [number, number, number];
  }
  return [r, g, b];
}

/** null : rien à changer (la vignette, elle, se dessine à part). */
export function creerLut(e: Etalonnage | undefined, cube: string | null): Lut | null {
  if (!e) return null;
  const reglages = !!(e.exposition || e.contraste || e.saturation || e.temperature);
  if (!reglages && !cube) return null;
  const fourni = cube ? lireCube(cube) : null;
  const taille = fourni && !reglages ? Math.max(fourni.taille, 33) : 33;
  const valeurs = new Float32Array(taille ** 3 * 3);
  const sortie = [0, 0, 0];
  let o = 0;
  for (let b = 0; b < taille; b++) {
    for (let g = 0; g < taille; g++) {
      for (let r = 0; r < taille; r++) {
        let c = [r / (taille - 1), g / (taille - 1), b / (taille - 1)];
        if (reglages) c = corriger(e, c);
        if (fourni) {
          const [u, v, w] = c.map((x, i) => borner((x - fourni.min[i]!) / (fourni.max[i]! - fourni.min[i]!)));
          lire(fourni, u!, v!, w!, sortie);
          c = sortie;
        }
        for (let k = 0; k < 3; k++) valeurs[o++] = borner(c[k]!);
      }
    }
  }
  return { taille, valeurs };
}

export function texteCube({ taille, valeurs }: Lut): string {
  const lignes = [`LUT_3D_SIZE ${taille}`];
  for (let i = 0; i < valeurs.length; i += 3) lignes.push(`${valeurs[i]!.toFixed(6)} ${valeurs[i + 1]!.toFixed(6)} ${valeurs[i + 2]!.toFixed(6)}`);
  return lignes.join('\n') + '\n';
}

/** Applique la table à des pixels RGBA ; la transparence ne bouge pas. */
export function appliquerLut(lut: Lut, pixels: Uint8ClampedArray): void {
  const sortie = [0, 0, 0];
  // Les aplats se répètent : on ne recalcule pas la couleur précédente.
  let avant = -1;
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    const couleur = (pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!;
    if (couleur !== avant) {
      lire(lut, pixels[i]! / 255, pixels[i + 1]! / 255, pixels[i + 2]! / 255, sortie);
      avant = couleur;
    }
    pixels[i] = sortie[0]! * 255;
    pixels[i + 1] = sortie[1]! * 255;
    pixels[i + 2] = sortie[2]! * 255;
  }
}

/**
 * La même table, en nombres entiers, pour un cadre entier et opaque à chaque image : deux fois plus rapide
 * que `appliquerLut`, à un niveau près. Rend la fonction qui corrige les pixels sur place.
 */
export function lutRapide({ taille, valeurs }: Lut): (pixels: Uint8ClampedArray) => void {
  const n = taille - 1;
  // Rouge et bleu partagent un mot de 32 bits : une somme pondérée les calcule ensemble, sans débordement.
  const rb = new Int32Array(taille ** 3), vert = new Int32Array(taille ** 3);
  for (let i = 0; i < rb.length; i++) {
    rb[i] = Math.round(valeurs[3 * i]! * 255) | (Math.round(valeurs[3 * i + 2]! * 255) << 16);
    vert[i] = Math.round(valeurs[3 * i + 1]! * 255);
  }
  // Pour chacune des 256 valeurs d'un canal : la case de la table et la position dans la case (0 à 256).
  const caseDe = new Int32Array(256), ecart = new Int32Array(256);
  for (let v = 0; v < 256; v++) {
    const p = (v / 255) * n;
    caseDe[v] = Math.min(n - 1, p | 0);
    ecart[v] = Math.round((p - caseDe[v]!) * 256);
  }
  const R = 1, G = taille, B = G * taille, D = R + G + B;
  return (pixels) => {
    // Un mot par pixel (rouge en poids faible : les machines visées sont petit-boutistes).
    const mots = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length / 4);
    for (let i = 0; i < mots.length; i++) {
      const m = mots[i]!;
      const r = m & 255, g = (m >>> 8) & 255, b = (m >>> 16) & 255;
      const dr = ecart[r]!, dg = ecart[g]!, db = ecart[b]!;
      const o = caseDe[r]! * R + caseDe[g]! * G + caseDe[b]! * B;
      let a: number, c: number, p: number, q: number, s: number;
      if (dr > dg) {
        if (dg > db) { a = R; c = R + G; p = dr; q = dg; s = db; }
        else if (dr > db) { a = R; c = R + B; p = dr; q = db; s = dg; }
        else { a = B; c = R + B; p = db; q = dr; s = dg; }
      } else if (db > dg) { a = B; c = G + B; p = db; q = dg; s = dr; }
      else if (db > dr) { a = G; c = G + B; p = dg; q = db; s = dr; }
      else { a = G; c = R + G; p = dg; q = dr; s = db; }
      const w0 = 256 - p, w1 = p - q, w2 = q - s;
      const x = (Math.imul(w0, rb[o]!) + Math.imul(w1, rb[o + a]!) + Math.imul(w2, rb[o + c]!) + Math.imul(s, rb[o + D]!) + 0x800080) | 0;
      const y = (Math.imul(w0, vert[o]!) + Math.imul(w1, vert[o + a]!) + Math.imul(w2, vert[o + c]!) + Math.imul(s, vert[o + D]!) + 128) | 0;
      mots[i] = (m & 0xff000000) | ((x >>> 8) & 0xff00ff) | (y & 0xff00);
    }
  };
}

/** Assombrit les bords de la boîte centrée sur l'origine, sans toucher aux zones transparentes. */
export function vignetter(ctx: SKRSContext2D, l: number, h: number, force: number): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.scale(l / 2, h / 2);
  const debut = 0.45, fin = Math.SQRT2;
  const degrade = ctx.createRadialGradient(0, 0, debut, 0, 0, fin);
  for (let i = 0; i <= 8; i++) {
    const p = i / 8;
    degrade.addColorStop(p, `rgba(0,0,0,${(force * 0.75 * melanger(0, 1, p * p * (3 - 2 * p))).toFixed(4)})`);
  }
  ctx.fillStyle = degrade;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

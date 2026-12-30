// Effets sur le cadre entier : bloom et vignette, posés après les calques et avant les sous-titres.
// Des toiles sont réutilisées d'une image à l'autre, mais le résultat ne dépend que de l'image reçue et de t.
import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { Cle, Effets } from '../noyau/types.ts';
import { borner, valeurCles } from './animation.ts';
import type { Cadre } from './calques.ts';
import { vignetter } from './etalonnage.ts';

export const BLOOM_PAR_DEFAUT = { force: 0.6, seuil: 0.75, rayon: 0.04 };

/** Petit côté de la toile de travail du bloom : même aspect à toute résolution. */
const TRAVAIL = 270;
/** Demi-largeur de la transition autour du seuil, en clarté de 0 à 1. */
const DOUCEUR = 0.1;
/** Part de chaque niveau, du halo serré au halo large. */
const NIVEAUX = [0.45, 0.35, 0.35];
/** Au-delà de cette part claire du cadre, le halo faiblit : sur un fond clair, il voilerait tout ce qui est sombre. */
const PART_LIBRE = 0.08;
const RETENUE = 8;

const doseA = (v: number | Cle[] | undefined, t: number, defaut: number, max: number) =>
  borner(Array.isArray(v) ? valeurCles(v, t, defaut) : (v ?? defaut), 0, max);

/** Toile remise à neuf, recréée seulement si sa taille change. */
function neuve(toiles: Canvas[], i: number, l: number, h: number): SKRSContext2D {
  const c = (toiles[i] ??= createCanvas(l, h));
  const x = c.getContext('2d');
  x.reset();
  return x;
}

/**
 * Ne garde que les zones claires : noir sous le seuil, intact au-dessus, transition douce entre les deux.
 * Rend la part du cadre qui dépasse le seuil, de 0 à 1.
 */
function seuiller(pixels: Uint8ClampedArray, seuil: number): number {
  // Clarté sur 0…255 ; le poids est lu dans une table. Il est nul sous « seuil - douceur ».
  const poids = new Float32Array(256);
  for (let y = 0; y < 256; y++) {
    const p = borner((y / 255 - seuil + DOUCEUR) / (2 * DOUCEUR));
    poids[y] = p * p * (3 - 2 * p);
  }
  let somme = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
    const k = poids[(0.2126 * r + 0.7152 * g + 0.0722 * b + 0.5) | 0]!;
    pixels[i] = r * k;
    pixels[i + 1] = g * k;
    pixels[i + 2] = b * k;
    somme += k;
  }
  return somme / (pixels.length / 4);
}

export function creerEffets(effets: Effets, cadre: Cadre) {
  const { W, H, petit } = cadre;
  const f = Math.min(1, TRAVAIL / petit);
  const tailles = NIVEAUX.map((_, i) => [Math.max(1, Math.round((W * f) / 2 ** i)), Math.max(1, Math.round((H * f) / 2 ** i))] as const);
  const niveaux: Canvas[] = [];
  const flous: Canvas[] = [];
  let ombre: Canvas | null = null;

  function bloom(ctx: SKRSContext2D, force: number, seuil: number, rayon: number): void {
    const [l, h] = tailles[0]!;
    const source = neuve(niveaux, 0, l, h);
    // Avec mipmaps : un petit point clair ne scintille pas quand il se déplace.
    source.imageSmoothingQuality = 'medium';
    source.drawImage(ctx.canvas as unknown as Canvas, 0, 0, l, h);
    const donnees = source.getImageData(0, 0, l, h);
    const part = seuiller(donnees.data, seuil);
    const dose = force / (1 + RETENUE * Math.max(0, part - PART_LIBRE));
    source.putImageData(donnees, 0, 0);
    for (let i = 1; i < NIVEAUX.length; i++) neuve(niveaux, i, ...tailles[i]!).drawImage(niveaux[i - 1]!, 0, 0, ...tailles[i]!);

    // Le même petit flou à chaque niveau : le rayon double d'un niveau à l'autre, jusqu'à `rayon`.
    const sigma = (rayon * petit * f) / 2 ** (NIVEAUX.length - 1);
    for (let i = 0; i < NIVEAUX.length; i++) {
      const x = neuve(flous, i, ...tailles[i]!);
      x.filter = `blur(${sigma}px)`;
      x.drawImage(niveaux[i]!, 0, 0);
    }
    // Les niveaux s'additionnent dans la première toile, puis un seul agrandissement vers le cadre.
    const somme = neuve(niveaux, 0, l, h);
    somme.globalCompositeOperation = 'lighter';
    NIVEAUX.forEach((part, i) => {
      somme.globalAlpha = part;
      somme.drawImage(flous[i]!, 0, 0, l, h);
    });

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.imageSmoothingQuality = 'low';
    // Au-delà de 1, le halo est posé une seconde fois.
    for (let reste = dose; reste > 0; reste -= 1) {
      ctx.globalAlpha = Math.min(1, reste);
      ctx.drawImage(niveaux[0]!, 0, 0, W, H);
    }
    ctx.restore();
  }

  /** La vignette à pleine force, calculée une fois : seule son opacité change ensuite. */
  function masque(): Canvas {
    const c = createCanvas(W, H);
    const x = c.getContext('2d');
    x.fillStyle = '#ffffff';
    x.fillRect(0, 0, W, H);
    x.translate(W / 2, H / 2);
    vignetter(x, W, H, 1);
    // Le blanc assombri devient du noir plus ou moins transparent, bien plus rapide à poser qu'un dégradé.
    const donnees = x.getImageData(0, 0, W, H);
    const p = donnees.data;
    for (let i = 0; i < p.length; i += 4) {
      p[i + 3] = 255 - p[i]!;
      p[i] = p[i + 1] = p[i + 2] = 0;
    }
    x.putImageData(donnees, 0, 0);
    return c;
  }

  /** `t` : secondes depuis le début de la vidéo. */
  return (ctx: SKRSContext2D, t: number): void => {
    const b = effets.bloom;
    const force = b ? doseA(b.force, t, BLOOM_PAR_DEFAUT.force, 2) : 0;
    if (force > 0) bloom(ctx, force, b!.seuil ?? BLOOM_PAR_DEFAUT.seuil, b!.rayon ?? BLOOM_PAR_DEFAUT.rayon);
    const vignette = doseA(effets.vignette, t, 0, 1);
    if (vignette > 0) {
      ombre ??= masque();
      ctx.save();
      ctx.globalAlpha = vignette;
      ctx.drawImage(ombre, 0, 0);
      ctx.restore();
    }
  };
}

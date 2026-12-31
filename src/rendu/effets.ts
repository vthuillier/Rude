// Effets sur le cadre entier, posés après les calques et avant les sous-titres. Dans l'ordre : secousse,
// étalonnage, bloom, aberration et grain, vignette, scintillement, flash, bandes.
// Des toiles sont réutilisées d'une image à l'autre, mais le résultat ne dépend que de l'image reçue et de t.
import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { Cle, Effets } from '../noyau/types.ts';
import { borner, hasard, tremblement, valeurCles } from './animation.ts';
import type { Cadre } from './calques.ts';
import { lutRapide, vignetter, type Lut } from './etalonnage.ts';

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

/**
 * Sur fond transparent, une zone qui ne rayonne pas doit rester vide, et non devenir du noir opaque qui
 * cernerait les formes : le poids passe dans l'alpha. Sur un cadre opaque, rien ne change.
 */
function seuillerTransparent(pixels: Uint8ClampedArray, seuil: number): number | null {
  let i = 3;
  while (i < pixels.length && pixels[i] === 255) i += 4;
  if (i >= pixels.length) return null;
  const brut = Uint8ClampedArray.from(pixels);
  const part = seuiller(pixels, seuil);
  for (let j = 0; j < pixels.length; j += 4) {
    // Le seuil a multiplié la couleur par son poids : on le retrouve sur le canal le plus fort.
    const fort = Math.max(brut[j]!, brut[j + 1]!, brut[j + 2]!);
    const k = fort ? Math.max(pixels[j]!, pixels[j + 1]!, pixels[j + 2]!) / fort : 0;
    pixels[j] = brut[j]!;
    pixels[j + 1] = brut[j + 1]!;
    pixels[j + 2] = brut[j + 2]!;
    pixels[j + 3] = brut[j + 3]! * k;
  }
  return part;
}

/** Côté du motif de grain, puissance de deux. */
const MOTIF = 512;

export function creerEffets(effets: Effets, cadre: Cadre, lut?: Lut) {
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
    const part = seuillerTransparent(donnees.data, seuil) ?? seuiller(donnees.data, seuil);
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

  let tampon: Canvas | null = null;

  /** Le cadre est agrandi juste assez pour que le déplacement ne montre aucun bord. */
  function secouer(ctx: SKRSContext2D, t: number, force: number, frequence?: number): void {
    tampon ??= createCanvas(W, H);
    const x = tampon.getContext('2d');
    // Sur fond transparent, l'image précédente resterait visible sous la nouvelle, ici comme sur le cadre.
    x.clearRect(0, 0, W, H);
    x.drawImage(ctx.canvas as unknown as Canvas, 0, 0);
    const d = tremblement(t, force * petit, frequence);
    const k = 1 + (2 * force * petit) / petit;
    ctx.save();
    ctx.imageSmoothingQuality = 'low';
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(tampon, (W - W * k) / 2 + d.x, (H - H * k) / 2 + d.y, W * k, H * k);
    ctx.restore();
  }

  const corriger = lut ? lutRapide(lut) : null;
  function etalonner(ctx: SKRSContext2D): void {
    const donnees = ctx.getImageData(0, 0, W, H);
    corriger!(donnees.data);
    ctx.putImageData(donnees, 0, 0);
  }

  let motif: Int8Array | null = null;
  // Un grain d'un pixel disparaît à l'encodage : il fait deux pixels en 1080.
  const gros = Math.max(1, Math.round(petit / 540));

  /** Aberration et grain en une seule passe sur les pixels. */
  function parPixels(ctx: SKRSContext2D, t: number, aberration: number, grain: number): void {
    const donnees = ctx.getImageData(0, 0, W, H);
    const p = donnees.data;
    if (aberration > 0) {
      const source = Uint8ClampedArray.from(p);
      // Le rouge grandit, le bleu rétrécit : nul au centre, `ecart` pixels aux bords.
      const ecart = aberration * 0.012 * petit;
      const colonnes = (k: number) => Int32Array.from({ length: W }, (_, x) => 4 * Math.round(borner(W / 2 + (x - W / 2) * k, 0, W - 1)));
      const lignes = (k: number) => Int32Array.from({ length: H }, (_, y) => 4 * W * Math.round(borner(H / 2 + (y - H / 2) * k, 0, H - 1)));
      const kr = 1 - (2 * ecart) / Math.max(W, H), kb = 1 + (2 * ecart) / Math.max(W, H);
      const xr = colonnes(kr), xb = colonnes(kb), yr = lignes(kr), yb = lignes(kb);
      for (let y = 0, i = 0; y < H; y++) {
        const lr = yr[y]!, lb = yb[y]!;
        for (let x = 0; x < W; x++, i += 4) {
          const r = lr + xr[x]!, b = lb + xb[x]!;
          const ar = source[r + 3]!, av = source[i + 3]!, ab = source[b + 3]!;
          if (ar === av && av === ab) {
            p[i] = source[r]!;
            p[i + 2] = source[b + 2]!;
            continue;
          }
          // Au bord d'un fond transparent, la frange de couleur sort de la forme.
          const a = Math.max(ar, av, ab);
          p[i] = (source[r]! * ar) / a;
          p[i + 1] = (source[i + 1]! * av) / a;
          p[i + 2] = (source[b + 2]! * ab) / a;
          p[i + 3] = a;
        }
      }
    }
    if (grain > 0) {
      motif ??= Int8Array.from({ length: MOTIF * MOTIF }, (_, i) => Math.round((hasard(i, 1) + hasard(i, 2) - 1) * 127));
      // Le même motif, décalé autrement à chaque image.
      const n = Math.round(t * cadre.ips);
      const ox = (hasard(n, 3) * MOTIF) | 0, oy = (hasard(n, 4) * MOTIF) | 0;
      const dose = grain * 0.35;
      for (let y = 0, i = 0; y < H; y++) {
        const ligne = ((((y / gros) | 0) + oy) & (MOTIF - 1)) * MOTIF;
        for (let x = 0; x < W; x++, i += 4) {
          const v = motif[ligne + ((((x / gros) | 0) + ox) & (MOTIF - 1))]! * dose;
          p[i] = p[i]! + v;
          p[i + 1] = p[i + 1]! + v;
          p[i + 2] = p[i + 2]! + v;
        }
      }
    }
    ctx.putImageData(donnees, 0, 0);
  }

  let sonde: Canvas | null = null;
  /**
   * Sur fond transparent, ce qui assombrit l'image ne doit pas peindre le vide. Jugé sur une réduction ;
   * sur un cadre opaque on garde « source-over », que « source-atop » n'égale pas au niveau près.
   */
  function surLImage(ctx: SKRSContext2D): 'source-atop' | 'source-over' {
    sonde ??= createCanvas(32, 32);
    const x = sonde.getContext('2d');
    x.clearRect(0, 0, 32, 32);
    x.imageSmoothingQuality = 'medium';
    x.drawImage(ctx.canvas as unknown as Canvas, 0, 0, 32, 32);
    const p = x.getImageData(0, 0, 32, 32).data;
    for (let i = 3; i < p.length; i += 4) if (p[i]! < 255) return 'source-atop';
    return 'source-over';
  }

  function voiler(ctx: SKRSContext2D, couleur: string, opacite: number, mode: 'source-atop' | 'source-over' = 'source-over'): void {
    ctx.save();
    ctx.globalCompositeOperation = mode;
    ctx.globalAlpha = opacite;
    ctx.fillStyle = couleur;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  function bandes(ctx: SKRSContext2D, ratio: number, force: number, couleur: string): void {
    ctx.save();
    ctx.fillStyle = couleur;
    if (ratio > W / H) {
      const e = Math.round(((H - W / ratio) / 2) * force);
      ctx.fillRect(0, 0, W, e);
      ctx.fillRect(0, H - e, W, e);
    } else {
      const e = Math.round(((W - H * ratio) / 2) * force);
      ctx.fillRect(0, 0, e, H);
      ctx.fillRect(W - e, 0, e, H);
    }
    ctx.restore();
  }

  /** `t` : secondes depuis le début de la vidéo. */
  return (ctx: SKRSContext2D, t: number): void => {
    const s = effets.secousse;
    const secousse = s ? doseA(s.force, t, 0, 0.2) : 0;
    if (secousse > 0) secouer(ctx, t, secousse, s!.frequence);
    if (corriger) etalonner(ctx);
    const b = effets.bloom;
    const force = b ? doseA(b.force, t, BLOOM_PAR_DEFAUT.force, 2) : 0;
    if (force > 0) bloom(ctx, force, b!.seuil ?? BLOOM_PAR_DEFAUT.seuil, b!.rayon ?? BLOOM_PAR_DEFAUT.rayon);
    const aberration = doseA(effets.aberration, t, 0, 1), grain = doseA(effets.grain, t, 0, 1);
    if (aberration > 0 || grain > 0) parPixels(ctx, t, aberration, grain);
    const vignette = doseA(effets.vignette, t, 0, 1);
    if (vignette > 0) {
      ombre ??= masque();
      const mode = surLImage(ctx);
      ctx.save();
      ctx.globalCompositeOperation = mode;
      ctx.globalAlpha = vignette;
      ctx.drawImage(ombre, 0, 0);
      ctx.restore();
    }
    const scintillement = doseA(effets.scintillement, t, 0, 1);
    if (scintillement > 0) {
      const v = hasard(Math.round(t * cadre.ips), 5) * 2 - 1;
      voiler(ctx, v > 0 ? '#ffffff' : '#000000', Math.abs(v) * 0.14 * scintillement, surLImage(ctx));
    }
    const flash = effets.flash ? doseA(effets.flash.force, t, 0, 1) : 0;
    if (flash > 0) voiler(ctx, effets.flash!.couleur ?? '#ffffff', flash);
    const bande = effets.bandes;
    const part = bande ? doseA(bande.force, t, 1, 1) : 0;
    if (part > 0) bandes(ctx, bande!.ratio, part, bande!.couleur ?? '#000000');
  };
}

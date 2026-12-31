// Un « acteur » par calque : il prépare ses ressources quand le calque devient visible et les rend ensuite.
import { createCanvas, ImageData, loadImage, Path2D, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import type { CalqueCode, CalqueForme, CalqueImage, CalqueTexte, CalqueVideo, InfosDessin } from '../noyau/types.ts';
import { borner, courber, echelleMax, etatDe, melanger, valeurCles } from './animation.ts';
import { etendue, fenetreA, fenetreDeBase, type Fenetre } from './cadre.ts';
import { appliquerLut, texteCube, vignetter, type Lut } from './etalonnage.ts';
import { couper, largeurDe, lettresDe, lutin, poser, type Lutin, type Style } from './texte.ts';
import { Decodeur, type SourceVideo } from './video.ts';

export interface Cadre { W: number; H: number; petit: number; ips: number }

/** Taille de la boîte, centrée sur l'origine, et débordement possible (ombre, contour). */
export interface Boite { l: number; h: number; marge: number }

export interface Acteur {
  /** Vrai s'il dessine en plusieurs fois : opacité et fusion s'appliquent alors au calque entier. */
  groupe: boolean;
  /** null : rien à montrer à cet instant. */
  preparer(t: number): Promise<Boite | null>;
  dessiner(ctx: SKRSContext2D, t: number): void | Promise<void>;
  liberer(): void;
}

function arrondir(ctx: SKRSContext2D, l: number, h: number, rayon: number): void {
  ctx.beginPath();
  ctx.roundRect(-l / 2, -h / 2, l, h, Math.min(rayon, l / 2, h / 2));
}

/** La part gardée de la source, en fractions. */
function rognageDe(c: CalqueImage | CalqueVideo) {
  const r = c.rogner ?? {};
  return { x: r.gauche ?? 0, y: r.haut ?? 0, l: 1 - (r.gauche ?? 0) - (r.droite ?? 0), h: 1 - (r.haut ?? 0) - (r.bas ?? 0) };
}

/** Un fond flou n'a de sens que derrière un média contenu. */
const contenu = (c: CalqueImage | CalqueVideo) => c.cadrage === 'contenir' || !!c.fondFlou;

/** Taille du média lui-même ; iw, ih : ce qui reste de la source après rognage. */
function boiteMedia(c: CalqueImage | CalqueVideo, cadre: Cadre, iw: number, ih: number) {
  let l = (c.largeur ?? 1) * cadre.W;
  let h = (c.hauteur ?? 1) * cadre.H;
  if (contenu(c)) {
    const f = Math.min(l / iw, h / ih);
    l = iw * f;
    h = ih * f;
  }
  return { l, h };
}

/**
 * Pose le média dans sa boîte. Avec une vignette, il passe par une toile à part :
 * le fond vu à travers un média transparent ne doit pas s'assombrir.
 */
function vignettage(c: CalqueImage | CalqueVideo, l: number, h: number) {
  const force = c.etalonnage?.vignette ?? 0;
  const q = force ? echelleMax(c) : 1;
  let toile: Canvas | null = null;
  return (ctx: SKRSContext2D, tracer: (x: SKRSContext2D) => void) => {
    if (!force) return tracer(ctx);
    toile ??= createCanvas(Math.max(1, Math.ceil(l * q)), Math.max(1, Math.ceil(h * q)));
    const x = toile.getContext('2d');
    x.reset();
    x.translate(toile.width / 2, toile.height / 2);
    x.scale(toile.width / l, toile.height / h);
    tracer(x);
    vignetter(x, l, h, force);
    ctx.drawImage(toile, -l / 2, -h / 2, l, h);
  };
}

type Tracer = (x: SKRSContext2D, l: number, h: number) => void;

/** L'alpha de l'image s'il y en a, sinon sa luminance, devient la découpe. */
async function chargerMasque(fichier: string): Promise<Canvas> {
  const image = await loadImage(fichier);
  const c = createCanvas(image.width, image.height);
  const x = c.getContext('2d');
  x.drawImage(image, 0, 0);
  const donnees = x.getImageData(0, 0, c.width, c.height);
  const p = donnees.data;
  let transparent = false;
  for (let i = 3; i < p.length && !transparent; i += 4) transparent = p[i]! < 250;
  if (!transparent) {
    for (let i = 0; i < p.length; i += 4) p[i + 3] = 0.2126 * p[i]! + 0.7152 * p[i + 1]! + 0.0722 * p[i + 2]!;
    x.putImageData(donnees, 0, 0);
  }
  return c;
}

/** Toile remise à neuf, gardée d'une image à l'autre si sa taille ne change pas. */
function ardoise(toiles: Canvas[], i: number, l: number, h: number): SKRSContext2D {
  let c = toiles[i];
  const L = Math.max(1, Math.ceil(l)), H = Math.max(1, Math.ceil(h));
  if (!c || c.width !== L || c.height !== H) c = toiles[i] = createCanvas(L, H);
  const x = c.getContext('2d');
  x.reset();
  return x;
}

/**
 * Tout ce qui entoure un média : miroir, découpe, vignette, et au besoin fond flou, ombre et contour.
 * `media` dessine le média dans un rectangle centré sur l'origine ; `entier` toute la source gardée, pour le fond.
 */
function habiller(c: CalqueImage | CalqueVideo, cadre: Cadre, l: number, h: number, fichierMasque: string | undefined) {
  const { petit } = cadre;
  const L = c.fondFlou ? (c.largeur ?? 1) * cadre.W : l, H = c.fondFlou ? (c.hauteur ?? 1) * cadre.H : h;
  const bord = c.contour ? c.contour.epaisseur * petit : 0;
  const o = c.ombre && { flou: c.ombre.flou * petit, dx: (c.ombre.dx ?? 0) * petit, dy: (c.ombre.dy ?? 0) * petit };
  const boite: Boite = { l: L, h: H, marge: Math.max(bord, o ? bord + o.flou * 2 + Math.max(Math.abs(o.dx), Math.abs(o.dy)) : 0) };
  const ovale = c.masque === 'ellipse';
  const rayon = (c.arrondi ?? 0) * petit;
  const simple = !c.masque && !bord && !o && !c.fondFlou;
  const vignette = vignettage(c, l, h);
  const toiles: Canvas[] = [];
  let masque: Canvas | null = null;

  /** La forme du cadre, élargie de `plus`. */
  const forme = (x: SKRSContext2D, plus: number) => {
    if (ovale) { x.beginPath(); x.ellipse(0, 0, l / 2 + plus, h / 2 + plus, 0, 0, 2 * Math.PI); }
    else arrondir(x, l + 2 * plus, h + 2 * plus, rayon ? rayon + plus : 0);
  };
  const decoupe = (x: SKRSContext2D, tracer: Tracer) => {
    if (rayon || ovale) { forme(x, 0); x.clip(); }
    vignette(x, (y) => {
      if (c.miroir) y.scale(-1, 1);
      tracer(y, l, h);
    });
  };

  return {
    boite,
    groupe: bord > 0 || !!o || !!c.fondFlou,
    async preparer() {
      if (fichierMasque) masque ??= await chargerMasque(fichierMasque);
    },
    dessiner(ctx: SKRSContext2D, media: Tracer, entier: Tracer): void {
      if (simple) return decoupe(ctx, media);
      // Flouter en très petit puis agrandir : bien plus rapide, et le résultat est le même.
      if (c.fondFlou) {
        const k = 12, lp = L / k, hp = H / k;
        const net = ardoise(toiles, 0, lp, hp), flou = ardoise(toiles, 1, lp, hp);
        net.translate(net.canvas.width / 2, net.canvas.height / 2);
        if (c.miroir) net.scale(-1, 1);
        entier(net, net.canvas.width, net.canvas.height);
        flou.filter = `blur(${(0.025 * petit) / k}px)`;
        flou.drawImage(net.canvas, 0, 0);
        const d = 0.07 * petit;
        ctx.save();
        ctx.beginPath();
        ctx.rect(-L / 2, -H / 2, L, H);
        ctx.clip();
        ctx.drawImage(flou.canvas, -L / 2 - d, -H / 2 - d, L + 2 * d, H + 2 * d);
        ctx.fillStyle = 'rgba(0,0,0,0.4)';
        ctx.fillRect(-L / 2, -H / 2, L, H);
        ctx.restore();
      }
      // Le média découpé passe par une toile : l'ombre suit ainsi sa transparence.
      let compose: Canvas | null = null;
      if (o || masque) {
        const q = Math.min(2, echelleMax(c));
        const x = ardoise(toiles, 2, l * q, h * q);
        x.translate(x.canvas.width / 2, x.canvas.height / 2);
        x.scale(x.canvas.width / l, x.canvas.height / h);
        x.save();
        decoupe(x, media);
        x.restore();
        if (masque) {
          x.globalCompositeOperation = 'destination-in';
          x.drawImage(masque, -l / 2, -h / 2, l, h);
        }
        compose = x.canvas;
      }
      if (o) {
        // La silhouette, teintée puis floutée au quart de la taille.
        const k = 4, m = Math.ceil((o.flou * 2) / k) + 2;
        const lo = (l + 2 * bord) / k, ho = (h + 2 * bord) / k;
        const teinte = ardoise(toiles, 3, lo + 2 * m, ho + 2 * m), floue = ardoise(toiles, 4, lo + 2 * m, ho + 2 * m);
        teinte.drawImage(compose!, m, m, lo, ho);
        teinte.globalCompositeOperation = 'source-in';
        teinte.fillStyle = c.ombre!.couleur;
        teinte.fillRect(0, 0, teinte.canvas.width, teinte.canvas.height);
        floue.filter = `blur(${o.flou / 2 / k}px)`;
        floue.drawImage(teinte.canvas, 0, 0);
        ctx.drawImage(floue.canvas, -l / 2 - bord - m * k + o.dx, -h / 2 - bord - m * k + o.dy, floue.canvas.width * k, floue.canvas.height * k);
      }
      if (compose) ctx.drawImage(compose, -l / 2, -h / 2, l, h);
      else { ctx.save(); decoupe(ctx, media); ctx.restore(); }
      if (bord) {
        forme(ctx, bord / 2);
        ctx.strokeStyle = c.contour!.couleur;
        // Un rien plus large : pas de liseré entre le contour et le média.
        ctx.lineWidth = bord + 1;
        ctx.stroke();
      }
    },
  };
}

export function acteurImage(c: CalqueImage, fichier: string, cadre: Cadre, lut?: Lut, masque?: string): Acteur {
  const r = rognageDe(c);
  let image: Image | Canvas | null = null;
  let boite = { l: 0, h: 0, marge: 0 };
  let habit: ReturnType<typeof habiller> | null = null;
  return {
    groupe: !!(c.contour || c.ombre || c.fondFlou),
    async preparer() {
      if (image) return habit!.boite;
      const brute = await loadImage(fichier);
      boite = { ...boiteMedia(c, cadre, brute.width * r.l, brute.height * r.h), marge: 0 };
      // Une très grande image est réduite une fois pour toutes, au lieu de l'être à chaque image.
      const zoom = c.camera ? Math.max(c.camera.de.zoom, c.camera.a.zoom) : 1;
      const f = Math.max(boite.l / (brute.width * r.l), boite.h / (brute.height * r.h)) * zoom * echelleMax(c);
      if (f < 0.75) {
        const reduite = createCanvas(Math.ceil(brute.width * f), Math.ceil(brute.height * f));
        const x = reduite.getContext('2d');
        x.imageSmoothingQuality = 'high';
        x.drawImage(brute, 0, 0, reduite.width, reduite.height);
        image = reduite;
      } else image = brute;
      if (lut) {
        const corrigee = createCanvas(image.width, image.height);
        const x = corrigee.getContext('2d');
        x.drawImage(image, 0, 0);
        const donnees = x.getImageData(0, 0, corrigee.width, corrigee.height);
        appliquerLut(lut, donnees.data);
        x.putImageData(donnees, 0, 0);
        image = corrigee;
      }
      habit = habiller(c, cadre, boite.l, boite.h, masque);
      await habit.preparer();
      return habit.boite;
    },
    dessiner(ctx, t) {
      const iw = image!.width * r.l, ih = image!.height * r.h, ox = image!.width * r.x, oy = image!.height * r.y, { l, h } = boite;
      const f = Math.max(l / iw, h / ih);
      let sw = l / f, sh = h / f, cx = iw / 2, cy = ih / 2;
      if (c.camera) {
        const { de, a } = c.camera;
        const p = courber(c.camera.courbe ?? 'douce', t / c.duree);
        const zoom = melanger(de.zoom, a.zoom, p);
        sw /= zoom;
        sh /= zoom;
        cx = borner(melanger(de.x, a.x, p) * iw, sw / 2, iw - sw / 2);
        cy = borner(melanger(de.y, a.y, p) * ih, sh / 2, ih - sh / 2);
      }
      habit!.dessiner(ctx, (x) => {
        x.imageSmoothingQuality = 'medium';
        x.drawImage(image!, ox + cx - sw / 2, oy + cy - sh / 2, sw, sh, -l / 2, -h / 2, l, h);
      }, (x, L, H) => {
        const g = Math.max(L / iw, H / ih);
        x.imageSmoothingQuality = 'medium';
        x.drawImage(image!, ox + (iw - L / g) / 2, oy + (ih - H / g) / 2, L / g, H / g, -L / 2, -H / 2, L, H);
      });
    },
    liberer() { image = null; },
  };
}

/** Ce que ffmpeg doit livrer : la boîte à sa taille, ou, avec un cadre mobile, la seule zone parcourue. */
function decodage(c: CalqueVideo, source: SourceVideo, cadre: Cadre, boite: { l: number; h: number }) {
  const r = rognageDe(c);
  const garde = { largeur: source.largeur * r.l, hauteur: source.hauteur * r.h };
  if (!c.cadre) {
    // Jamais plus grand que la source : l'agrandissement éventuel est laissé à Skia.
    const q = Math.min(echelleMax(c), 1 / Math.max(boite.l / garde.largeur, boite.h / garde.hauteur));
    const largeur = Math.max(2, Math.round(boite.l * q)), hauteur = Math.max(2, Math.round(boite.h * q));
    if (!c.rogner) return { reglage: { largeur, hauteur, recadrer: !contenu(c) }, vue: null };
    // Rognage : la source entière est mise à l'échelle, et seule la zone gardée (recentrée) est livrée.
    const f = Math.max(largeur / garde.largeur, hauteur / garde.hauteur);
    const entiere = { largeur: Math.max(largeur, Math.round(source.largeur * f)), hauteur: Math.max(hauteur, Math.round(source.hauteur * f)) };
    const x = Math.min(entiere.largeur - largeur, Math.round(r.x * entiere.largeur + (r.l * entiere.largeur - largeur) / 2));
    const y = Math.min(entiere.hauteur - hauteur, Math.round(r.y * entiere.hauteur + (r.h * entiere.hauteur - hauteur) / 2));
    return { reglage: { largeur, hauteur, recadrer: false, zone: { x: Math.max(0, x), y: Math.max(0, y), entiere } }, vue: null };
  }
  const base = fenetreDeBase(boite, garde);
  const { zone, plusSerree } = etendue(c.cadre, c.duree, cadre.ips, base);
  // Assez fin pour que la fenêtre la plus serrée reste nette, sans dépasser la source.
  const q = Math.min(1, (boite.l * echelleMax(c)) / (plusSerree * garde.largeur));
  const entiere = { largeur: Math.max(2, Math.round(source.largeur * q)), hauteur: Math.max(2, Math.round(source.hauteur * q)) };
  // La partie gardée, en pixels de la source mise à l'échelle.
  const gl = entiere.largeur * r.l, gh = entiere.hauteur * r.h, gx = entiere.largeur * r.x, gy = entiere.hauteur * r.y;
  // Deux pixels de marge pour le filtrage aux bords de la fenêtre.
  const x = Math.max(0, Math.floor(gx + zone.x * gl) - 2), y = Math.max(0, Math.floor(gy + zone.y * gh) - 2);
  const largeur = Math.min(entiere.largeur, Math.ceil(gx + (zone.x + zone.l) * gl) + 2) - x;
  const hauteur = Math.min(entiere.hauteur, Math.ceil(gy + (zone.y + zone.h) * gh) + 2) - y;
  return {
    reglage: { largeur, hauteur, recadrer: false, zone: { x, y, entiere } },
    /** La fenêtre de l'instant t, en pixels (fractionnaires) de l'image décodée. */
    vue(t: number): Fenetre {
      const f = fenetreA(c.cadre!, t, base);
      return { x: gx + f.x * gl - x, y: gy + f.y * gh - y, l: f.l * gl, h: f.h * gh };
    },
  };
}

export function acteurVideo(c: CalqueVideo, source: SourceVideo, cadre: Cadre, lut?: Lut, masque?: string): Acteur {
  const vitesse = c.vitesse ?? 1;
  const depart = c.depart ?? 0;
  const r = rognageDe(c);
  const boite = boiteMedia(c, cadre, source.largeur * r.l, source.hauteur * r.h);
  const { reglage, vue } = decodage(c, source, cadre, boite);
  const { largeur, hauteur } = reglage;
  const habit = habiller(c, cadre, boite.l, boite.h, masque);
  let decodeur: Decodeur | null = null;
  let toile: Canvas | null = null;
  let table: { dossier: string; fichier: string } | null = null;
  let affichee = -1;
  const boucle = c.fin === 'boucler' && source.duree > depart ? source.duree - depart : 0;
  const origines = new Map<number, number>();
  /**
   * D'où la lecture continue a commencé à décoder : à la première image visible du calque, ou de ce tour de
   * boucle. Un saut (aperçu, extrait) repart du même instant, et tombe donc sur les mêmes images.
   */
  const origine = (tour: number) => {
    let o = origines.get(tour);
    if (o === undefined) {
      // Mêmes instants que ceux de la scène, qui ne prépare pas un calque encore invisible.
      let n = Math.ceil((c.debut - 5e-4) * cadre.ips), t = 0;
      for (;; n++) {
        t = Math.max(0, n / cadre.ips - c.debut);
        if (t >= c.duree) break;
        if (boucle && Math.floor((t * vitesse) / boucle) < tour) continue;
        const e = etatDe(c, t);
        if (e.opacite > 0 && e.echelle > 0) break;
      }
      const instant = depart + (tour ? (t * vitesse) % boucle : t * vitesse);
      origines.set(tour, (o = Math.max(0, Math.min(instant, source.duree - 1))));
    }
    return o;
  };
  return {
    groupe: habit.groupe,
    async preparer(t) {
      await habit.preparer();
      let instant = depart + t * vitesse;
      if (instant >= source.duree - 1e-3) {
        if (c.fin === 'masquer') return null;
        if (boucle) instant = depart + ((t * vitesse) % boucle);
        else instant = Math.min(instant, source.duree);
      }
      const debut = origine(boucle ? Math.floor((t * vitesse) / boucle) : 0);
      const rang = (d: number) => Math.max(0, Math.round(((instant - d) / vitesse) * cadre.ips));
      // Nouveau tour de boucle ou retour en arrière : on rouvre.
      if (!decodeur || decodeur.depart !== debut || rang(debut) < decodeur.index) {
        decodeur?.fermer();
        if (lut && !table) {
          const dossier = mkdtempSync(join(tmpdir(), 'rude-lut-'));
          table = { dossier, fichier: join(dossier, 'table.cube') };
          writeFileSync(table.fichier, texteCube(lut));
        }
        // On saute au plus près, en restant avant la fin pour qu'il y ait une image à figer. Sans durée connue,
        // on ne sait pas où est la fin : on lit depuis l'origine.
        const premiere = Number.isFinite(source.duree) ? Math.min(rang(debut), Math.max(0, Math.round(((source.duree - 1 - debut) / vitesse) * cadre.ips))) : 0;
        decodeur = new Decodeur(source, { ...reglage, depart: debut, vitesse, ips: cadre.ips, lut: table?.fichier, premiere });
        affichee = -1;
      }
      const { pixels, index } = await decodeur.lire(rang(debut));
      toile ??= createCanvas(largeur, hauteur);
      if (index !== affichee) {
        toile.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.length), largeur, hauteur), 0, 0);
        affichee = index;
      }
      return habit.boite;
    },
    dessiner(ctx, t) {
      const { l, h } = boite;
      habit.dessiner(ctx, (x) => {
        if (!vue) return x.drawImage(toile!, -l / 2, -h / 2, l, h);
        // Rectangle source fractionnaire : le mouvement avance de moins d'un pixel à la fois, sans trembler.
        const f = vue(t);
        // Bilinéaire, comme les autres vidéos (le bicubique coûte sept fois plus) ; au-delà d'une réduction
        // de moitié, les mipmaps évitent le crénelage.
        x.imageSmoothingQuality = f.l > 2 * l * echelleMax(c) ? 'medium' : 'low';
        x.drawImage(toile!, f.x, f.y, f.l, f.h, -l / 2, -h / 2, l, h);
      }, (x, L, H) => {
        // La même image décodée sert au fond : la vidéo n'est lue qu'une fois.
        const g = Math.max(L / largeur, H / hauteur);
        x.drawImage(toile!, (largeur - L / g) / 2, (hauteur - H / g) / 2, L / g, H / g, -L / 2, -H / 2, L, H);
      });
    },
    liberer() {
      decodeur?.fermer();
      decodeur = null;
      toile = null;
      if (table) rmSync(table.dossier, { recursive: true, force: true });
      table = null;
    },
  };
}

interface Morceau { texte: string; x: number; y: number; rang: number; accent: boolean; image?: Lutin; marque?: Lutin }
/** Trait de marqueur, en pixels du bloc. */
interface Trait { x: number; y: number; l: number }

/** Un mot sans casse ni ponctuation autour : ce que comparent les `accents`. */
const nu = (mot: string) => mot.toLocaleLowerCase('fr').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%€$]+$/gu, '');

/** Clarté (0 à 1) d'une couleur CSS quelconque. */
function clarteDe(couleur: string): number {
  const x = createCanvas(1, 1).getContext('2d');
  x.fillStyle = couleur;
  x.fillRect(0, 0, 1, 1);
  const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
  return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255;
}

const ANIMATIONS = {
  // cadence : entre deux unités ; duree : d'arrivée de chacune.
  aucune: { cadence: 0.06, duree: 0.2, par: 'ligne' },
  mots: { cadence: 0.12, duree: 0.25, par: 'mot' },
  lettres: { cadence: 0.04, duree: 0.18, par: 'lettre' },
  machine: { cadence: 0.06, duree: 0, par: 'lettre' },
  rebond: { cadence: 0.12, duree: 0.55, par: 'mot' },
  flou: { cadence: 0.12, duree: 0.45, par: 'mot' },
  vague: { cadence: 0.04, duree: 0.25, par: 'lettre' },
  surligne: { cadence: 0.35, duree: 0.2, par: 'ligne' },
} as const;

export function acteurTexte(c: CalqueTexte, cadre: Cadre): Acteur {
  const px = (c.taille ?? 0.07) * cadre.petit;
  const unite = (v: number) => v * cadre.petit;
  const style: Style = {
    police: c.police, graisse: c.graisse ?? 700, px, couleur: c.couleur ?? '#ffffff',
    contour: c.contour && { couleur: c.contour.couleur, px: unite(c.contour.epaisseur) },
    ombre: c.ombre && { couleur: c.ombre.couleur, flou: unite(c.ombre.flou), dx: unite(c.ombre.dx ?? 0), dy: unite(c.ombre.dy ?? 0) },
    lueur: c.lueur && { couleur: c.lueur.couleur, flou: unite(c.lueur.rayon) },
    espacement: unite(c.espacement ?? 0),
  };
  const animation = c.animation ?? 'aucune';
  const reglage = ANIMATIONS[animation];
  const surligne = animation === 'surligne';
  const cadence = c.cadence ?? (animation === 'aucune' && !c.sortieAnimee ? 0 : reglage.cadence);
  const accents = new Set((c.accents?.mots ?? []).flatMap((m) => m.split(/\s+/)).map(nu));
  let morceaux: Morceau[] | null = null;
  let traits: Trait[] = [];
  let unites = 0;
  let boite: Boite = { l: 0, h: 0, marge: 0 };
  const marge = c.fond ? (c.fond.marge !== undefined ? unite(c.fond.marge) : px * 0.35) : 0;

  const accentue = (mot: string) => accents.size > 0 && (accents.has(nu(mot)) || accents.has(nu(mot.replace(/^\p{L}{1,2}['’]/u, ''))));

  const composer = () => {
    const lignes = couper(c.texte, style, (c.largeurMax ?? 0.85) * cadre.W);
    const largeurs = lignes.map((l) => largeurDe(l, style) - (style.espacement ?? 0));
    const l = Math.max(...largeurs);
    const pas = px * (c.interligne ?? 1.2);
    const h = lignes.length * pas;
    if (c.degrade) {
      const a = ((c.degrade.angle ?? 0) * Math.PI) / 180;
      const demi = (Math.abs(l * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2;
      style.degrade = { x0: -Math.cos(a) * demi, y0: -Math.sin(a) * demi, x1: Math.cos(a) * demi, y1: Math.sin(a) * demi, couleurs: c.degrade.couleurs };
    }
    const parMots = reglage.par === 'mot' || accents.size > 0 || !!c.sortieAnimee;
    const liste: Morceau[] = [];
    traits = [];
    let rang = 0;
    lignes.forEach((ligne, i) => {
      const reste = l - largeurs[i]!;
      const x = -l / 2 + (c.alignement === 'gauche' ? 0 : c.alignement === 'droite' ? reste : reste / 2);
      const y = -h / 2 + i * pas + pas / 2 + px * 0.35;
      let avant = '';
      /** Trait du mot précédent de la ligne, s'il était surligné : son voisin le prolonge. */
      let ouvert: Trait | null = null;
      for (const bloc of parMots || reglage.par === 'lettre' ? ligne.split(/( +)/) : [ligne]) {
        const accent = accentue(bloc);
        if (surligne && bloc.trim()) {
          if (!accent) ouvert = null;
          else {
            if (!ouvert) traits.push((ouvert = { x: x + largeurDe(avant, style), y, l: 0 }));
            ouvert.l = x + largeurDe(avant + bloc, style) - (style.espacement ?? 0) - ouvert.x;
          }
        }
        for (const part of reglage.par === 'lettre' ? lettresDe(bloc) : [bloc]) {
          // La position vient de la mesure du début de ligne : le crénage reste celui de la ligne entière.
          if (part.trim()) liste.push({ texte: part, x: x + (avant ? largeurDe(avant, style) : 0), y, rang: rang++, accent });
          avant += part;
        }
      }
      if (surligne && !accents.size && ligne) traits.push({ x, y, l: largeurs[i]! });
    });
    morceaux = liste;
    unites = rang;
    const debord = (style.contour?.px ?? 0) + (style.ombre ? style.ombre.flou * 1.5 + Math.abs(style.ombre.dx) + Math.abs(style.ombre.dy) : 0) + (style.lueur ? style.lueur.flou * 1.5 : 0);
    const elan = animation === 'rebond' || animation === 'flou' || animation === 'vague' || c.sortieAnimee ? px : 0;
    boite = { l: l + 2 * marge, h: h + 2 * marge, marge: px * 0.6 + debord + elan };
  };

  // Pour `surligne`, `cadence` est la durée d'un trait : les mots partent au rythme ordinaire.
  const ecartSortie = surligne ? ANIMATIONS.aucune.cadence : cadence;

  /** Opacité, décalage vertical et flou du morceau à l'instant t ; null s'il n'est pas (ou plus) là. */
  const etatDe = (rang: number, t: number) => {
    let alpha = 1, dy = 0, flou = 0;
    if (animation !== 'aucune' && !surligne) {
      const age = t - rang * cadence;
      if (age < 0) return null;
      if (animation === 'rebond') {
        dy = -(1 - courber('rebond', age / reglage.duree)) * px * 0.9;
        alpha = borner(age / 0.1);
      } else if (animation !== 'machine') {
        const p = courber('sortie', age / reglage.duree);
        alpha = p;
        if (animation === 'flou') flou = (1 - p) * px * 0.25;
        else dy = (1 - p) * px * 0.4;
      }
      if (animation === 'vague') dy += Math.sin(2 * Math.PI * 1.4 * t - rang * 0.55) * px * 0.12;
    }
    if (c.sortieAnimee) {
      // Le premier arrivé part le premier ; la machine à écrire efface depuis la fin.
      const restant = c.duree - t - (animation === 'machine' ? rang : unites - 1 - rang) * ecartSortie;
      if (restant <= 0) return null;
      if (animation !== 'machine') {
        const p = courber('sortie', restant / (reglage.duree || 0.2));
        alpha *= p;
        if (animation === 'flou') flou += (1 - p) * px * 0.25;
        else dy -= (1 - p) * px * 0.4;
      }
    }
    return { alpha, dy, flou };
  };

  // Sous le marqueur, le texte change de couleur : celle des `accents`, sinon noir ou blanc selon le marqueur.
  const marqueur = c.surligneur ?? '#ffd400';
  const surMarqueur = c.accents?.couleur ?? (surligne && clarteDe(marqueur) < 0.5 ? '#ffffff' : '#111111');
  const styleMarque: Style = { ...style, contour: undefined, ombre: undefined, lueur: undefined };

  /** La partie déjà couverte de chaque trait, à l'instant t : [x, y, largeur, hauteur]. */
  const couverts = (t: number) => {
    const duree = cadence || reglage.cadence;
    return traits.flatMap((trait, i): [number, number, number, number][] => {
      let p = courber('douce', (t - 0.15 - i * duree) / duree);
      // Le marqueur se retire avant que les mots partent : jamais de trait vide.
      const depart = (unites - 1) * ecartSortie + reglage.duree;
      if (c.sortieAnimee) p = Math.min(p, courber('douce', (c.duree - t - depart) / duree));
      return p > 0 ? [[trait.x - px * 0.1, trait.y - px * 0.86, (trait.l + px * 0.2) * p, px * 1.1]] : [];
    });
  };

  return {
    groupe: true,
    async preparer() {
      if (!morceaux) composer();
      return boite;
    },
    dessiner(ctx, t) {
      if (c.fond) {
        ctx.fillStyle = c.fond.couleur;
        arrondir(ctx, boite.l, boite.h, c.fond.arrondi !== undefined ? unite(c.fond.arrondi) : px * 0.25);
        ctx.fill();
      }
      const opacite = ctx.globalAlpha;
      /** Une passe sur les morceaux présents. */
      const ecrire = (couche: 'lueur' | 'dessous' | 'dessus', lutinDe: (m: Morceau) => Lutin) => {
        for (const m of morceaux!) {
          const e = etatDe(m.rang, t);
          if (!e) continue;
          ctx.globalAlpha = opacite * e.alpha;
          ctx.filter = e.flou > 0.3 ? `blur(${e.flou}px)` : 'none';
          poser(ctx, lutinDe(m), couche, m.x, m.y + e.dy);
        }
        ctx.filter = 'none';
        ctx.globalAlpha = opacite;
      };
      const texte = () => {
        for (const couche of ['lueur', 'dessous', 'dessus'] as const) {
          if (couche === 'lueur' && !style.lueur) continue;
          ecrire(couche, (m) => (m.image ??= lutin(m.texte, style, m.accent && !surligne ? c.accents!.couleur : undefined, { x: m.x, y: m.y })));
        }
      };
      const marques = surligne ? couverts(t) : [];
      if (!marques.length) return texte();
      ctx.fillStyle = marqueur;
      for (const [x, y, l, h] of marques) {
        ctx.beginPath();
        ctx.roundRect(x, y, l, h, px * 0.14);
        ctx.fill();
      }
      // Hors du marqueur, le texte garde sa couleur ; dessous, il prend l'autre. La découpe suit son bord.
      for (const dehors of [true, false]) {
        ctx.save();
        ctx.beginPath();
        if (dehors) ctx.rect(-cadre.W, -cadre.H, 2 * cadre.W, 2 * cadre.H);
        for (const marque of marques) ctx.rect(...marque);
        ctx.clip(dehors ? 'evenodd' : 'nonzero');
        if (dehors) texte();
        else ecrire('dessus', (m) => (m.marque ??= lutin(m.texte, styleMarque, surMarqueur)));
        ctx.restore();
      }
    },
    liberer() { morceaux = null; },
  };
}

/** Sommets d'un polygone inscrit dans la boîte, le premier en haut ; `creux` en fait une étoile. */
function polygone(chemin: Path2D, l: number, h: number, sommets: number, creux = 1): void {
  for (let i = 0; i < sommets; i++) {
    const a = (2 * Math.PI * i) / sommets - Math.PI / 2;
    const k = i % 2 ? creux : 1;
    chemin[i ? 'lineTo' : 'moveTo']((Math.cos(a) * k * l) / 2, (Math.sin(a) * k * h) / 2);
  }
  chemin.closePath();
}

function cheminDe(c: CalqueForme, l: number, h: number, arrondi: number): Path2D {
  const p = new Path2D();
  switch (c.forme) {
    case 'rectangle': p.roundRect(-l / 2, -h / 2, l, h, Math.min(arrondi, l / 2, h / 2)); break;
    case 'ellipse': p.ellipse(0, 0, l / 2, h / 2, 0, -Math.PI / 2, 1.5 * Math.PI); break;
    case 'triangle': p.moveTo(0, -h / 2); p.lineTo(l / 2, h / 2); p.lineTo(-l / 2, h / 2); p.closePath(); break;
    case 'etoile': polygone(p, l, h, 2 * (c.cotes ?? 5), 0.45); break;
    case 'polygone': polygone(p, l, h, c.cotes ?? 6); break;
    default: {
      p.moveTo(-l / 2, 0);
      p.lineTo(l / 2, 0);
      if (c.forme === 'fleche') {
        // La hauteur est celle de la pointe.
        const x = l / 2 - Math.min(l / 2, h * 0.8);
        p.moveTo(x, -h / 2);
        p.lineTo(l / 2, 0);
        p.lineTo(x, h / 2);
      }
    }
  }
  return p;
}

export function acteurForme(c: CalqueForme, cadre: Cadre): Acteur {
  const l = c.largeur * cadre.W, h = c.hauteur * cadre.H;
  const trait = c.forme === 'ligne' || c.forme === 'fleche';
  // Ce qui se trace sans contour donné le fait avec la couleur de la forme.
  const enTrait = trait || c.trace !== undefined;
  const epaisseur = c.contour ? c.contour.epaisseur * cadre.petit : enTrait ? 0.012 * cadre.petit : 0;
  const boite = { l, h, marge: epaisseur };
  const simple = c.trace === undefined && (c.forme === 'rectangle' || c.forme === 'ellipse');
  const chemin = simple ? null : cheminDe(c, l, h, (c.arrondi ?? 0) * cadre.petit);
  const peinture = (ctx: SKRSContext2D) => {
    if (!c.degrade) return c.couleur ?? '#ffffff';
    const a = ((c.degrade.angle ?? 0) * Math.PI) / 180;
    const demi = (Math.abs(l * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2;
    const g = ctx.createLinearGradient(-Math.cos(a) * demi, -Math.sin(a) * demi, Math.cos(a) * demi, Math.sin(a) * demi);
    const n = c.degrade.couleurs.length - 1;
    c.degrade.couleurs.forEach((couleur, i) => g.addColorStop(i / n, couleur));
    return g;
  };
  return {
    groupe: epaisseur > 0,
    async preparer() { return boite; },
    dessiner(ctx, t) {
      if (!chemin) {
        if (c.forme === 'ellipse') { ctx.beginPath(); ctx.ellipse(0, 0, l / 2, h / 2, 0, 0, 2 * Math.PI); }
        else arrondir(ctx, l, h, (c.arrondi ?? 0) * cadre.petit);
      }
      const part = c.trace === undefined ? 1 : borner(Array.isArray(c.trace) ? valeurCles(c.trace, t, 1) : c.trace);
      // Un contour sans couleur ni dégradé donne une forme vide.
      const rempli = !trait && (c.trace === undefined ? c.degrade || c.couleur || !c.contour : c.contour && (c.degrade || c.couleur));
      if (rempli && part > 0) {
        const alpha = ctx.globalAlpha;
        ctx.globalAlpha = alpha * part;
        ctx.fillStyle = peinture(ctx);
        if (chemin) ctx.fill(chemin); else ctx.fill();
        ctx.globalAlpha = alpha;
      }
      if (!epaisseur || part <= 0) return;
      ctx.strokeStyle = c.contour?.couleur ?? peinture(ctx);
      ctx.lineWidth = epaisseur;
      if (!chemin) return ctx.stroke();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke(part < 1 ? new Path2D(chemin).trim(0, part) : chemin);
    },
    liberer() {},
  };
}

export type Dessin = (ctx: SKRSContext2D, infos: InfosDessin) => unknown;

export function acteurCode(c: CalqueCode, dessin: Dessin, cadre: Cadre): Acteur {
  const boite = { l: cadre.W, h: cadre.H, marge: 0 };
  return {
    groupe: true,
    async preparer() { return boite; },
    async dessiner(ctx, t) {
      // L'origine redevient le coin du cadre : le module travaille en pixels du cadre.
      ctx.translate(-cadre.W / 2, -cadre.H / 2);
      try {
        await dessin(ctx, { t, p: borner(t / c.duree), duree: c.duree, largeur: cadre.W, hauteur: cadre.H, parametres: c.parametres ?? {} });
      } catch (e) {
        throw new ErreurRude(`Calque « ${c.id} » (${c.module}) : dessiner a échoué à t=${t.toFixed(2)} s : ${messageDe(e)}`);
      }
    },
    liberer() {},
  };
}

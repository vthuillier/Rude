// Un « acteur » par calque : il prépare ses ressources quand le calque devient visible et les rend ensuite.
import { createCanvas, ImageData, loadImage, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import type { CalqueCode, CalqueForme, CalqueImage, CalqueTexte, CalqueVideo, InfosDessin } from '../noyau/types.ts';
import { borner, courber, echelleMax, melanger } from './animation.ts';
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

function boiteMedia(c: CalqueImage | CalqueVideo, cadre: Cadre, iw: number, ih: number) {
  let l = (c.largeur ?? 1) * cadre.W;
  let h = (c.hauteur ?? 1) * cadre.H;
  if (c.cadrage === 'contenir') {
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

export function acteurImage(c: CalqueImage, fichier: string, cadre: Cadre, lut?: Lut): Acteur {
  let image: Image | Canvas | null = null;
  let boite = { l: 0, h: 0, marge: 0 };
  let poserMedia: ReturnType<typeof vignettage>;
  return {
    groupe: false,
    async preparer() {
      if (image) return boite;
      const brute = await loadImage(fichier);
      boite = { ...boiteMedia(c, cadre, brute.width, brute.height), marge: 0 };
      // Une très grande image est réduite une fois pour toutes, au lieu de l'être à chaque image.
      const zoom = c.camera ? Math.max(c.camera.de.zoom, c.camera.a.zoom) : 1;
      const f = Math.max(boite.l / brute.width, boite.h / brute.height) * zoom * echelleMax(c);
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
      poserMedia = vignettage(c, boite.l, boite.h);
      return boite;
    },
    dessiner(ctx, t) {
      const iw = image!.width, ih = image!.height, { l, h } = boite;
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
      if (c.arrondi) { arrondir(ctx, l, h, c.arrondi * cadre.petit); ctx.clip(); }
      poserMedia(ctx, (x) => {
        x.imageSmoothingQuality = 'medium';
        x.drawImage(image!, cx - sw / 2, cy - sh / 2, sw, sh, -l / 2, -h / 2, l, h);
      });
    },
    liberer() { image = null; },
  };
}

/** Ce que ffmpeg doit livrer : la boîte à sa taille, ou, avec un cadre mobile, la seule zone parcourue. */
function decodage(c: CalqueVideo, source: SourceVideo, cadre: Cadre, boite: { l: number; h: number }) {
  if (!c.cadre) {
    // Jamais plus grand que la source : l'agrandissement éventuel est laissé à Skia.
    const q = Math.min(echelleMax(c), 1 / Math.max(boite.l / source.largeur, boite.h / source.hauteur));
    return {
      reglage: { largeur: Math.max(2, Math.round(boite.l * q)), hauteur: Math.max(2, Math.round(boite.h * q)), recadrer: c.cadrage !== 'contenir' },
      vue: null,
    };
  }
  const base = fenetreDeBase(boite, source);
  const { zone, plusSerree } = etendue(c.cadre, c.duree, cadre.ips, base);
  // Assez fin pour que la fenêtre la plus serrée reste nette, sans dépasser la source.
  const q = Math.min(1, (boite.l * echelleMax(c)) / (plusSerree * source.largeur));
  const entiere = { largeur: Math.max(2, Math.round(source.largeur * q)), hauteur: Math.max(2, Math.round(source.hauteur * q)) };
  // Deux pixels de marge pour le filtrage aux bords de la fenêtre.
  const x = Math.max(0, Math.floor(zone.x * entiere.largeur) - 2), y = Math.max(0, Math.floor(zone.y * entiere.hauteur) - 2);
  const largeur = Math.min(entiere.largeur, Math.ceil((zone.x + zone.l) * entiere.largeur) + 2) - x;
  const hauteur = Math.min(entiere.hauteur, Math.ceil((zone.y + zone.h) * entiere.hauteur) + 2) - y;
  return {
    reglage: { largeur, hauteur, recadrer: false, zone: { x, y, entiere } },
    /** La fenêtre de l'instant t, en pixels (fractionnaires) de l'image décodée. */
    vue(t: number): Fenetre {
      const f = fenetreA(c.cadre!, t, base);
      return { x: f.x * entiere.largeur - x, y: f.y * entiere.hauteur - y, l: f.l * entiere.largeur, h: f.h * entiere.hauteur };
    },
  };
}

export function acteurVideo(c: CalqueVideo, source: SourceVideo, cadre: Cadre, lut?: Lut): Acteur {
  const vitesse = c.vitesse ?? 1;
  const depart = c.depart ?? 0;
  const boite = { ...boiteMedia(c, cadre, source.largeur, source.hauteur), marge: 0 };
  const { reglage, vue } = decodage(c, source, cadre, boite);
  const { largeur, hauteur } = reglage;
  const poserMedia = vignettage(c, boite.l, boite.h);
  let decodeur: Decodeur | null = null;
  let toile: Canvas | null = null;
  let table: { dossier: string; fichier: string } | null = null;
  let affichee = -1;
  return {
    groupe: false,
    async preparer(t) {
      let instant = depart + t * vitesse;
      if (instant >= source.duree - 1e-3) {
        if (c.fin === 'masquer') return null;
        if (c.fin === 'boucler' && source.duree > depart) instant = depart + ((t * vitesse) % (source.duree - depart));
        else instant = Math.min(instant, source.duree);
      }
      const rang = (d: number) => Math.round(((instant - d) / vitesse) * cadre.ips);
      // Retour en arrière (boucle) : on rouvre. Le départ reste avant la fin pour qu'il y ait une image à figer.
      if (!decodeur || rang(decodeur.depart) < decodeur.index) {
        decodeur?.fermer();
        const debut = Math.max(0, Math.min(instant, source.duree - 1));
        if (lut && !table) {
          const dossier = mkdtempSync(join(tmpdir(), 'rude-lut-'));
          table = { dossier, fichier: join(dossier, 'table.cube') };
          writeFileSync(table.fichier, texteCube(lut));
        }
        decodeur = new Decodeur(source, { ...reglage, depart: debut, vitesse, ips: cadre.ips, lut: table?.fichier });
        affichee = -1;
      }
      const { pixels, index } = await decodeur.lire(Math.max(0, rang(decodeur.depart)));
      toile ??= createCanvas(largeur, hauteur);
      if (index !== affichee) {
        toile.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.length), largeur, hauteur), 0, 0);
        affichee = index;
      }
      return boite;
    },
    dessiner(ctx, t) {
      const { l, h } = boite;
      if (c.arrondi) { arrondir(ctx, l, h, c.arrondi * cadre.petit); ctx.clip(); }
      poserMedia(ctx, (x) => {
        if (!vue) return x.drawImage(toile!, -l / 2, -h / 2, l, h);
        // Rectangle source fractionnaire : le mouvement avance de moins d'un pixel à la fois, sans trembler.
        const f = vue(t);
        // Bilinéaire, comme les autres vidéos (le bicubique coûte sept fois plus) ; au-delà d'une réduction
        // de moitié, les mipmaps évitent le crénelage.
        x.imageSmoothingQuality = f.l > 2 * l * echelleMax(c) ? 'medium' : 'low';
        x.drawImage(toile!, f.x, f.y, f.l, f.h, -l / 2, -h / 2, l, h);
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

interface Morceau { texte: string; x: number; y: number; rang: number; image?: Lutin }

export function acteurTexte(c: CalqueTexte, cadre: Cadre): Acteur {
  const px = (c.taille ?? 0.07) * cadre.petit;
  const unite = (v: number) => v * cadre.petit;
  const style: Style = {
    police: c.police, graisse: c.graisse ?? 700, px, couleur: c.couleur ?? '#ffffff',
    contour: c.contour && { couleur: c.contour.couleur, px: unite(c.contour.epaisseur) },
    ombre: c.ombre && { couleur: c.ombre.couleur, flou: unite(c.ombre.flou), dx: unite(c.ombre.dx ?? 0), dy: unite(c.ombre.dy ?? 0) },
  };
  const animation = c.animation ?? 'aucune';
  const cadence = c.cadence ?? { aucune: 0, mots: 0.12, lettres: 0.04, machine: 0.06 }[animation];
  let morceaux: Morceau[] | null = null;
  let boite: Boite = { l: 0, h: 0, marge: 0 };
  const marge = c.fond ? (c.fond.marge !== undefined ? unite(c.fond.marge) : px * 0.35) : 0;

  const composer = () => {
    const lignes = couper(c.texte, style, (c.largeurMax ?? 0.85) * cadre.W);
    const largeurs = lignes.map((l) => largeurDe(l, style));
    const l = Math.max(...largeurs);
    const pas = px * (c.interligne ?? 1.2);
    const h = lignes.length * pas;
    const liste: Morceau[] = [];
    let rang = 0;
    lignes.forEach((ligne, i) => {
      const reste = l - largeurs[i]!;
      const x = -l / 2 + (c.alignement === 'gauche' ? 0 : c.alignement === 'droite' ? reste : reste / 2);
      const y = -h / 2 + i * pas + pas / 2 + px * 0.35;
      const parts = animation === 'aucune' ? [ligne] : animation === 'mots' ? ligne.split(/( +)/) : lettresDe(ligne);
      let avant = '';
      for (const part of parts) {
        // La position vient de la mesure du début de ligne : le crénage reste celui de la ligne entière.
        if (part.trim()) liste.push({ texte: part, x: x + (avant ? largeurDe(avant, style) : 0), y, rang: rang++ });
        avant += part;
      }
    });
    morceaux = liste;
    boite = { l: l + 2 * marge, h: h + 2 * marge, marge: px * 0.6 + (style.contour?.px ?? 0) + (style.ombre ? style.ombre.flou * 1.5 + Math.abs(style.ombre.dx) + Math.abs(style.ombre.dy) : 0) };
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
      for (const couche of ['dessous', 'dessus'] as const) {
        for (const m of morceaux!) {
          let p = 1;
          if (animation !== 'aucune') {
            const age = t - m.rang * cadence;
            if (age < 0) continue;
            if (animation !== 'machine') p = courber('sortie', age / (animation === 'mots' ? 0.25 : 0.18));
          }
          ctx.globalAlpha = opacite * p;
          m.image ??= lutin(m.texte, style);
          poser(ctx, m.image, couche, m.x, m.y + (1 - p) * px * 0.4);
        }
      }
      ctx.globalAlpha = opacite;
    },
    liberer() { morceaux = null; },
  };
}

export function acteurForme(c: CalqueForme, cadre: Cadre): Acteur {
  const l = c.largeur * cadre.W, h = c.hauteur * cadre.H;
  const epaisseur = c.contour ? c.contour.epaisseur * cadre.petit : 0;
  const boite = { l, h, marge: epaisseur };
  return {
    groupe: epaisseur > 0,
    async preparer() { return boite; },
    dessiner(ctx) {
      if (c.forme === 'ellipse') { ctx.beginPath(); ctx.ellipse(0, 0, l / 2, h / 2, 0, 0, 2 * Math.PI); }
      else arrondir(ctx, l, h, (c.arrondi ?? 0) * cadre.petit);
      if (c.degrade) {
        const a = ((c.degrade.angle ?? 0) * Math.PI) / 180;
        const demi = (Math.abs(l * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2;
        const g = ctx.createLinearGradient(-Math.cos(a) * demi, -Math.sin(a) * demi, Math.cos(a) * demi, Math.sin(a) * demi);
        const n = c.degrade.couleurs.length - 1;
        c.degrade.couleurs.forEach((couleur, i) => g.addColorStop(i / n, couleur));
        ctx.fillStyle = g;
      } else ctx.fillStyle = c.couleur ?? '#ffffff';
      // Un contour sans couleur ni dégradé donne une forme vide.
      if (c.degrade || c.couleur || !c.contour) ctx.fill();
      if (c.contour && epaisseur) {
        ctx.strokeStyle = c.contour.couleur;
        ctx.lineWidth = epaisseur;
        ctx.stroke();
      }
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

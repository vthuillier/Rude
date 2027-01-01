// Sorties dérivées d'un montage : contrôle adapté au codec, déclinaisons par format, miniature, GIF, extraits.
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { createCanvas, loadImage, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { controler, type Attendu } from '../controle/controle.ts';
import { visages } from '../montage/visages.ts';
import { outilNatif } from '../generation/detourage-video.ts';
import { lireConfig } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer, sonder } from '../noyau/processus.ts';
import { cheminMedia, ecrireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import type { Calque } from '../noyau/types.ts';
import { etatDe } from './animation.ts';
import { acteurTexte } from './calques.ts';
import { destination, instantsAuto, rendre } from './index.ts';
import { charger, type Montage } from './montage.ts';
import { fonte } from './polices.ts';
import { Scene } from './scene.ts';

/** `controler` juge un MP4 à publier : ce qui est voulu en ProRes ou en transparent n'est pas un problème. */
export async function controlerRendu(fichier: string, attendu: Attendu, o: { transparent?: boolean } = {}) {
  const c = await controler(fichier, o.transparent ? { ...attendu, sonAttendu: false } : attendu);
  const voulus: RegExp[] = [];
  if (c.mesures.codecVideo === 'prores') voulus.push(/^Codec vidéo prores/, /^Format de pixels yuva?4\d\dp1\dle/, /^Codec audio pcm_/);
  // Le vide d'un habillage transparent se décode en noir, et reste immobile.
  if (o.transparent) voulus.push(/^Image noire/, /^Image figée/, /^Vidéo très sombre/);
  const problemes = c.problemes.filter((p) => !voulus.some((v) => v.test(p)));
  return { ...c, ok: !problemes.length, problemes };
}

/** Calques qui dépassent du cadre, ou textes sous l'interface d'un format vertical. Les plein cadre et les `code` ne comptent pas. */
async function horsCadre(m: Montage): Promise<string[]> {
  const W = m.largeur, H = m.hauteur, cadre = { W, H, petit: Math.min(W, H), ips: m.ips };
  const vus: string[] = [];
  for (const c of m.projet.calques) {
    if (c.type === 'code') continue;
    let l: number, h: number;
    if (c.type === 'texte') {
      const acteur = acteurTexte(c, cadre);
      const b = await acteur.preparer(c.duree / 2);
      acteur.liberer();
      if (!b) continue;
      ({ l, h } = b);
    } else {
      l = (c.largeur ?? 1) * W;
      h = (c.hauteur ?? 1) * H;
      if (l >= 0.98 * W && h >= 0.98 * H) continue;
    }
    // Trois instants hors entrée et sortie : un calque qui ne fait que passer n'est pas signalé.
    const a = c.entree?.duree ?? 0, z = c.duree - (c.sortie?.duree ?? 0);
    const places = [0.1, 0.5, 0.9].map((p) => etatDe(c as Calque, z > a ? a + p * (z - a) : c.duree / 2)).filter((e) => e.opacite > 0.05).map((e) => {
      const r = (e.rotation * Math.PI) / 180;
      const dl = ((Math.abs(l * Math.cos(r)) + Math.abs(h * Math.sin(r))) * e.echelle) / 2 / W;
      const dh = ((Math.abs(l * Math.sin(r)) + Math.abs(h * Math.cos(r))) * e.echelle) / 2 / H;
      return { g: e.x - dl, d: e.x + dl, haut: e.y - dh, bas: e.y + dh };
    });
    const souvent = (test: (b: (typeof places)[number]) => boolean) => places.length > 0 && places.filter(test).length * 2 > places.length;
    if (souvent((b) => b.g < -0.005 || b.d > 1.005 || b.haut < -0.005 || b.bas > 1.005)) vus.push(`« ${c.id} » (${c.debut.toFixed(2)} s) sort du cadre`);
    else if (c.type === 'texte' && H / W > 1.5 && souvent((b) => b.haut < 0.115 || b.bas > 0.805)) vus.push(`« ${c.id} » (${c.debut.toFixed(2)} s) sous l’interface des plateformes`);
  }
  return vus;
}

/** En dessous, une perte de plus passe inaperçue. */
const PERTE = { mini: 0.3, ecart: 0.2 };

/** Médias `couvrir` dont ce format rogne bien plus que le format du projet : ce qui était montré disparaît. */
async function recadrages(m: Montage): Promise<string[]> {
  const { format } = m.projet, vus: string[] = [];
  for (const c of m.projet.calques) {
    if ((c.type !== 'image' && c.type !== 'video') || c.cadrage === 'contenir' || c.fondFlou || (c.type === 'video' && c.cadre)) continue;
    let large: number, haut: number;
    if (c.type === 'video') ({ largeur: large, hauteur: haut } = m.videos.get(c)!);
    else ({ width: large, height: haut } = await loadImage(m.fichiers.get(c)!));
    const r = c.rogner ?? {};
    const s = (large * (1 - (r.gauche ?? 0) - (r.droite ?? 0))) / (haut * (1 - (r.haut ?? 0) - (r.bas ?? 0)));
    const perte = (W: number, H: number) => { const b = ((c.largeur ?? 1) * W) / ((c.hauteur ?? 1) * H); return 1 - Math.min(s / b, b / s); };
    const ici = perte(m.plein.largeur, m.plein.hauteur), origine = perte(format.largeur, format.hauteur);
    if (ici < PERTE.mini || ici < origine + PERTE.ecart) continue;
    const remede = `« cadrage »: "contenir" et « fondFlou »: true, ou ${c.type === 'video' ? 'un « cadre »' : 'une « camera » qui vise la partie à garder'}`;
    vus.push(`« ${c.id} » (${c.debut.toFixed(2)} s) : ${Math.round(100 * ici)} % de la source perdus (${Math.round(100 * origine)} % en ${format.largeur}x${format.hauteur}) ; ${remede}`);
  }
  return vus;
}

/** Une ligne par format, les mêmes instants : les cadrages se comparent d'un coup d'œil. */
async function comparer(nom: string, formats: string[], temps: number[], sortie: string) {
  const hauteur = 360, bord = 12, entete = 40;
  const rangees: { titre: string; vues: Canvas[] }[] = [];
  const signales: Record<string, { horsCadre: string[]; recadrage: string[] }> = {};
  for (const format of formats) {
    const m = await charger(nom, { format });
    const scene = new Scene(m);
    const vues: Canvas[] = [];
    try {
      for (const t of temps) {
        const toile = await scene.image(Math.min(Math.round(t * m.ips), m.images - 1));
        const petite = createCanvas(Math.round((hauteur * m.largeur) / m.hauteur), hauteur);
        const x = petite.getContext('2d');
        x.imageSmoothingQuality = 'high';
        x.drawImage(toile, 0, 0, petite.width, petite.height);
        vues.push(petite);
        scene.liberer();
      }
    } finally {
      scene.liberer();
    }
    signales[format] = { horsCadre: await horsCadre(m), recadrage: await recadrages(m) };
    rangees.push({ titre: `${format} ${m.largeur}x${m.hauteur}`, vues });
  }
  const largeurDe = (r: (typeof rangees)[number]) => r.vues.reduce((s, v) => s + v.width + bord, bord);
  const c = createCanvas(Math.max(...rangees.map(largeurDe)), rangees.length * (hauteur + entete + bord) + bord);
  const x = c.getContext('2d');
  x.fillStyle = '#2b2b30';
  x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#ffffff';
  x.textBaseline = 'middle';
  rangees.forEach((r, i) => {
    const y = bord + i * (hauteur + entete + bord);
    x.font = fonte(700, 22);
    x.fillText(`${r.titre}  ·  ${temps.map((t) => `${t.toFixed(2)} s`).join('   ')}`, bord, y + entete / 2);
    let px = bord;
    for (const v of r.vues) { x.drawImage(v, px, y + entete); px += v.width + bord; }
  });
  writeFileSync(sortie, await c.encode('png'));
  return signales;
}

export async function decliner(nom: string, formats: string[], o: { brouillon?: boolean } = {}) {
  const connus = lireConfig().formats;
  const inconnus = formats.filter((f) => !connus[f]);
  if (!formats.length || inconnus.length) throw new ErreurRude(`Format inconnu : ${inconnus.join(', ') || '(aucun)'}`, `--formats, parmi : ${Object.keys(connus).join(', ')}`);
  const p = lireProjet(nom);
  const planche = destination(nom, undefined, `${nom}-formats.png`);
  dire('planche des cadrages');
  const signales = await comparer(nom, formats, instantsAuto(p, 5), planche);
  const rendus = [];
  // L'un après l'autre : deux rendus en parallèle se disputeraient les mêmes cœurs et la mémoire.
  for (const format of formats) {
    dire(`format ${format}`);
    const r = await rendre(nom, { format, ...(o.brouillon ? { brouillon: true } : {}) });
    const controle = await controlerRendu(r.fichier, { duree: r.duree, largeur: r.largeur, hauteur: r.hauteur, sonAttendu: r.sonAttendu });
    rendus.push({ format, ...r, ...signales[format]!, ok: controle.ok, problemes: controle.problemes });
  }
  return { planche, rendus };
}

export const STYLES = ['choc', 'bandeau', 'epure'] as const;
export type StyleVignette = (typeof STYLES)[number];

export const PLACES = ['gauche', 'droite', 'haut', 'bas'] as const;
export type Place = (typeof PLACES)[number];
export interface OptionsVignette { t?: number | 'auto'; texte?: string; style?: string; format?: string; source?: string; place?: string; sortie?: string }

interface MotAffiche { texte: string; accent: boolean }

/** `*mot*` ou `*plusieurs mots*` : en couleur d'accent. */
function motsDe(texte: string): MotAffiche[] {
  let accent = false;
  // La ponctuation à la française ne part jamais seule à la ligne.
  return texte.trim().replace(/\s+([!?:;»]+\*?)(?=\s|$)/g, '\u00a0$1').split(/[^\S\u00a0]+/).filter(Boolean).map((m) => {
    if (m.startsWith('*')) accent = true;
    const mot = { texte: m.replaceAll('*', ''), accent };
    if (/\*[.,!?…:]*$/.test(m)) accent = false;
    return mot;
  });
}

/** La plus grande taille où le texte tient, en retours à la ligne gloutons. */
function composer(ctx: SKRSContext2D, mots: MotAffiche[], police: (px: number) => string, maxL: number, maxH: number, pxMax: number, interligne: number) {
  for (let px = pxMax; ; px *= 0.95) {
    ctx.font = police(px);
    const lignes: MotAffiche[][] = [[]];
    for (const m of mots) {
      const ligne = lignes.at(-1)!;
      if (ligne.length && ctx.measureText([...ligne, m].map((x) => x.texte).join(' ')).width > maxL) lignes.push([m]);
      else ligne.push(m);
    }
    const tient = lignes.length <= 4 && lignes.length * px * interligne <= maxH && lignes.every((l) => ctx.measureText(l.map((x) => x.texte).join(' ')).width <= maxL);
    if (tient || px < 20) return { px, lignes, largeurs: lignes.map((l) => ctx.measureText(l.map((x) => x.texte).join(' ')).width) };
  }
}

/** Écrit une ligne mot à mot depuis x, pour colorer les accents. */
function ecrireLigne(ctx: SKRSContext2D, ligne: MotAffiche[], x: number, y: number, couleur: string, accent: string, contour: number) {
  const espace = ctx.measureText(' ').width;
  for (const m of ligne) {
    if (contour) {
      ctx.lineWidth = contour;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#0b0b0d';
      ctx.strokeText(m.texte, x, y);
    }
    ctx.fillStyle = m.accent ? accent : couleur;
    ctx.fillText(m.texte, x, y);
    x += ctx.measureText(m.texte).width + espace;
  }
}

/** Rectangle en pixels. */
export interface Zone { x: number; y: number; l: number; h: number }
/** Visage comme le rend `visages` : centre et taille en fractions de l'image, des sourcils au menton. */
export interface Tete { x: number; y: number; largeur: number; hauteur: number }

/** La tête entière, cheveux et menton compris, en fractions de l'image. */
const tete = (v: Tete) => ({ g: v.x - 0.6 * v.largeur, d: v.x + 0.6 * v.largeur, haut: v.y - 0.78 * v.hauteur, bas: v.y + 0.6 * v.hauteur });

const AGRANDI = 1.4;

/**
 * Où poser l'image `bl` x `bh` dans la miniature `W` x `H` et où écrire pour ne pas couvrir le visage :
 * l'image est décalée, au besoin agrandie, pour pousser le visage à l'opposé du texte. Rien n'est déformé.
 */
export function cadrer(bl: number, bh: number, W: number, H: number, visage: Tete | null, place?: Place): { image: Zone; zone?: Zone; place?: Place } {
  const couvre = Math.max(W / bl, H / bh);
  const poser = (g: number, dx?: number, dy?: number): Zone => {
    const l = bl * couvre * g, h = bh * couvre * g;
    return { x: Math.max(W - l, Math.min(0, dx ?? (W - l) / 2)), y: Math.max(H - h, Math.min(0, dy ?? (H - h) / 2)), l, h };
  };
  const marge = 0.045 * W, ecart = 0.025 * Math.min(W, H);
  // En vertical, rien sous l'interface des plateformes.
  const haut = H > W ? 0.13 * H : 0.07 * H, bas = H > W ? 0.79 * H : 0.93 * H;
  const demi: Record<Place, Zone> = {
    gauche: { x: marge, y: haut, l: W / 2 - marge, h: bas - haut }, droite: { x: W / 2, y: haut, l: W / 2 - marge, h: bas - haut },
    haut: { x: marge, y: haut, l: W - 2 * marge, h: 0.3 * H }, bas: { x: marge, y: bas - 0.3 * H, l: W - 2 * marge, h: 0.3 * H },
  };
  if (!visage) return place ? { image: poser(1), zone: demi[place], place } : { image: poser(1) };
  const t = tete(visage);
  const essais = (place ? [place] : W > H ? (['gauche', 'droite'] as const) : (['bas', 'haut'] as const)).map((cote) => {
    const horizontal = cote === 'gauche' || cote === 'droite';
    // La place voulue pour le texte, le long de l'axe où l'on pousse le visage.
    const voulu = horizontal ? 0.46 * W : 0.27 * H;
    let choix: { image: Zone; zone: Zone; place: Place; part: number; g: number } | undefined;
    for (let g = 1; g <= AGRANDI + 1e-9; g += 0.02) {
      const l = bl * couvre * g, h = bh * couvre * g;
      const cible = { gauche: marge + voulu + ecart - t.g * l, droite: W - marge - voulu - ecart - t.d * l, haut: haut + voulu + ecart - t.haut * h, bas: bas - voulu - ecart - t.bas * h }[cote];
      // Le visage ne doit pas sortir de la miniature en se poussant.
      const borne = cote === 'gauche' ? Math.min(cible, W - t.d * l) : cote === 'droite' ? Math.max(cible, -t.g * l)
        : cote === 'haut' ? Math.min(cible, H - t.bas * h) : Math.max(cible, -t.haut * h);
      // On ne pousse que dans un sens : un visage déjà bien placé reste centré.
      const centre = horizontal ? (W - l) / 2 : (H - h) / 2;
      const d = cote === 'gauche' || cote === 'haut' ? Math.max(centre, borne) : Math.min(centre, borne);
      const image = horizontal ? poser(g, d) : poser(g, undefined, d);
      const zone = cote === 'gauche' ? { x: marge, y: haut, l: image.x + t.g * l - ecart - marge, h: bas - haut }
        : cote === 'droite' ? { x: image.x + t.d * l + ecart, y: haut, l: W - marge - image.x - t.d * l - ecart, h: bas - haut }
        : cote === 'haut' ? { x: marge, y: haut, l: W - 2 * marge, h: image.y + t.haut * h - ecart - haut }
        : { x: marge, y: image.y + t.bas * h + ecart, l: W - 2 * marge, h: bas - image.y - t.bas * h - ecart };
      const part = Math.min(1, (horizontal ? zone.l : zone.h) / voulu);
      // Agrandir coûte en netteté : seulement si la place y gagne vraiment.
      if (!choix || part > choix.part + 0.015) choix = { image, zone, place: cote, part, g };
      if (part >= 0.999) break;
    }
    return choix!;
  });
  const meilleur = essais.reduce((a, b) => (b.part > a.part + 0.02 || (b.part >= a.part - 0.02 && b.g < a.g) ? b : a));
  return { image: meilleur.image, zone: meilleur.zone, place: meilleur.place };
}

function voile(ctx: SKRSContext2D, x0: number, y0: number, x1: number, y1: number, force: number) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${force})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
}

/** Assombrit le côté du texte, en s'éteignant avant d'atteindre le visage. */
function ombrer(ctx: SKRSContext2D, z: Zone, place: Place | undefined, force: number) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  if (place === 'gauche') voile(ctx, z.x + z.l, 0, 0, 0, force);
  else if (place === 'droite') voile(ctx, z.x, 0, W, 0, force);
  else if (place === 'haut') voile(ctx, 0, z.y + z.h, 0, 0, force);
  else voile(ctx, 0, Math.max(0, z.y - 0.05 * H), 0, H, force);
}

/** Écrit `texte` dans `impose`, la zone libre à côté du visage ; sinon à la place habituelle du style. */
function titrer(ctx: SKRSContext2D, texte: string, style: StyleVignette, impose?: Zone, place?: Place) {
  const W = ctx.canvas.width, H = ctx.canvas.height, paysage = W > H, petit = Math.min(W, H);
  // En vertical, rien sous les 20 % du bas, couverts par l'interface.
  const bas = paysage ? H * 0.93 : H * 0.78, marge = W * 0.055;
  /** Haut d'un bloc de hauteur `total` dans la zone : collé au bord opposé au visage quand il est en haut ou en bas. */
  const poser = (z: Zone, total: number) => (place === 'haut' ? z.y : place === 'bas' ? z.y + z.h - total : z.y + (z.h - total) / 2);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  if (style === 'choc') {
    const police = (px: number) => fonte(400, px, 'Anton');
    const h = H * (paysage ? 0.44 : 0.36);
    const z = impose ?? { x: W * 0.06, y: bas - h, l: W * 0.88, h };
    const t = composer(ctx, motsDe(texte.toLocaleUpperCase('fr')), police, z.l * 0.96, z.h, petit * (impose && paysage ? 0.2 : 0.24), 1.14);
    const pas = t.px * 1.14, haut = impose ? poser(z, t.lignes.length * pas) : bas - t.lignes.length * pas;
    if (impose) ombrer(ctx, { ...z, y: haut }, place, 0.65);
    else voile(ctx, 0, Math.max(0, haut - t.px), 0, H, 0.75);
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = t.px * 0.12;
    ctx.shadowOffsetY = t.px * 0.05;
    t.lignes.forEach((l, i) => ecrireLigne(ctx, l, z.x + (z.l - t.largeurs[i]!) / 2, haut + (i + 0.92) * pas, '#ffffff', '#ffd400', t.px * 0.17));
  } else if (style === 'bandeau') {
    const police = (px: number) => fonte(400, px, 'Archivo Black');
    const pente = 0.045;
    const l = W * (paysage ? 0.72 : 0.82), h = H * (paysage ? 0.58 : 0.34);
    const z = impose ?? { x: marge, y: bas - petit * 0.04 - h, l, h };
    // Le bandeau penché monte à droite : cette montée se prend sur la hauteur de la zone.
    const t = composer(ctx, motsDe(texte.toLocaleUpperCase('fr')), police, impose ? z.l * 0.9 : l, impose ? z.h - z.l * pente : h, petit * 0.15, 1.34);
    const pas = t.px * 1.34, total = t.lignes.length * pas, montee = (Math.max(...t.largeurs) + t.px * 0.5) * pente;
    const haut = impose ? poser(z, total + montee) + montee : bas - total - petit * 0.04;
    ctx.translate(z.x, haut);
    ctx.rotate(-pente);
    t.lignes.forEach((ligne, i) => {
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = t.px * 0.2;
      ctx.shadowOffsetY = t.px * 0.08;
      ctx.fillStyle = '#ffd400';
      ctx.fillRect(0, i * pas + t.px * 0.04, t.largeurs[i]! + t.px * 0.5, t.px * 1.24);
      ctx.shadowColor = 'transparent';
      ecrireLigne(ctx, ligne, t.px * 0.25, i * pas + t.px * 1.02, '#111114', '#c4001d', 0);
    });
  } else {
    const police = (px: number) => fonte(800, px);
    const l = W * (paysage ? 0.52 : 0.86), h = H * (paysage ? 0.66 : 0.24);
    const z = impose ?? { x: marge, y: paysage ? (H - h) / 2 : bas - h, l, h };
    // Le trait d'accent, au-dessus, fait partie du bloc.
    const t = composer(ctx, motsDe(texte), police, z.l * (impose ? 0.96 : 1), impose ? z.h * 0.85 : h, petit * (paysage ? 0.13 : 0.105), 1.16);
    const pas = t.px * 1.16, total = t.lignes.length * pas;
    const haut = impose ? poser(z, total + t.px * 0.45) + t.px * 0.45 : paysage ? (H - total) / 2 : bas - total;
    if (impose) ombrer(ctx, { ...z, y: haut - t.px }, place, 0.8);
    else if (paysage) voile(ctx, W * 0.75, 0, 0, 0, 0.82);
    else voile(ctx, 0, haut - t.px * 2, 0, H, 0.82);
    ctx.fillStyle = '#4fd1ff';
    ctx.fillRect(z.x, haut - t.px * 0.45, t.px * 1.6, t.px * 0.16);
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = t.px * 0.25;
    t.lignes.forEach((ligne, i) => ecrireLigne(ctx, ligne, z.x, haut + (i + 0.95) * pas, '#ffffff', '#4fd1ff', t.px * 0.05));
  }
}

/**
 * Sans visage : la zone la moins occupée par le sujet, d'après sa carte de saillance (`l` x `h`, 0 à 1),
 * et la plus grande parmi les zones vraiment libres. Rien de saillant : le placement habituel du style.
 */
export function calmer(carte: number[], l: number, h: number, W: number, H: number): { zone: Zone; place: Place } | null {
  if (!carte.some((v) => v > 0.2)) return null;
  const marge = 0.045, haut = H > W ? 0.13 : 0.07, bas = H > W ? 0.79 : 0.93;
  const colonne = (place: 'gauche' | 'droite', large: number) => ({ place, x: place === 'gauche' ? marge : 1 - marge - large, y: haut, l: large, h: bas - haut });
  const bande = (place: 'haut' | 'bas', epais: number) => ({ place, x: marge, y: place === 'haut' ? haut : bas - epais, l: 1 - 2 * marge, h: epais });
  const colonnes = [0.45, 0.36].flatMap((v) => [colonne('gauche', v), colonne('droite', v)]);
  const bandes = [0.34, 0.25].flatMap((v) => [bande('bas', v), bande('haut', v)]);
  const notes = (H > W ? bandes : [...colonnes, ...bandes]).map((z) => {
    let somme = 0, n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < l; x++) {
      const u = (x + 0.5) / l, v = (y + 0.5) / h;
      if (u >= z.x && u <= z.x + z.l && v >= z.y && v <= z.y + z.h) { somme += carte[y * l + x]!; n++; }
    }
    return { z, gene: somme / Math.max(1, n) };
  });
  const libres = notes.filter((n) => n.gene < 0.025);
  const { z } = libres.length ? libres.reduce((a, b) => (b.z.l * b.z.h > a.z.l * a.z.h * 1.05 ? b : a)) : notes.reduce((a, b) => (b.gene < a.gene - 0.005 ? b : a));
  return { zone: { x: z.x * W, y: z.y * H, l: z.l * W, h: z.h * H }, place: z.place };
}

/** Les pixels BGRA d'une image réduite, comme les attendent les outils Apple Vision. */
function pourVision(toile: Canvas, cote: number) {
  const f = Math.min(1, cote / Math.max(toile.width, toile.height));
  const l = 2 * Math.round((toile.width * f) / 2), h = 2 * Math.round((toile.height * f) / 2);
  const petite = createCanvas(l, h);
  petite.getContext('2d').drawImage(toile, 0, 0, l, h);
  const pixels = petite.data();
  for (let i = 0; i < pixels.length; i += 4) [pixels[i], pixels[i + 2]] = [pixels[i + 2]!, pixels[i]!];
  return { l, h, pixels };
}

export async function chercherCalme(toile: Canvas) {
  const { l, h, pixels } = pourVision(toile, 640);
  const { sortie } = await lancer(await outilNatif('saillance'), [String(l), String(h)], { entree: pixels });
  const s = JSON.parse(sortie.toString()) as { largeur: number; hauteur: number; carte: number[] };
  return calmer(s.carte, s.largeur, s.hauteur, toile.width, toile.height);
}

/** La boîte qui réunit les visages d'une image : à plusieurs, aucun ne doit être couvert. Les passants lointains ne comptent pas. */
async function chercherVisage(toile: Canvas): Promise<Tete | null> {
  const { l, h, pixels } = pourVision(toile, 1280);
  const { sortie } = await lancer(await outilNatif('visages'), [String(l), String(h), '5'], { entree: pixels });
  const trouves = (JSON.parse(sortie.toString()) as { visages: Tete[] }[])[0]?.visages ?? [];
  const grand = Math.max(0, ...trouves.map((v) => v.hauteur));
  const tetes = trouves.filter((v) => v.hauteur >= 0.5 * grand).map(tete);
  if (!tetes.length) return null;
  const g = Math.min(...tetes.map((t) => t.g)), d = Math.max(...tetes.map((t) => t.d)), haut = Math.min(...tetes.map((t) => t.haut)), bas = Math.max(...tetes.map((t) => t.bas));
  // L'inverse de `tete`.
  const hauteur = (bas - haut) / 1.38;
  return { x: (g + d) / 2, y: haut + 0.78 * hauteur, largeur: (d - g) / 1.2, hauteur };
}

/** Netteté (variance du laplacien) pondérée par la clarté : ni flou, ni nuit, ni blanc brûlé. */
function note(toile: Canvas): number {
  const l = 192, h = Math.max(1, Math.round((l * toile.height) / toile.width));
  const x = createCanvas(l, h).getContext('2d');
  x.drawImage(toile, 0, 0, l, h);
  const p = x.getImageData(0, 0, l, h).data;
  const g = Float32Array.from({ length: l * h }, (_, i) => 0.2126 * p[i * 4]! + 0.7152 * p[i * 4 + 1]! + 0.0722 * p[i * 4 + 2]!);
  let somme = 0, carres = 0, clarte = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let u = 1; u < l - 1; u++) {
    const i = y * l + u;
    const v = 4 * g[i]! - g[i - 1]! - g[i + 1]! - g[i - l]! - g[i + l]!;
    somme += v; carres += v * v; clarte += g[i]!; n++;
  }
  clarte /= n;
  return (carres / n - (somme / n) ** 2) * Math.max(0, Math.min(1, clarte / 90, (240 - clarte) / 60));
}

/** Montage sans sous-titres ; quand la miniature porte son texte : sans ses textes ni les habillages `code` posés sur un plan. */
async function scenePour(nom: string, format: string, sansTextes: boolean, brouillon = false) {
  const m = await charger(nom, { format, brouillon });
  m.sousTitres = null;
  const avant = m.projet.calques;
  if (sansTextes) {
    const plans = m.projet.calques.filter((c) => (c.type === 'video' || c.type === 'image') && (c.largeur ?? 1) >= 0.9);
    // Un `code` sans plan derrière lui est un décor : il reste.
    const habille = (c: Calque) => plans.some((p) => p.debut <= c.debut + c.duree / 2 && c.debut + c.duree / 2 < p.debut + p.duree);
    m.projet = { ...m.projet, calques: m.projet.calques.filter((c) => c.type !== 'texte' && !(c.type === 'code' && habille(c))) };
  }
  return { m, scene: new Scene(m), retires: avant.filter((c) => !m.projet.calques.includes(c)) };
}

/** Ce que la miniature n'a pas gardé du montage, à dire à qui l'a demandée. */
function annonce(retires: Calque[]): { retires?: string[]; avertissement?: string } {
  if (!retires.length) return {};
  const noms = (type: Calque['type']) => retires.filter((c) => c.type === type).map((c) => `« ${c.id} »`).join(', ');
  const parts = [noms('code') && `habillages code ${noms('code')}`, noms('texte') && `textes ${noms('texte')}`].filter(Boolean);
  return { retires: retires.map((c) => c.id), avertissement: `Retirés de l’image pour laisser place à --texte : ${parts.join(' ; ')}` };
}

/** Netteté du visage de chaque image (absente sans visage), en une seule passe : les images à la suite dans une vidéo. */
async function noterVisages(toiles: Canvas[]): Promise<(number | undefined)[]> {
  const travail = mkdtempSync(join(tmpdir(), 'rude-visage-'));
  try {
    for (const [i, t] of toiles.entries()) writeFileSync(join(travail, `${String(i).padStart(3, '0')}.png`), await t.encode('png'));
    const film = join(travail, 'images.mp4');
    // Cinq images par seconde : la cadence de mesure de `visages`.
    await ffmpeg(['-framerate', '5', '-i', join(travail, '%03d.png'), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', film]);
    const notes: (number | undefined)[] = toiles.map(() => undefined);
    for (const v of await visages(film)) {
      const i = Math.round(v.t * 5), toile = toiles[i];
      if (!toile) continue;
      const l = Math.max(8, Math.round(v.largeur * toile.width)), h = Math.max(8, Math.round(v.hauteur * toile.height));
      const coupe = createCanvas(l, h);
      coupe.getContext('2d').drawImage(toile, v.x * toile.width - l / 2, v.y * toile.height - h / 2, l, h, 0, 0, l, h);
      // La taille compte : un visage minuscule ne fait pas une miniature.
      notes[i] = note(coupe) * Math.sqrt(v.hauteur);
    }
    return notes;
  } finally {
    rmSync(travail, { recursive: true, force: true });
  }
}

async function proposer(nom: string, format: string, sansTextes: boolean, sortie: string) {
  const { m, scene, retires } = await scenePour(nom, format, sansTextes, true);
  const total = m.images / m.ips, essais = Math.min(48, m.images);
  const vus: { t: number; note: number; toile: Canvas; visage?: boolean }[] = [];
  const f = (m.largeur > m.hauteur ? 480 : 270) / m.largeur;
  try {
    for (let i = 0; i < essais; i++) {
      const n = Math.floor(((i + 0.5) * m.images) / essais);
      const toile = await scene.image(n);
      const petite = createCanvas(Math.round(m.largeur * f), Math.round(m.hauteur * f));
      petite.getContext('2d').drawImage(toile, 0, 0, petite.width, petite.height);
      vus.push({ t: n / m.ips, note: note(toile), toile: petite });
    }
  } finally {
    scene.liberer();
  }
  // Une miniature vit d'un visage : les images où il est net passent devant.
  const nettete = await noterVisages(vus.map((v) => v.toile));
  vus.forEach((v, i) => { if (nettete[i] !== undefined) { v.visage = true; v.note = nettete[i]!; } });
  const retenus: typeof vus = [];
  for (const v of [...vus].sort((a, b) => Number(!!b.visage) - Number(!!a.visage) || b.note - a.note)) {
    if (retenus.length < 8 && retenus.every((r) => Math.abs(r.t - v.t) >= total / 16)) retenus.push(v);
  }
  const l = retenus[0]!.toile.width, h = retenus[0]!.toile.height, bord = 10, legende = 36, colonnes = 4;
  const c = createCanvas(colonnes * (l + bord) + bord, Math.ceil(retenus.length / colonnes) * (h + legende + bord) + bord);
  const x = c.getContext('2d');
  x.fillStyle = '#2b2b30';
  x.fillRect(0, 0, c.width, c.height);
  x.font = fonte(600, 22);
  x.fillStyle = '#ffffff';
  x.textAlign = 'center';
  retenus.forEach((r, i) => {
    const px = bord + (i % colonnes) * (l + bord), py = bord + Math.floor(i / colonnes) * (h + legende + bord);
    x.drawImage(r.toile, px, py);
    x.fillText(`n° ${i + 1} · --t ${r.t.toFixed(2)}`, px + l / 2, py + h + 25);
  });
  writeFileSync(sortie, await c.encode('png'));
  return { planche: sortie, temps: retenus.map((r) => Math.round(r.t * 100) / 100), ...annonce(retires) };
}

export async function vignette(nom: string, o: OptionsVignette = {}) {
  const p = lireProjet(nom);
  const style = (o.style ?? 'choc') as StyleVignette;
  if (!STYLES.includes(style)) throw new ErreurRude(`--style : ${STYLES.join(', ')}`);
  const formats = lireConfig().formats;
  const format = o.format ?? (p.format.hauteur > p.format.largeur ? 'short' : 'youtube');
  const f = formats[format];
  if (!f) throw new ErreurRude(`Format inconnu : ${format}`, `Formats : ${Object.keys(formats).join(', ')}`);
  if (o.t === 'auto') return proposer(nom, format, o.texte !== undefined, destination(nom, o.sortie, `${nom}-vignette-${format}-choix.png`));
  const place = o.place as Place | undefined;
  if (place && !PLACES.includes(place)) throw new ErreurRude(`--place : ${PLACES.join(', ')}`);
  const [W, H] = format === 'youtube' ? [1280, 720] as const : [f.largeur, f.hauteur] as const;
  const c = createCanvas(W, H);
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  let base: Canvas, absents: Calque[] = [];
  if (o.source) {
    const chemin = cheminMedia(nom, o.source);
    if (!existsSync(chemin)) throw new ErreurRude(`Fichier introuvable : ${chemin}`);
    const image = await loadImage(chemin).catch(() => { throw new ErreurRude(`--source attend une image : ${o.source}`, `rude extraire ${nom} --source ${o.source} --image --t 3`); });
    base = createCanvas(image.width, image.height);
    base.getContext('2d').drawImage(image, 0, 0);
  } else {
    const t = o.t;
    if (typeof t !== 'number' || !(t >= 0)) throw new ErreurRude('Donnez --t (secondes ou auto), ou --source <image>');
    const { m, scene, retires } = await scenePour(nom, format, o.texte !== undefined);
    absents = retires.filter((r) => r.debut <= t && t < r.debut + r.duree);
    try {
      base = await scene.image(Math.min(Math.round(t * m.ips), m.images - 1));
    } finally {
      scene.liberer();
    }
  }
  const texte = o.texte?.trim();
  const visage = texte ? await chercherVisage(base) : null;
  const cadre = cadrer(base.width, base.height, W, H, visage, place);
  x.drawImage(base, cadre.image.x, cadre.image.y, cadre.image.l, cadre.image.h);
  // Sans visage ni place imposée : à côté du sujet, cherché sur la miniature telle qu'elle est cadrée.
  const calme = texte && !visage && !place ? await chercherCalme(c) : null;
  const zone = calme?.zone ?? cadre.zone, cote = calme?.place ?? cadre.place;
  if (texte) titrer(x, texte, style, zone, cote);
  const fichier = destination(nom, o.sortie, `${nom}-vignette-${format}${o.texte ? `-${style}` : ''}.jpg`);
  let octets: Buffer, qualite = 94;
  do { octets = await c.encode('jpeg', qualite); qualite -= 6; } while (octets.length > 2_000_000 && qualite > 40);
  writeFileSync(fichier, octets);
  return { fichier, largeur: W, hauteur: H, octets: octets.length, ...(texte ? { visage: !!visage, ...(cote ? { place: cote } : {}) } : {}), ...annonce(absents) };
}

export const FORMATS_ANIMES = ['gif', 'webp', 'webm', 'mp4'] as const;

export async function gif(nom: string, o: { de: number; a: number; largeur?: number; format?: string; ips?: number; sortie?: string }) {
  const format = (o.format ?? 'gif') as (typeof FORMATS_ANIMES)[number];
  if (!FORMATS_ANIMES.includes(format)) throw new ErreurRude(`--format : ${FORMATS_ANIMES.join(', ')}`);
  const largeur = 2 * Math.round((o.largeur ?? 480) / 2);
  if (!(largeur >= 16 && largeur <= 3840)) throw new ErreurRude('--largeur : de 16 à 3840');
  if (format === 'webp') {
    const { sortie } = await lancer('ffmpeg', ['-hide_banner', '-encoders']);
    if (!sortie.toString().includes('libwebp_anim')) throw new ErreurRude('Ce ffmpeg n’a pas l’encodeur WebP animé', '--format gif, webm ou mp4');
  }
  const ips = o.ips ?? (format === 'gif' ? 15 : 30);
  if (!(ips >= 1 && ips <= 60)) throw new ErreurRude('--ips : de 1 à 60');
  if (o.sortie !== undefined && extname(o.sortie).toLowerCase() !== `.${format}`)
    throw new ErreurRude(`--sortie doit finir par .${format} : ${o.sortie}`, `Changez le nom, ou --format parmi ${FORMATS_ANIMES.join(', ')}`);
  // « -extrait » : `regarder` ne le prendra pas pour le dernier rendu. Choisi avant le rendu, pour refuser tout de suite.
  const fichier = destination(nom, o.sortie, `${nom}-extrait-${o.de}-${o.a}.${format}`);
  const travail = mkdtempSync(join(tmpdir(), 'rude-gif-'));
  try {
    const r = await rendre(nom, { de: o.de, a: o.a, sortie: join(travail, 'extrait.mp4') });
    const taille = `fps=${ips},scale=${largeur}:-2:flags=lanczos`;
    const reglages = {
      gif: ['-filter_complex', `${taille},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`, '-loop', '0'],
      webp: ['-vf', taille, '-c:v', 'libwebp_anim', '-quality', '75', '-loop', '0', '-an'],
      webm: ['-vf', taille, '-c:v', 'libvpx-vp9', '-crf', '34', '-b:v', '0', '-row-mt', '1', '-c:a', 'libopus', '-b:a', '96k'],
      mp4: ['-vf', `${taille},format=yuv420p`, '-c:v', 'libx264', '-crf', '23', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart'],
    };
    await ffmpeg(['-i', r.fichier, ...reglages[format], fichier]);
    const octets = statSync(fichier).size;
    return { fichier, duree: r.duree, largeur, octets, taille: octets < 1e6 ? `${Math.round(octets / 1e3)} Ko` : `${(octets / 1e6).toFixed(1)} Mo` };
  } finally {
    rmSync(travail, { recursive: true, force: true });
  }
}

export interface OptionsExtrait { source: string; image?: boolean; son?: boolean; t?: number; de?: number; a?: number }

export async function extraire(nom: string, o: OptionsExtrait): Promise<Media> {
  lireProjet(nom);
  const chemin = cheminMedia(nom, o.source);
  if (!existsSync(chemin)) throw new ErreurRude(`Fichier introuvable : ${o.source}`);
  const s = await sonder(chemin);
  const base = basename(o.source, extname(o.source));
  if (o.image && o.son) throw new ErreurRude('--image ou --son, pas les deux');
  const de = o.de ?? 0, a = Math.min(o.a ?? (s.duree || Infinity), s.duree || Infinity);
  let sortie: { chemin: string; relatif: string };
  let infos: { duree?: number; largeur?: number; hauteur?: number } = {};
  if (o.image) {
    if (!s.video) throw new ErreurRude(`Aucune image dans ${o.source}`);
    const t = o.t ?? 0;
    if (!(t >= 0 && (!s.duree || t < s.duree))) throw new ErreurRude(`--t ${t} hors de la source (${s.duree.toFixed(2)} s)`);
    sortie = nouveauMedia(nom, `${base}-${t}s`, 'png');
    // Une source HD sans étiquette est presque toujours en bt709.
    const { sortie: couleur } = await lancer('ffprobe', ['-v', 'error', '-select_streams', 'V:0', '-show_entries', 'stream=color_space', '-of', 'csv=p=0', chemin]);
    const matrice = /bt\d|smpte|fcc/.test(couleur.toString()) || s.video.hauteur < 720 || s.video.codec === 'png' ? '' : 'scale=in_color_matrix=bt709,';
    const filtre = ['-map', '0:V:0', '-vf', `${matrice}format=${s.video.alpha ? 'rgba' : 'rgb24'}`];
    await ffmpeg(['-ss', String(t), '-i', chemin, ...filtre, '-frames:v', '1', sortie.chemin]);
    // Passé la dernière image (le son peut durer plus longtemps) : c'est elle qu'on rend, chaque image écrasant la précédente.
    if (!existsSync(sortie.chemin)) await ffmpeg(['-ss', String(Math.max(0, t - 3)), '-i', chemin, ...filtre, '-update', '1', sortie.chemin]);
    if (!existsSync(sortie.chemin)) await ffmpeg(['-i', chemin, ...filtre, '-update', '1', sortie.chemin]);
  } else {
    if (!o.son && (o.de === undefined || o.a === undefined)) throw new ErreurRude('Que faut-il extraire ? --image --t 3, --son, ou --de 2 --a 5');
    if (!(de >= 0 && a > de)) throw new ErreurRude(`Extrait vide : de ${de} s à ${a} s`);
    if (o.son && !s.audio) throw new ErreurRude(`Aucun son dans ${o.source}`);
    if (!o.son && !s.video) throw new ErreurRude(`Aucune image dans ${o.source}`, 'Ajoutez --son pour un fichier sonore');
    const bornes = ['-ss', String(de), '-i', chemin, ...(Number.isFinite(a) ? ['-t', String(a - de)] : [])];
    const coupe = o.de !== undefined || o.a !== undefined ? `-${de}-${a}` : '';
    if (o.son) {
      sortie = nouveauMedia(nom, `${base}${coupe}`, 'wav');
      await ffmpeg([...bornes, '-map', '0:a:0', '-vn', '-c:a', 'pcm_s16le', '-ar', '48000', sortie.chemin]);
    } else {
      // Réencodé : une copie des flux ne couperait qu'aux images clés.
      const alpha = s.video!.alpha;
      sortie = nouveauMedia(nom, `${base}${coupe}`, alpha ? 'mov' : 'mp4');
      await ffmpeg([...bornes, '-map', '0:V:0', '-map', '0:a:0?',
        ...(alpha ? ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-c:a', 'pcm_s16le']
          : ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart']),
        sortie.chemin]);
    }
  }
  const produit = await sonder(sortie.chemin);
  // Moins d'une image entre --de et --a : ffmpeg réussit sans piste vidéo.
  if (!o.son && !produit.video) {
    rmSync(sortie.chemin, { force: true });
    throw new ErreurRude(`Aucune image entre ${de} s et ${a} s : extrait plus court qu’une image`, 'Élargissez --de / --a');
  }
  infos = { ...(o.image ? {} : { duree: produit.duree }), ...(produit.video ? { largeur: produit.video.largeur, hauteur: produit.video.hauteur } : {}) };
  ecrireFiche(sortie.chemin, { fichier: sortie.relatif, outil: 'extraire', cree: new Date().toISOString(), ...infos, demande: { ...o } });
  return { source: sortie.relatif, chemin: sortie.chemin, ...infos };
}

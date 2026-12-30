// Visages d'une vidéo (Apple Vision) et cadre mobile qui les suit : une caméra calme, qui ne bouge que s'il le faut.
import { existsSync } from 'node:fs';
import { ErreurRude } from '../noyau/erreurs.ts';
import type { Analyse, CleCadre, Courbe } from '../noyau/types.ts';
import { enChaine, fluxVideo, outilNatif } from '../generation/detourage-video.ts';
import { borner, courber } from '../rendu/animation.ts';
import { fenetreDeBase } from '../rendu/cadre.ts';

type Visage = Analyse['visages'][number];
type Boite = Omit<Visage, 't'> & { confiance: number };
interface Mesure { t: number; visages: Boite[] }

const CADENCE = 5;
const rond = (v: number) => Math.round(v * 1e4) / 1e4;

/** Relie les détections d'une mesure à l'autre et garde la personne la plus présente. */
export function visagePrincipal(mesures: Mesure[]): Analyse['visages'] {
  const pistes: { points: (Boite & { t: number })[]; poids: number; aire: number }[] = [];
  for (const { t, visages } of mesures) {
    // Les couples les plus proches d'abord : une grosse détection isolée ne vole pas la piste d'un autre.
    const couples = visages.flatMap((v) => pistes.flatMap((p) => {
      const d = p.points.at(-1)!;
      const rapport = v.hauteur / d.hauteur;
      const distance = Math.hypot(v.x - d.x, v.y - d.y) / Math.max(v.hauteur, d.hauteur);
      return t - d.t <= 1.5 && rapport > 0.6 && rapport < 1.7 && distance < 1.2 ? [{ v, p, distance }] : [];
    })).sort((a, b) => a.distance - b.distance);
    const suite = new Map<Boite, (typeof pistes)[number]>();
    const prises = new Set<(typeof pistes)[number]>();
    for (const { v, p } of couples) {
      if (suite.has(v) || prises.has(p)) continue;
      suite.set(v, p);
      prises.add(p);
    }
    for (const v of visages) {
      let p = suite.get(v);
      if (!p) pistes.push((p = { points: [], poids: 0, aire: 0 }));
      p.points.push({ t, ...v });
      p.poids += v.largeur * v.hauteur * v.confiance;
      p.aire = Math.max(p.aire, v.largeur * v.hauteur);
    }
  }
  pistes.sort((a, b) => b.poids - a.poids);
  const chef = pistes[0];
  if (!chef) return [];
  // La même personne, sortie puis revenue : d'autres pistes de taille voisine, à d'autres moments.
  const garde = new Map(chef.points.map((p) => [p.t, p]));
  for (const p of pistes.slice(1)) {
    if (p.aire > chef.aire * 0.4 && p.points.length >= 3 && p.points.every((q) => !garde.has(q.t))) {
      for (const q of p.points) garde.set(q.t, q);
    }
  }
  return [...garde.values()].sort((a, b) => a.t - b.t)
    .map(({ t, x, y, largeur, hauteur }) => ({ t: rond(t), x: rond(x), y: rond(y), largeur: rond(largeur), hauteur: rond(hauteur) }));
}

/** Visage principal d'une vidéo ou d'une image, environ 5 mesures par seconde, temps de la source. */
export async function visages(chemin: string): Promise<Analyse['visages']> {
  if (!existsSync(chemin)) throw new ErreurRude(`Fichier introuvable : ${chemin}`);
  const flux = await fluxVideo(chemin);
  const reduction = Math.min(1, 1280 / Math.max(flux.largeur, flux.hauteur));
  const largeur = 2 * Math.round((flux.largeur * reduction) / 2), hauteur = 2 * Math.round((flux.hauteur * reduction) / 2);
  const image = /\.(png|jpe?g|webp|heic|tiff?|bmp)$/i.test(chemin);
  const binaire = await outilNatif('visages');
  const { sortie } = await enChaine([
    ['ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', chemin, '-map', '0:V:0',
      '-vf', `${image ? '' : `fps=${CADENCE}:start_time=0:round=up,`}scale=${largeur}:${hauteur},format=bgra`, '-f', 'rawvideo', 'pipe:1']],
    [binaire, [String(largeur), String(hauteur), String(CADENCE)]],
  ]);
  return visagePrincipal(JSON.parse(sortie.toString()) as Mesure[]);
}

/**
 * Corde tendue : le trajet le plus court qui reste à moins de `jeu` de la cible. Il ne bouge pas tant que
 * la cible reste dans la zone morte, et va droit quand elle en sort.
 */
function tendre(cible: number[], jeu: number): number[] {
  const p = [...cible], n = p.length;
  for (let tour = 0; tour < 20_000; tour++) {
    let change = 0;
    for (let i = 0; i < n; i++) {
      const voisins = ((p[i - 1] ?? p[i + 1] ?? p[i]!) + (p[i + 1] ?? p[i - 1] ?? p[i]!)) / 2;
      const v = borner(voisins, cible[i]! - jeu, cible[i]! + jeu);
      change = Math.max(change, Math.abs(v - p[i]!));
      p[i] = v;
    }
    if (change < 1e-6) break;
  }
  return p;
}

/** Moyenne gaussienne (environ 0,3 s) : arrondit les départs et les arrivées. */
function adoucir(v: number[]): number[] {
  const poids = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((k) => [k, Math.exp(-(k * k) / (2 * 1.6 * 1.6))] as const);
  const total = poids.reduce((s, [, p]) => s + p, 0);
  return v.map((_, i) => poids.reduce((s, [k, p]) => s + p * v[borner(i + k, 0, v.length - 1)]!, 0) / total);
}

const mediane = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;

/**
 * Peu de clés : un arrêt tient en une clé ; un déplacement entre deux arrêts en une seule courbe douce
 * quand elle reste dans la zone morte ; sinon (longue marche) en quelques segments droits.
 */
function clesDe(t: number[], x: number[], y: number[], l: number, h: number): { i: number; courbe?: Courbe }[] {
  const n = t.length;
  const immobile = (k: number) => Math.abs(x[k + 1]! - x[k]!) < 0.004 * l && Math.abs(y[k + 1]! - y[k]!) < 0.004 * h;
  /** Plus grand écart, en parts de la fenêtre, entre le trajet i → j et les mesures. */
  const ecart = (i: number, j: number, courbe: Courbe) => {
    let pire = 0;
    for (let k = i + 1; k < j; k++) {
      const p = courber(courbe, (t[k]! - t[i]!) / (t[j]! - t[i]!));
      pire = Math.max(pire, Math.abs(x[i]! + (x[j]! - x[i]!) * p - x[k]!) / l, Math.abs(y[i]! + (y[j]! - y[i]!) * p - y[k]!) / h);
    }
    return pire;
  };
  const cles: { i: number; courbe?: Courbe }[] = [{ i: 0 }];
  const dernier = () => cles.at(-1)!.i;
  for (let a = 0; a < n - 1;) {
    const arret = immobile(a);
    let b = a + 1;
    while (b < n - 1 && immobile(b) === arret) b++;
    if (!arret) {
      // Déborder un peu sur les arrêts voisins laisse à la courbe le temps de démarrer et de se poser.
      let choix: [number, number] | null = null, meilleur = 0.07;
      for (let m = 0; m <= 3; m++) {
        const i = Math.max(cles.at(-2)?.i ?? 0, a - m), j = Math.min(n - 1, b + m);
        const e = ecart(i, j, 'douce');
        if (e < meilleur) { meilleur = e; choix = [i, j]; }
      }
      if (choix) {
        while (cles.length > 1 && dernier() >= choix[0]) cles.pop();
        if (choix[0] > dernier()) cles.push({ i: choix[0] });
        cles.push({ i: choix[1], courbe: 'douce' });
      } else {
        for (let i = Math.max(a, dernier()); i < b;) {
          let j = i + 1;
          while (j < b && ecart(i, j + 1, 'lineaire') <= 0.012) j++;
          cles.push({ i: j });
          i = j;
        }
      }
    }
    a = Math.max(b, dernier());
  }
  // Le dernier arrêt n'a pas besoin de clé : la précédente est tenue.
  const fin = cles.at(-1)!.i;
  if (x.slice(fin).some((v) => Math.abs(v - x[fin]!) > 0.004 * l) || y.slice(fin).some((v) => Math.abs(v - y[fin]!) > 0.004 * h)) cles.push({ i: n - 1 });
  return cles;
}

/**
 * Cadre qui suit le visage dans un extrait de `duree` secondes commençant à `depart`.
 * `zoom` absent : 1, à peine resserré (1,2 au plus) s'il le faut pour placer le regard au tiers supérieur.
 */
export function cadreVisage(
  mesures: Analyse['visages'],
  o: { depart: number; duree: number; source: { largeur: number; hauteur: number }; cadre: { largeur: number; hauteur: number }; zoom?: number },
): CleCadre[] {
  const base = fenetreDeBase({ l: o.cadre.largeur, h: o.cadre.hauteur }, o.source);
  const vus = mesures.filter((v) => v.t >= o.depart - 0.5 && v.t <= o.depart + o.duree + 0.5).sort((a, b) => a.t - b.t);
  if (!vus.length) return [{ t: 0, zoom: Math.max(1, o.zoom ?? 1), x: 0.5, y: 0.5 }];

  const taille = mediane(vus.map((v) => v.hauteur));
  // Le rectangle de Vision va des sourcils (un peu au-dessus) au menton : les yeux sont sous son bord haut.
  const regard = (v: Visage) => v.y - 0.1 * v.hauteur;
  const yeux = mediane(vus.map(regard));
  let zoom = o.zoom;
  if (zoom === undefined) {
    const voulu = Math.max(base.h / (3 * yeux), ((2 / 3) * base.h) / (1 - yeux));
    // Jamais au point qu'un visage déjà grand remplisse l'image.
    zoom = Math.min(voulu, 1.2, (0.4 * base.h) / taille);
  }
  zoom = Math.max(1, zoom);
  const l = base.l / zoom, h = base.h / zoom;

  // Échantillons réguliers sur la durée du calque, en comblant les mesures manquantes.
  const pas = 1 / CADENCE;
  const n = Math.max(1, Math.round(o.duree / pas)) + 1;
  const temps = Array.from({ length: n }, (_, i) => Math.min(o.duree, i * pas));
  let j = 0;
  const cibles = temps.map((t) => {
    const s = o.depart + t;
    while (j < vus.length - 2 && vus[j + 1]!.t <= s) j++;
    const a = vus[j]!, b = vus[j + 1] ?? a;
    const p = b.t > a.t ? borner((s - a.t) / (b.t - a.t)) : 0;
    const m = (cle: 'x' | 'y' | 'hauteur') => a[cle] + (b[cle] - a[cle]) * p;
    const v = { t: s, x: m('x'), y: m('y'), largeur: a.largeur, hauteur: m('hauteur') };
    // Regard au tiers, sans jamais couper le haut de la tête (cheveux compris) ni sortir de la source.
    const cy = Math.min(regard(v) + h / 6, v.y - 0.85 * v.hauteur - 0.04 * h + h / 2);
    return { x: borner(v.x, l / 2, 1 - l / 2), y: borner(cy, h / 2, 1 - h / 2) };
  });
  // Une mesure isolée et fausse ne doit pas faire bouger la caméra.
  const filtre = (cle: 'x' | 'y') => cibles.map((c, i) => mediane([cibles[i - 1]?.[cle] ?? c[cle], c[cle], cibles[i + 1]?.[cle] ?? c[cle]]));
  const xs = filtre('x'), ys = filtre('y');

  // Un saut (coupe, changement de place) se suit par une coupe, pas par un panoramique.
  const morceaux: [number, number][] = [];
  let debut = 0;
  for (let i = 1; i <= n; i++) {
    if (i === n || Math.abs(xs[i]! - xs[i - 1]!) > 0.4 * l || Math.abs(ys[i]! - ys[i - 1]!) > 0.4 * h) {
      morceaux.push([debut, i]);
      debut = i;
    }
  }

  const cles: CleCadre[] = [];
  for (const [a, b] of morceaux) {
    const t = temps.slice(a, b);
    const x = adoucir(tendre(xs.slice(a, b), 0.06 * l)), y = adoucir(tendre(ys.slice(a, b), 0.04 * h));
    const cle = (i: number, instant: number, courbe?: Courbe): CleCadre => ({
      t: rond(instant), zoom: rond(zoom), x: rond(borner(x[i]!, l / 2, 1 - l / 2)), y: rond(borner(y[i]!, h / 2, 1 - h / 2)),
      ...(courbe && courbe !== 'lineaire' ? { courbe } : {}),
    });
    const trajet = clesDe(t, x, y, l, h);
    if (a > 0) {
      const coupe = temps[a]! - pas / 2;
      const avant = cles.at(-1)!;
      cles.push({ t: rond(coupe - 0.001), zoom: avant.zoom, x: avant.x, y: avant.y }, cle(0, coupe));
    }
    for (const { i, courbe } of trajet) if (!(a > 0 && i === 0)) cles.push(cle(i, t[i]!, courbe));
  }
  return cles;
}

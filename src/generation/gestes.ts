// Gestes d'un modèle articulé : un module du projet donne la pose à chaque instant, Blender l'applique.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { cheminMedia } from '../noyau/projet.ts';
import type { InfosSon } from '../noyau/types.ts';
import { ecouter } from '../montage/rythme.ts';
import '../rendu/alias.ts'; // `rude/anime`
import { sonA } from '../rendu/rythme.ts';

/** x, y, z : degrés autour des axes du modèle au repos, en plus de ceux du parent. dx, dy, dz : déplacement, dans l'unité du modèle. */
export interface Geste { x?: number; y?: number; z?: number; dx?: number; dy?: number; dz?: number }
export type Pose = Record<string, Geste>;
export type Point = [number, number, number];
export interface InfosPose { t: number; p: number; duree: number; image: number; parametres: Record<string, unknown>; son?: InfosSon; corps: Corps }
export interface Gestes {
  /** Os tenus à leur place (pieds) : le reste de la jambe se plie pour suivre. */
  ancres: string[];
  poses: Pose[];
  /** Pieds au sol à chaque image : la mesure du glissement s'y fait. */
  appuis: string[][];
  /** Chemin parcouru au sol, déduit des pieds posés (modules qui exportent `avance`). */
  avance?: [number, number][];
  /** Orientation du personnage, en degrés : 90 le met de profil, marchant vers la droite de l'image. */
  cap?: number;
}

/** Mensurations du modèle articulé : de quoi écrire des gestes qui vont à un petit comme à un grand. */
export interface Corps {
  /** Articulations au repos, dans le repère des gestes. */
  os: Record<string, Point>;
  /** Longueur cuisse + tibia, hauteur de la hanche au-dessus de la cheville, longueur bras + avant-bras, hauteur totale. */
  jambe: number; hanche: number; bras: number; hauteur: number;
  /** Angles du bras et de l'avant-bras qui amènent le poignet à `cible`, le coude du côté de `coude` (direction). */
  /** `doigts` : direction voulue de la main ; sans elle, la main suit l'avant-bras. */
  viser(cote: 'G' | 'D', cible: Point, coude?: Point, doigts?: Point): { bras: Geste; avantbras: Geste; main: Geste };
}

const moins = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const plus = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const fois = (a: Point, k: number): Point => [a[0] * k, a[1] * k, a[2] * k];
const scalaire = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const croix = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norme = (a: Point) => Math.hypot(...a);
const unite = (a: Point): Point => fois(a, 1 / (norme(a) || 1));

type Quat = [number, number, number, number]; // w, x, y, z
const produit = ([a, b, c, d]: Quat, [e, f, g, h]: Quat): Quat => [a * e - b * f - c * g - d * h, a * f + b * e + c * h - d * g, a * g - b * h + c * e + d * f, a * h + b * g - c * f + d * e];
/** La plus courte rotation qui amène la direction u sur v. */
function entre(u: Point, v: Point): Quat {
  const [a, b] = [unite(u), unite(v)], [x, y, z] = croix(a, b), w = 1 + scalaire(a, b);
  const n = Math.hypot(w, x, y, z);
  return n < 1e-6 ? [0, 0, 0, 1] : [w / n, x / n, y / n, z / n];
}
const tourner = (q: Quat, v: Point): Point => { const r = produit(produit(q, [0, ...v]), [q[0], -q[1], -q[2], -q[3]]); return [r[1], r[2], r[3]]; };
/** Angles x puis y puis z, comme les lit blender/scene.py. */
function angles([w, x, y, z]: Quat): Geste {
  const deg = 180 / Math.PI;
  return {
    x: Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * deg,
    y: Math.asin(Math.max(-1, Math.min(1, 2 * (w * y - z * x)))) * deg,
    z: Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * deg,
  };
}

/** Articulations et hauteur d'un .glb, ramenées au repère de Blender (z vers le haut, face vers -y). */
export function lireOs(chemin: string): { os: Record<string, Point>; hauteur: number } {
  const b = readFileSync(chemin);
  if (b.length < 20 || b.toString('ascii', 0, 4) !== 'glTF') return { os: {}, hauteur: 0 };
  interface Noeud { name?: string; children?: number[]; translation?: Point; rotation?: [number, number, number, number]; scale?: Point; matrix?: number[] }
  const g = JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12))) as {
    nodes?: Noeud[]; skins?: { joints: number[] }[]; accessors?: { min?: number[]; max?: number[] }[]; meshes?: { primitives: { attributes: { POSITION: number } }[] }[];
  };
  const noeuds = g.nodes ?? [], joints = new Set(g.skins?.flatMap((s) => s.joints) ?? []);
  const enfants = new Set(noeuds.flatMap((n) => n.children ?? []));
  const os: Record<string, Point> = {};
  const descendre = (i: number, place: Point, tour: Quat, echelle: number) => {
    const n = noeuds[i]!, [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
    const ici = plus(place, tourner(tour, fois(n.translation ?? [0, 0, 0], echelle)));
    if (joints.has(i) && n.name) os[n.name] = [ici[0], -ici[2], ici[1]];
    for (const e of n.children ?? []) descendre(e, ici, produit(tour, [w, x, y, z]), echelle * (n.scale?.[0] ?? 1));
  };
  noeuds.forEach((_, i) => { if (!enfants.has(i)) descendre(i, [0, 0, 0], [1, 0, 0, 0], 1); });
  const boites = (g.meshes ?? []).flatMap((m) => m.primitives.map((p) => g.accessors?.[p.attributes.POSITION]));
  const hauteur = Math.max(0, ...boites.map((a) => a?.max?.[1] ?? 0)) - Math.min(0, ...boites.map((a) => a?.min?.[1] ?? 0));
  return { os, hauteur };
}

/** Le personnage en ciré : sert de mesure quand le modèle manque ou n'a pas ces os. */
const OS_TYPE: Record<string, Point> = {
  tete: [0, 0.04, 1.39], 'bras.G': [0.22, 0.05, 1.27], 'avantbras.G': [0.31, 0.05, 1.03], 'main.G': [0.36, 0.04, 0.83],
  'bras.D': [-0.22, 0.05, 1.27], 'avantbras.D': [-0.31, 0.05, 1.03], 'main.D': [-0.36, 0.04, 0.83],
  'cuisse.G': [0.145, 0.06, 0.6], 'tibia.G': [0.145, 0.045, 0.36], 'pied.G': [0.15, 0.09, 0.13],
  'cuisse.D': [-0.145, 0.06, 0.6], 'tibia.D': [-0.145, 0.045, 0.36], 'pied.D': [-0.15, 0.09, 0.13],
};

export function mesurerCorps(chemin?: string): Corps {
  const lu = chemin ? lireOs(chemin) : { os: {}, hauteur: 0 };
  const os: Record<string, Point> = { ...OS_TYPE, ...lu.os };
  const longueur = (a: string, b: string) => norme(moins(os[b]!, os[a]!));
  return {
    os,
    jambe: longueur('cuisse.G', 'tibia.G') + longueur('tibia.G', 'pied.G'),
    hanche: os['cuisse.G']![2] - os['pied.G']![2],
    bras: longueur('bras.G', 'avantbras.G') + longueur('avantbras.G', 'main.G'),
    hauteur: lu.hauteur || 2,
    viser(cote, cible, coude, doigts) {
      const [s, e, m] = [os[`bras.${cote}`]!, os[`avantbras.${cote}`]!, os[`main.${cote}`]!];
      const a = norme(moins(e, s)), b = norme(moins(m, e)), vers = moins(cible, s);
      const d = Math.max(Math.abs(a - b) * 1.01, Math.min(norme(vers), (a + b) * 0.995)), u = unite(vers);
      // Le coude reste dans le plan de la cible et de la direction voulue : en dehors et vers le bas par défaut.
      const voulu = coude ?? [cote === 'G' ? 1 : -1, 0.4, -0.8];
      const w = unite(moins(voulu, fois(u, scalaire(voulu, u))));
      const long = (a * a + d * d - b * b) / (2 * d), ecart = Math.sqrt(Math.max(0, a * a - long * long));
      const e2 = plus(s, plus(fois(u, long), fois(w, ecart)));
      const q = entre(moins(e, s), moins(e2, s)), inverse: Quat = [q[0], -q[1], -q[2], -q[3]];
      const qa = entre(moins(m, e), tourner(inverse, moins(plus(s, fois(u, d)), e2)));
      let main: Geste = { x: 0, y: 0, z: 0 };
      if (doigts) {
        const total = produit(q, qa);
        main = angles(entre(moins(m, e), tourner([total[0], -total[1], -total[2], -total[3]], doigts)));
      }
      return { bras: angles(q), avantbras: angles(qa), main };
    },
  };
}

const CLES = new Set(['x', 'y', 'z', 'dx', 'dy', 'dz']);
const doux = (x: number) => { const p = Math.min(1, Math.max(0, x)); return p * p * (3 - 2 * p); };

interface Module { pose?: (infos: InfosPose) => Pose; ancres?: string[]; avance?: boolean }

/** « marcher.mjs,saluer.mjs@3 » : chaque module, et la seconde du plan où il prend la suite. */
export function lireSuite(gestes: string): { fichier: string; debut: number }[] {
  const suite = gestes.split(',').map((morceau, i) => {
    const [fichier, a] = morceau.trim().split('@') as [string, string?];
    const debut = a === undefined ? 0 : Number(a);
    if (i && a === undefined) throw new ErreurRude(`Enchaînement : « ${fichier} » n’a pas d’heure`, 'Forme : marcher.mjs,saluer.mjs@3 (seconde où le second prend la suite).');
    return { fichier, debut };
  });
  if (suite.some((s, i) => !s.fichier || !Number.isFinite(s.debut) || (i ? s.debut <= suite[i - 1]!.debut : s.debut !== 0))) {
    throw new ErreurRude(`Enchaînement invalide : ${gestes}`, 'Heures croissantes, le premier module sans heure : marcher.mjs,saluer.mjs@3');
  }
  return suite;
}

/** Fondu de deux poses. Un pied qui change de place ne traîne pas au sol : il fait un pas, le gauche puis le droit. */
function fondre(a: Pose, b: Pose, w: number, ancres: string[], pas: number): Pose {
  const sortie: Pose = {};
  for (const os of new Set([...Object.keys(a), ...Object.keys(b), ...ancres])) {
    const ga = a[os] ?? {}, gb = b[os] ?? {};
    const rang = ancres.indexOf(os);
    const loin = rang >= 0 && Math.hypot((gb.dx ?? 0) - (ga.dx ?? 0), (gb.dy ?? 0) - (ga.dy ?? 0)) > pas / 10;
    const q = loin ? Math.min(1, Math.max(0, w * 2 - (rang % 2))) : w, k = doux(q);
    const g: Geste = {};
    for (const cle of CLES as Set<keyof Geste>) if (ga[cle] !== undefined || gb[cle] !== undefined) g[cle] = (ga[cle] ?? 0) * (1 - k) + (gb[cle] ?? 0) * k;
    if (loin) g.dz = (g.dz ?? 0) + pas * Math.sin(Math.PI * q);
    sortie[os] = g;
  }
  return sortie;
}

export async function calculerGestes(nom: string, d: { glb?: string; gestes?: string; son?: string; debut?: number; parametres?: Record<string, unknown> }, images: number, ips: number): Promise<Gestes> {
  const suite = lireSuite(d.gestes!).map((s) => {
    const chemin = cheminMedia(nom, s.fichier);
    if (!existsSync(chemin)) throw new ErreurRude(`Gestes introuvables : ${s.fichier}`, 'Chemin relatif au projet. Modèle à copier : exemples/danse.mjs');
    return { ...s, chemin };
  });
  const parametres = d.parametres ?? {};
  const fondu = Number(parametres.fondu ?? 0.6), cap = Number(parametres.cap ?? 0);
  if (!(fondu > 0) || !Number.isFinite(cap)) throw new ErreurRude('Paramètres invalides : « fondu » est un nombre de secondes positif, « cap » des degrés');
  const ecoute = ecouter(nom, d.son, d.debut);
  const attaques = ecoute?.rythme.attaques.map((a) => a.t) ?? [];
  const corps = mesurerCorps(d.glb === undefined ? undefined : cheminMedia(nom, d.glb));
  const duree = images / ips;
  const poses: Pose[] = [];
  try {
    const modules = await Promise.all(suite.map(async (s) => {
      const module = (await import(`${pathToFileURL(s.chemin).href}?v=${statSync(s.chemin).mtimeMs}`)) as Module;
      if (typeof module.pose !== 'function') throw new Error(`${s.fichier} : le module doit exporter une fonction « pose(infos) »`);
      return module as Module & { pose: NonNullable<Module['pose']> };
    }));
    const ancres = [...new Set(modules.flatMap((m) => m.ancres ?? []))];
    /** La pose du module i à la seconde t du plan : son temps à lui commence à son entrée. */
    const lire = (i: number, t: number): Pose => {
      const local = t - suite[i]!.debut, long = (suite[i + 1]?.debut ?? duree) - suite[i]!.debut;
      const son = ecoute ? sonA(ecoute.rythme, attaques, ecoute.piste, ecoute.debut + t) : undefined;
      // Comptés en images : un module seul reçoit exactement les mêmes valeurs qu'avant les enchaînements.
      const n = Math.round(long * ips), image = Math.round(local * ips);
      const pose = modules[i]!.pose({ t: local, p: n > 1 ? Math.min(1, image / (n - 1)) : 0, duree: long, image, parametres, corps, ...(son ? { son } : {}) });
      const copie: Pose = {};
      for (const [os, geste] of Object.entries(pose ?? {})) {
        for (const [cle, v] of Object.entries(geste)) {
          if (!CLES.has(cle) || !Number.isFinite(v)) throw new Error(`à t=${t.toFixed(2)} s, ${os}.${cle} = ${String(v)} : attendu x, y, z, dx, dy ou dz, et un nombre`);
        }
        copie[os] = { ...geste };
      }
      return copie;
    };
    for (let image = 0; image < images; image++) {
      const t = image / ips;
      const i = suite.findLastIndex((s) => s.debut <= t + 1e-9);
      const depuis = t - suite[i]!.debut;
      if (i === 0 || depuis >= fondu) { poses.push(lire(i, t)); continue; }
      // Les pieds partent de là où ils étaient à l'entrée et vont là où le module suivant les posera ; le reste continue de bouger.
      const avant = lire(i - 1, t), arrivee = lire(i, suite[i]!.debut + fondu), apres = lire(i, t);
      const depart = lire(i - 1, suite[i]!.debut);
      for (const os of ancres) { avant[os] = depart[os] ?? {}; apres[os] = arrivee[os] ?? {}; }
      poses.push(fondre(avant, apres, depuis / fondu, ancres, corps.jambe * 0.12));
    }
    const sol = corps.hauteur * 0.002;
    const appuis = poses.map((p) => ancres.filter((n) => n.startsWith('pied') && (p[n]?.dz ?? 0) <= sol));
    const gestes: Gestes = { ancres, poses, appuis, ...(cap ? { cap } : {}) };
    if (modules.some((m) => m.avance)) gestes.avance = avancer(poses, appuis);
    return gestes;
  } catch (e) {
    throw new ErreurRude(`Gestes « ${d.gestes} » : ${messageDe(e)}`);
  }
}

/** Un pied posé ne bouge pas : ce qu'il recule par rapport au corps, c'est le corps qui l'avance. En l'air, on garde l'élan. */
export function avancer(poses: Pose[], appuis: string[][]): [number, number][] {
  let x = 0, y = 0, vx = 0, vy = 0;
  return poses.map((pose, i) => {
    if (i) {
      const tenus = appuis[i]!.filter((n) => appuis[i - 1]!.includes(n));
      if (tenus.length) {
        const recul = (cle: 'dx' | 'dy') => tenus.reduce((s, n) => s + (pose[n]?.[cle] ?? 0) - (poses[i - 1]![n]?.[cle] ?? 0), 0) / tenus.length;
        [vx, vy] = [-recul('dx'), -recul('dy')];
      }
      x += vx; y += vy;
    }
    return [x, y];
  });
}

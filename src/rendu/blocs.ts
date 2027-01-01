// Les blocs composés de `rude/infographie` : graphiques, code, conversation, appareils, chronologie, tableau, listes.
// Même repère que les autres éléments : origine au centre du bloc, unités de la scène. Tout dépend de t.
import type { Canvas, Image, SKRSContext2D } from '@napi-rs/canvas';
import { ErreurRude } from '../noyau/erreurs.ts';
import { borner, courber, melanger } from './animation.ts';
import { couper } from './texte.ts';
import { degrade, ecrire, largeurTexte, ligne, partie, plaque, rectangle, type Theme } from './traces.ts';

export interface NoeudBloc {
  e: Record<string, any>;
  nom: string;
  debut: number;
  clair: boolean;
  /** Mise en page, calculée à la première image. */
  calcul?: any;
}

export interface Outils { theme: Theme; image: Image | Canvas | undefined }

export interface Bloc {
  cles: string[];
  etats?: string[];
  verifier(e: Record<string, any>, echec: (m: string) => never): void;
  dimensions(n: NoeudBloc, theme: Theme): [number, number];
  dessiner(ctx: SKRSContext2D, n: NoeudBloc, o: Outils, pose: Record<string, number>, t: number): void;
}

const MONO = 'Space Mono';
const PALETTE = ['#4f8cff', '#23b169', '#b57bff', '#ffd166', '#5ad1c9', '#ff7eb3'];

// ── Outils ──────────────────────────────────────────────────────────────────

type Align = 'gauche' | 'centre' | 'droite';

function mot(ctx: SKRSContext2D, s: string, x: number, y: number, px: number, graisse: number, police: string, couleur: string | [string, string], align: Align = 'gauche'): number {
  if (!s) return 0;
  const l = largeurTexte(s, graisse, px, police);
  ecrire(ctx, s, align === 'gauche' ? x : align === 'droite' ? x - l : x - l / 2, y, px, graisse, police, couleur, l);
  return l;
}

/** La plus grande taille (au plus `px`) à laquelle le texte tient sur `largeur`. */
const ajuster = (s: string, px: number, graisse: number, police: string, largeur: number) =>
  Math.min(px, (px * largeur) / Math.max(1, largeurTexte(s, graisse, px, police)));

/** La ponctuation double du français ne part jamais seule à la ligne. */
export const insecables = (s: string) => s.replace(/ ([?!:;»%])/g, '\u00a0$1').replace(/« /g, '«\u00a0');

const lignesDe = (s: string, px: number, graisse: number, police: string, largeur: number) =>
  couper(insecables(s), { police, graisse, px: 100, couleur: '' }, (largeur * 100) / px);

const encre = (theme: Theme, clair: boolean) => ({
  texte: clair ? theme.encre : theme.texte,
  doux: clair ? theme.encreDouce : theme.texteDoux,
  voile: (a: number) => (clair ? `rgba(24,32,51,${a})` : `rgba(255,255,255,${a})`),
});

const nombre = (v: number, decimales: number) =>
  new Intl.NumberFormat('fr-FR', { minimumFractionDigits: decimales, maximumFractionDigits: decimales }).format(v).replaceAll('\u202f', '\u00a0');

const chiffre = (e: Record<string, any>, v: number) => `${e['avant'] ?? ''}${nombre(v, e['decimales'] ?? 0)}${e['apres'] ?? ''}`;

/** Entrée d'un morceau : 0 avant `t0`, 1 après `duree`. */
const pop = (t: number, t0: number, duree = 0.35) => courber('sortie', (t - t0) / duree);

function disque(ctx: SKRSContext2D, x: number, y: number, r: number, couleur: string | CanvasGradient): void {
  ctx.fillStyle = couleur;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, 2 * Math.PI);
  ctx.fill();
}

function pave(ctx: SKRSContext2D, x: number, y: number, l: number, h: number, r: number, couleur: string | CanvasGradient): void {
  if (l <= 0 || h <= 0) return;
  ctx.fillStyle = couleur;
  ctx.beginPath();
  ctx.roundRect(x, y, l, h, Math.max(0, Math.min(r, l / 2, h / 2)));
  ctx.fill();
}

/** Disque vert coché ou disque rouge barré, qui se dessine avec `p`. */
function marque(ctx: SKRSContext2D, theme: Theme, x: number, y: number, d: number, oui: boolean, p: number): void {
  if (p <= 0) return;
  disque(ctx, x, y, (d / 2) * courber('sortie', p / 0.4), oui ? theme.ok : theme.alerte);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = d * 0.11;
  ctx.lineCap = ctx.lineJoin = 'round';
  const traits: [number, number][][] = oui
    ? [[[-0.22, 0.01], [-0.06, 0.17], [0.23, -0.15]]]
    : [[[-0.16, -0.16], [0.16, 0.16]], [[0.16, -0.16], [-0.16, 0.16]]];
  for (const points of traits) {
    const fait = partie(points.map(([a, b]) => [x + a * d, y + b * d]), (p - 0.35) / 0.65);
    if (fait.longueur > 0) ligne(ctx, fait.points);
  }
}

function liste(e: Record<string, any>, cle: string, echec: (m: string) => never, test: (v: unknown) => boolean, quoi: string): void {
  const v = e[cle];
  if (!Array.isArray(v) || !v.length || !v.every(test)) echec(`« ${cle} » demande une liste non vide ${quoi}`);
}
const estNombre = (v: unknown) => Number.isFinite(v);
const estTexte = (v: unknown) => typeof v === 'string';
const estObjet = (v: unknown, admises: string[], obligatoire: string) =>
  !!v && typeof v === 'object' && Object.keys(v).every((k) => admises.includes(k)) && typeof (v as Record<string, unknown>)[obligatoire] === 'string';
const temps = (e: Record<string, any>, echec: (m: string) => never) => {
  if (e['temps'] !== undefined) liste(e, 'temps', echec, estNombre, 'de secondes');
};

/** Instant d'arrivée du i-ième morceau : `temps[i]`, sinon en cascade depuis le début. */
const arrivee = (n: NoeudBloc, i: number, pas: number, marge = 0.2) => (n.e['temps']?.[i] as number | undefined) ?? n.debut + marge + i * ((n.e['pas'] as number) ?? pas);

// ── Graphiques ──────────────────────────────────────────────────────────────

const barres: Bloc = {
  cles: ['valeurs', 'etiquettes', 'l', 'h', 'avancement', 'enAvant', 'max', 'decimales', 'avant', 'apres', 'couleur'],
  etats: ['avancement'],
  verifier(e, echec) {
    liste(e, 'valeurs', echec, estNombre, 'de nombres');
    if (e['etiquettes'] !== undefined) liste(e, 'etiquettes', echec, estTexte, 'de textes');
  },
  dimensions: (n) => [n.e['l'] ?? 760, n.e['h'] ?? 440],
  dessiner(ctx, n, { theme }, pose) {
    const e = n.e, valeurs = e['valeurs'] as number[], etiquettes = (e['etiquettes'] ?? []) as string[];
    const [l, h] = barres.dimensions(n, theme), c = encre(theme, n.clair), police = theme.police;
    const pas = l / valeurs.length, large = Math.min(pas * 0.64, 150);
    // Avec des valeurs négatives : la ligne du zéro remonte, et leur nombre s'écrit sous la barre.
    const creux = Math.min(0, ...valeurs);
    const bas = h / 2 - (etiquettes.length ? 58 : 6), fondBarres = bas - (creux < 0 ? 46 : 0), plein = fondBarres + h / 2 - 56;
    const max = (e['max'] as number) ?? Math.max(...valeurs, creux < 0 ? 0 : 1e-9);
    const etendue = max - creux || 1, zero = fondBarres + (plein * creux) / etendue;
    const pxEtiquette = Math.min(30, ...etiquettes.map((s) => ajuster(s, 30, 500, police, pas - 12)));
    const pxValeur = Math.min(36, ...valeurs.map((v) => ajuster(chiffre(e, v), 36, 700, police, pas - 8)));
    const retard = 0.5 / valeurs.length;
    pave(ctx, -l / 2, zero, l, 3, 1.5, c.voile(0.18));
    const alpha = ctx.globalAlpha;
    valeurs.forEach((v, i) => {
      const p = courber('douce', (pose['avancement']! - i * retard) / (1 - retard * (valeurs.length - 1)));
      const x = -l / 2 + pas * (i + 0.5), haut = plein * borner(Math.abs(v) / etendue) * p, sous = v < 0;
      const vedette = e['enAvant'] === undefined || e['enAvant'] === i + 1;
      if (haut > 0) {
        ctx.fillStyle = vedette ? (sous ? theme.alerte : (e['couleur'] ?? degrade(ctx, theme.accent, 0, zero - plein, 0, zero))) : c.voile(0.22);
        const r = Math.min(14, large / 4, haut);
        ctx.beginPath();
        ctx.roundRect(x - large / 2, sous ? zero : zero - haut, large, haut, sous ? [0, 0, r, r] : [r, r, 0, 0]);
        ctx.fill();
      }
      ctx.globalAlpha = alpha * borner(p * 3);
      mot(ctx, chiffre(e, v * p), x, sous ? zero + haut + 14 + pxValeur * 0.75 : zero - haut - 16, pxValeur, 700, police, vedette ? c.texte : c.doux, 'centre');
      ctx.globalAlpha = alpha;
      if (etiquettes[i]) mot(ctx, etiquettes[i]!, x, bas + 44, pxEtiquette, vedette && e['enAvant'] !== undefined ? 700 : 500, police, vedette && e['enAvant'] !== undefined ? c.texte : c.doux, 'centre');
    });
  },
};

const courbe: Bloc = {
  cles: ['valeurs', 'etiquettes', 'l', 'h', 'avancement', 'min', 'max', 'decimales', 'avant', 'apres', 'couleur'],
  etats: ['avancement'],
  verifier(e, echec) {
    liste(e, 'valeurs', echec, estNombre, 'de nombres');
    if (e['valeurs'].length < 2) echec('« valeurs » demande au moins deux nombres');
    if (e['etiquettes'] !== undefined) liste(e, 'etiquettes', echec, estTexte, 'de textes');
  },
  dimensions: (n) => [n.e['l'] ?? 820, n.e['h'] ?? 440],
  dessiner(ctx, n, { theme }, pose) {
    const e = n.e, valeurs = e['valeurs'] as number[], etiquettes = (e['etiquettes'] ?? []) as string[];
    const [l, h] = courbe.dimensions(n, theme), c = encre(theme, n.clair), police = theme.police;
    const min = (e['min'] as number) ?? Math.min(0, ...valeurs), max = (e['max'] as number) ?? Math.max(...valeurs);
    const haut = -h / 2 + 84, bas = h / 2 - (etiquettes.length ? 58 : 6), ecart = max - min || 1;
    const points = valeurs.map((v, i): [number, number] => [-l / 2 + 16 + ((l - 32) * i) / (valeurs.length - 1), bas - ((v - min) / ecart) * (bas - haut)]);
    for (let i = 0; i <= 3; i++) pave(ctx, -l / 2, bas - ((bas - haut) * i) / 3 - 1, l, 2, 1, c.voile(i ? 0.08 : 0.2));
    const pxEtiquette = Math.min(28, ...etiquettes.map((s) => ajuster(s, 28, 500, police, (l - 32) / (valeurs.length - 1) - 10)));
    etiquettes.forEach((s, i) => {
      if (!points[i]) return;
      const x = points[i]![0];
      mot(ctx, s, i === 0 ? x - 16 : i === valeurs.length - 1 ? x + 16 : x, bas + 44, pxEtiquette, 500, police, c.doux, i === 0 ? 'gauche' : i === valeurs.length - 1 ? 'droite' : 'centre');
    });
    const av = borner(pose['avancement']!);
    if (av <= 0) return;
    const fait = partie(points, av).points;
    const [x, y] = fait.at(-1)!;
    const teinte = e['couleur'] ?? theme.accent[1];
    const alpha = ctx.globalAlpha;
    const aire = ctx.createLinearGradient(0, haut, 0, bas);
    aire.addColorStop(0, teinte);
    aire.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = alpha * 0.28;
    ctx.fillStyle = aire;
    ctx.beginPath();
    fait.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b)));
    ctx.lineTo(x, bas);
    ctx.lineTo(points[0]![0], bas);
    ctx.fill();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = e['couleur'] ?? degrade(ctx, theme.accent, -l / 2, 0, l / 2, 0);
    ctx.lineWidth = 8;
    ctx.lineCap = ctx.lineJoin = 'round';
    ligne(ctx, fait);
    disque(ctx, x, y, 17, teinte);
    disque(ctx, x, y, 8, '#ffffff');
    // La valeur suit la pointe : lue sur le segment en cours.
    const rang = Math.min(valeurs.length - 2, Math.max(0, fait.length - 2));
    const part = borner((x - points[rang]![0]) / (points[rang + 1]![0] - points[rang]![0]));
    const texte = chiffre(e, melanger(valeurs[rang]!, valeurs[rang + 1]!, part));
    const large = largeurTexte(chiffre(e, valeurs.at(-1)!), 700, 36, police) + 40;
    const cx = borner(x, -l / 2 + large / 2, l / 2 - large / 2);
    pave(ctx, cx - large / 2, y - 84, large, 58, 29, n.clair ? theme.encre : '#ffffff');
    mot(ctx, texte, cx, y - 43, 36, 700, police, n.clair ? '#ffffff' : theme.encre, 'centre');
  },
};

const anneau: Bloc = {
  cles: ['valeur', 'parts', 'texte', 'taille', 'epaisseur', 'avancement', 'decimales', 'avant', 'apres', 'couleur'],
  etats: ['valeur', 'avancement'],
  verifier(e, echec) {
    if (e['parts'] !== undefined) {
      liste(e, 'parts', echec, (p: any) => estObjet(p, ['valeur', 'nom', 'couleur'], 'nom') && p.valeur > 0, 'de { nom, valeur > 0, couleur? }');
    } else if (e['valeur'] === undefined && !e['etats']?.length) echec('« valeur » (0 à 1) ou « parts » manque');
  },
  dimensions(n) {
    const d = (n.e['taille'] as number) ?? 380;
    return [d, d + (n.e['parts'] ? 40 + 56 * n.e['parts'].length : 0)];
  },
  dessiner(ctx, n, { theme }, pose) {
    const e = n.e, d = (e['taille'] as number) ?? 380, ep = (e['epaisseur'] as number) ?? d * 0.12;
    const [, h] = anneau.dimensions(n, theme), c = encre(theme, n.clair), police = theme.police;
    const cy = -h / 2 + d / 2, r = (d - ep) / 2, av = borner(pose['avancement']!), depart = -Math.PI / 2;
    const arc = (a: number, b: number, couleur: string | CanvasGradient, bout: CanvasLineCap) => {
      if (b - a <= 0.001) return;
      ctx.strokeStyle = couleur;
      ctx.lineWidth = ep;
      ctx.lineCap = bout;
      ctx.beginPath();
      ctx.arc(0, cy, r, a, b);
      ctx.stroke();
    };
    arc(0, 2 * Math.PI, c.voile(0.1), 'butt');
    const centre = (grand: string, petit: string | undefined, teinte: string | [string, string]) => {
      const px = ajuster(grand, d * 0.22, 700, police, d - 2 * ep - 40);
      mot(ctx, grand, 0, cy + px * (petit ? 0.14 : 0.35), px, 700, police, teinte, 'centre');
      if (petit) mot(ctx, petit, 0, cy + d * 0.17, ajuster(petit, d * 0.075, 500, police, d - 2 * ep - 50), 500, police, c.doux, 'centre');
    };
    if (!e['parts']) {
      const v = borner(pose['valeur']!) * av;
      arc(depart, depart + v * 2 * Math.PI, e['couleur'] ?? degrade(ctx, theme.accent, -d / 2, cy - d / 2, d / 2, cy + d / 2), 'round');
      centre(chiffre(e, pose['valeur']! * av * 100) + (e['apres'] === undefined ? '\u00a0%' : ''), e['texte'], c.texte);
      return;
    }
    const parts = e['parts'] as { nom: string; valeur: number; couleur?: string }[];
    const total = parts.reduce((s, p) => s + p.valeur, 0);
    const teinte = (i: number) => parts[i]!.couleur ?? (i ? PALETTE[(i - 1) % PALETTE.length]! : theme.accent[1]);
    let debut = 0;
    parts.forEach((p, i) => {
      const fin = debut + p.valeur / total;
      arc(depart + debut * 2 * Math.PI, depart + Math.min(fin, av) * 2 * Math.PI - (parts.length > 1 ? 0.025 : 0), teinte(i), 'butt');
      debut = fin;
    });
    const premier = parts[0]!;
    centre(`${nombre((100 * premier.valeur * av) / total, 0)}\u00a0%`, e['texte'] ?? premier.nom, c.texte);
    const large = Math.max(...parts.map((p) => largeurTexte(p.nom, 500, 32, police))) + 56 + largeurTexte('100\u00a0%', 700, 32, police) + 30;
    const gauche = -Math.min(large, d * 1.5) / 2;
    parts.forEach((p, i) => {
      const y = -h / 2 + d + 62 + i * 56, alpha = ctx.globalAlpha;
      ctx.globalAlpha = alpha * borner(av * (parts.length + 1) - i);
      disque(ctx, gauche + 13, y - 11, 13, teinte(i));
      const part = `${nombre((100 * p.valeur) / total, 0)}\u00a0%`;
      mot(ctx, p.nom, gauche + 46, y, ajuster(p.nom, 32, 500, police, -2 * gauche - 140), 500, police, c.texte);
      mot(ctx, part, -gauche, y, 32, 700, police, c.doux, 'droite');
      ctx.globalAlpha = alpha;
    });
  },
};

/** Pourcentages entiers dont la somme fait bien 100 : le reste va aux plus grandes décimales. */
export function enPourcents(valeurs: number[]): number[] {
  const total = valeurs.reduce((a, b) => a + b, 0);
  if (!total) return valeurs.map(() => 0);
  const exacts = valeurs.map((v) => (100 * v) / total), rendus = exacts.map(Math.floor);
  const ordre = exacts.map((v, i) => [v - rendus[i]!, i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; k < 100 - rendus.reduce((a, b) => a + b, 0); k++) rendus[ordre[k]![1]]!++;
  return rendus;
}

type Part = { nom: string; valeur: number; couleur?: string };
const teinteDe = (theme: Theme, couleur: string | undefined, i: number) => couleur ?? (i ? PALETTE[(i - 1) % PALETTE.length]! : theme.accent[1]);

const camembert: Bloc = {
  cles: ['parts', 'taille', 'avancement'],
  etats: ['avancement'],
  verifier(e, echec) {
    liste(e, 'parts', echec, (p: any) => estObjet(p, ['valeur', 'nom', 'couleur'], 'nom') && p.valeur >= 0 && Number.isFinite(p.valeur), 'de { nom, valeur ≥ 0, couleur? }');
  },
  dimensions(n) {
    const d = (n.e['taille'] as number) ?? 420;
    return [Math.max(d, 940), d + 40 + 56 * n.e['parts'].length];
  },
  dessiner(ctx, n, { theme }, pose) {
    const e = n.e, parts = e['parts'] as Part[], d = (e['taille'] as number) ?? 420, police = theme.police;
    const [l, h] = camembert.dimensions(n, theme), c = encre(theme, n.clair), r = d / 2, cy = -h / 2 + r, av = borner(pose['avancement']!);
    const total = parts.reduce((s, p) => s + p.valeur, 0), pourcents = enPourcents(parts.map((p) => p.valeur));
    disque(ctx, 0, cy, r, c.voile(0.1));
    const angle = (part: number) => -Math.PI / 2 + Math.min(part, av) * 2 * Math.PI;
    const secteurs: [number, number][] = [];
    let debut = 0;
    for (const p of parts) {
      const fin = debut + (total ? p.valeur / total : 0);
      secteurs.push([debut, fin]);
      debut = fin;
    }
    secteurs.forEach(([a, b], i) => {
      if (angle(b) - angle(a) <= 0.001) return;
      ctx.fillStyle = teinteDe(theme, parts[i]!.couleur, i);
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.arc(0, cy, r, angle(a), angle(b));
      ctx.fill();
    });
    // Un trait sépare les parts ; puis leur pourcentage, là où il tient.
    const alpha = ctx.globalAlpha;
    secteurs.forEach(([a, b], i) => {
      if (b - a <= 0 || b - a >= 0.999 || av <= a) return;
      ctx.strokeStyle = n.clair ? theme.carteClaire : '#0b1630';
      ctx.lineWidth = 4;
      ligne(ctx, [[0, cy], [r * Math.cos(angle(a)), cy + r * Math.sin(angle(a))]]);
    });
    secteurs.forEach(([a, b], i) => {
      if (b - a < 0.08) return;
      const milieu = -Math.PI / 2 + (a + b) * Math.PI, loin = b - a > 0.99 ? 0 : r * 0.63;
      ctx.globalAlpha = alpha * borner((av - b) * 8 + 1);
      mot(ctx, `${pourcents[i]}\u00a0%`, loin * Math.cos(milieu), cy + loin * Math.sin(milieu) + d * 0.026, d * 0.075, 700, police, '#ffffff', 'centre');
    });
    // Une part qui existe ne s'annonce jamais à « 0 % ».
    const dit = (i: number) => (!pourcents[i] && parts[i]!.valeur > 0 ? '<\u00a01\u00a0%' : `${pourcents[i]}\u00a0%`);
    const large = Math.min(l, Math.max(...parts.map((p) => largeurTexte(p.nom, 500, 32, police))) + 46 + 40 + largeurTexte('100\u00a0%', 700, 32, police));
    parts.forEach((p, i) => {
      const y = -h / 2 + d + 62 + i * 56;
      ctx.globalAlpha = alpha * borner(av * (parts.length + 1) - i);
      disque(ctx, -large / 2 + 13, y - 11, 13, teinteDe(theme, p.couleur, i));
      mot(ctx, p.nom, -large / 2 + 46, y, ajuster(p.nom, 32, 500, police, large - 160), 500, police, c.texte);
      mot(ctx, dit(i), large / 2, y, 32, 700, police, c.doux, 'droite');
    });
    ctx.globalAlpha = alpha;
  },
};

type Coureur = { nom: string; valeurs?: number[]; valeur?: number; couleur?: string };
const serie = (i: Coureur) => i.valeurs ?? [i.valeur!];

const classement: Bloc = {
  cles: ['items', 'periodes', 'nombre', 'l', 'h', 'avancement', 'duree', 'enAvant', 'decimales', 'avant', 'apres', 'couleur'],
  etats: ['avancement'],
  verifier(e, echec) {
    liste(e, 'items', echec, (v: any) => estObjet(v, ['nom', 'valeur', 'valeurs', 'couleur'], 'nom') && Array.isArray(serie(v)) && serie(v).length > 0 && serie(v).every(estNombre), 'de { nom, valeur } ou { nom, valeurs: [une par période], couleur? }');
    const periodes = (e['items'] as Coureur[]).map((i) => serie(i).length);
    if (new Set(periodes).size > 1) echec('toutes les « valeurs » doivent avoir la même longueur');
    if (e['periodes'] !== undefined) {
      liste(e, 'periodes', echec, (v) => estTexte(v) || estNombre(v), 'de libellés');
      if (e['periodes'].length !== periodes[0]) echec(`« periodes » en demande ${periodes[0]}, une par valeur`);
    }
    for (const k of ['nombre', 'duree']) if (e[k] !== undefined && !(e[k] > 0)) echec(`« ${k} » doit être un nombre positif`);
  },
  dimensions(n) {
    const rangs = Math.min(n.e['items'].length, (n.e['nombre'] as number) ?? n.e['items'].length);
    return [n.e['l'] ?? 940, n.e['h'] ?? Math.min(900, rangs * 100) + (n.e['periodes'] ? 120 : 0)];
  },
  dessiner(ctx, n, { theme }, pose, t) {
    const e = n.e, items = e['items'] as Coureur[], periodes = e['periodes'] as (string | number)[] | undefined;
    const [l, h] = classement.dimensions(n, theme), c = encre(theme, n.clair), police = theme.police;
    const rangs = Math.min(items.length, (e['nombre'] as number) ?? items.length), dernier = serie(items[0]!).length - 1;
    const pas = (h - (periodes ? 120 : 0)) / rangs, epais = pas * 0.7, px = Math.min(36, pas * 0.4);
    const ou = borner(pose['avancement']!) * dernier, k = Math.min(Math.max(0, dernier - 1), Math.floor(ou)), f = ou - k;
    const suivant = Math.min(dernier, k + 1);
    const valeurs = items.map((i) => melanger(serie(i)[k]!, serie(i)[suivant]!, courber('douce', f)));
    const rangsA = (p: number) => {
      const ordre = items.map((_, i) => i).sort((a, b) => serie(items[b]!)[p]! - serie(items[a]!)[p]! || a - b);
      return items.map((_, i) => ordre.indexOf(i));
    };
    // Le dépassement se fait au milieu de la période : ailleurs, les rangs tiennent en place.
    const avantR = rangsA(k), apresR = rangsA(suivant), glisse = courber('douce', (f - 0.3) / 0.4);
    const places = items.map((_, i) => melanger(avantR[i]!, apresR[i]!, glisse));
    const tous = items.flatMap(serie), creux = Math.min(0, ...tous), sommet = Math.max(0, ...valeurs), etendue = sommet - creux || 1;
    const noms = Math.min(l * 0.36, Math.max(...items.map((i) => largeurTexte(i.nom, 600, px, police))));
    const chiffres = Math.min(l * 0.28, Math.max(...tous.map((v) => largeurTexte(chiffre(e, v), 700, px, police))));
    const gauche = -l / 2 + noms + 20 + (creux < 0 ? chiffres + 14 : 0), barre = l / 2 - chiffres - 14 - gauche;
    const zero = gauche + (barre * -creux) / etendue;
    const pousse = pop(t, n.debut, 0.7);
    const alpha = ctx.globalAlpha;
    // Celui qui monte passe devant ; celui qu'il double s'efface le temps du croisement.
    const monte = (i: number) => avantR[i]! - apresR[i]!;
    for (const i of items.map((_, i) => i).sort((a, b) => monte(a) - monte(b))) {
      const item = items[i]!;
      const vu = borner(rangs - places[i]!) * (monte(i) < 0 ? 1 - 0.85 * Math.sin(Math.PI * glisse) : 1);
      if (!vu) continue;
      const y = -h / 2 + pas * (places[i]! + 0.5), v = valeurs[i]!;
      const long = (barre * Math.abs(v) * pousse) / etendue, x = v < 0 ? zero - long : zero;
      const fort = e['enAvant'] === undefined || e['enAvant'] === i + 1;
      ctx.globalAlpha = alpha * vu;
      pave(ctx, x, y - epais / 2, long, epais, Math.min(12, epais / 3), e['enAvant'] !== undefined ? (fort ? theme.accent[1] : c.voile(0.22)) : teinteDe(theme, item.couleur ?? e['couleur'] ?? (v < 0 ? theme.alerte : undefined), i));
      mot(ctx, item.nom, -l / 2 + noms, y + px * 0.35, ajuster(item.nom, px, 600, police, noms), 600, police, fort ? c.texte : c.doux, 'droite');
      const texte = chiffre(e, v);
      mot(ctx, texte, v < 0 ? x - 14 : x + long + 14, y + px * 0.35, ajuster(texte, px, 700, police, chiffres), 700, police, c.texte, v < 0 ? 'droite' : 'gauche');
    }
    ctx.globalAlpha = alpha;
    if (periodes) mot(ctx, String(periodes[Math.round(ou)]), l / 2, h / 2 - 14, ajuster(String(periodes[Math.round(ou)]), 88, 700, police, l), 700, police, c.doux, 'droite');
  },
};

const comparaison: Bloc = {
  cles: ['noms', 'valeurs', 'l', 'enAvant', 'rapport', 'avancement', 'decimales', 'avant', 'apres', 'couleur'],
  etats: ['avancement'],
  verifier(e, echec) {
    liste(e, 'valeurs', echec, estNombre, 'de deux nombres');
    liste(e, 'noms', echec, estTexte, 'de deux textes');
    if (e['valeurs'].length !== 2 || e['noms'].length !== 2) echec('« noms » et « valeurs » en demandent exactement deux');
  },
  dimensions(n) {
    return [n.e['l'] ?? 900, 440 + (rapportDe(n.e) ? 116 : 0)];
  },
  dessiner(ctx, n, { theme }, pose) {
    const e = n.e, valeurs = e['valeurs'] as number[], noms = e['noms'] as string[];
    const [l, h] = comparaison.dimensions(n, theme), c = encre(theme, n.clair), police = theme.police;
    const av = borner(pose['avancement']!), max = Math.max(...valeurs.map(Math.abs)) || 1, vedette = ((e['enAvant'] as number) ?? 2) - 1;
    valeurs.forEach((v, i) => {
      const y = -h / 2 + i * 230, p = courber('douce', (av - i * 0.25) / 0.75), fort = i === vedette;
      const px = ajuster(chiffre(e, v), 96, 700, police, l);
      mot(ctx, noms[i]!, -l / 2, y + 40, ajuster(noms[i]!, 44, 600, police, l), 600, police, c.doux);
      mot(ctx, chiffre(e, v * p), -l / 2, y + 136, px, 700, police, fort ? c.texte : c.doux);
      pave(ctx, -l / 2, y + 160, l, 44, 22, c.voile(0.1));
      const long = (l * Math.abs(v) * p) / max;
      if (long > 0) pave(ctx, -l / 2, y + 160, Math.max(44 * p, long), 44, 22, v < 0 ? theme.alerte : fort ? (e['couleur'] ?? degrade(ctx, theme.accent, -l / 2, 0, l / 2, 0)) : c.voile(0.34));
    });
    const rapport = rapportDe(e);
    if (!rapport) return;
    const p = borner((av - 0.85) / 0.15);
    if (!p) return;
    const large = largeurTexte(rapport, 700, 52, police) + 72;
    ctx.save();
    ctx.translate(0, h / 2 - 42);
    ctx.scale(0.7 + 0.3 * p, 0.7 + 0.3 * p);
    ctx.globalAlpha *= p;
    pave(ctx, -large / 2, -42, large, 84, 42, theme.accent[1]);
    mot(ctx, rapport, 0, 19, 52, 700, police, '#ffffff', 'centre');
    ctx.restore();
  },
};

/** « × 3,2 » : de combien la grande dépasse la petite, quand cela a un sens. */
function rapportDe(e: Record<string, any>): string {
  const [a, b] = e['valeurs'] as [number, number];
  if (e['rapport'] === false || !(a > 0 && b > 0)) return '';
  const r = Math.max(a, b) / Math.min(a, b);
  return r < 1.1 ? '' : `×\u00a0${nombre(r, r < 10 && Math.round(r * 10) % 10 ? 1 : 0)}`;
}

// ── Code et terminal ────────────────────────────────────────────────────────

const MOTS_CLES: Record<string, string> = {
  js: 'const let var function return if else for while of in new class extends import from export default async await try catch throw typeof instanceof this null undefined true false switch case break continue yield',
  python: 'def return if elif else for while in not and or is None True False import from as class try except raise with lambda yield async await pass break continue global self print',
  shell: 'if then else fi for in do done case esac function export local return sudo cd echo',
  json: 'true false null',
};
MOTS_CLES['ts'] = `${MOTS_CLES['js']} interface type enum implements readonly private public protected as satisfies keyof string number boolean unknown never void`;
const LANGAGES = Object.keys(MOTS_CLES);
const TEINTES = { base: '#e6e9f4', commentaire: '#6d7a9c', chaine: '#a6da95', nombre: '#ffab70', cle: '#c6a0f6', appel: '#8aadf4', signe: '#8bd5ca' };
type Jeton = { s: string; c: string };

/** Coloration simple : commentaires, chaînes, nombres, mots-clés, appels et ponctuation. */
export function colorer(code: string, langage: string): Jeton[][] {
  const commentaire = langage === 'python' || langage === 'shell' ? '#[^\\n]*' : langage === 'json' ? '(?!)' : '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/';
  const motif = new RegExp(`(${commentaire})|("""[\\s\\S]*?"""|"(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)|(\\b\\d[\\d_.]*\\b)|([\\p{L}_$][\\p{L}\\p{N}_$]*)|(\\s+)|(--?[\\w-]+|.)`, 'gu');
  const cles = new Set(MOTS_CLES[langage]!.split(' '));
  const lignes: Jeton[][] = [[]];
  let debutDeLigne = true;
  for (const m of code.replaceAll('\t', '  ').matchAll(motif)) {
    const [s, com, chaine, chiffres, ident, blanc, signe] = m;
    const apres = code.replaceAll('\t', '  ').slice(m.index + s.length);
    let c = TEINTES.base;
    if (com) c = TEINTES.commentaire;
    else if (chaine) c = langage === 'json' && /^\s*:/.test(apres) ? TEINTES.appel : TEINTES.chaine;
    else if (chiffres) c = TEINTES.nombre;
    else if (ident) c = cles.has(ident) ? TEINTES.cle : (langage === 'shell' ? debutDeLigne : /^\s*\(/.test(apres)) ? TEINTES.appel : TEINTES.base;
    else if (signe) c = signe.length > 1 ? TEINTES.nombre : TEINTES.signe;
    if (!blanc) debutDeLigne = signe === '|' || signe === ';';
    s.split('\n').forEach((morceau, i) => {
      if (i) { lignes.push([]); debutDeLigne = true; }
      if (morceau) lignes.at(-1)!.push({ s: morceau, c });
    });
  }
  return lignes;
}

/** Chasse d'un caractère de la police à chasse fixe, pour 1 unité de corps. */
const chasse = () => largeurTexte('0000000000', 400, 100, MONO) / 1000;

function entete(ctx: SKRSContext2D, theme: Theme, l: number, h: number, titre: string | undefined, droite: string): void {
  plaque(ctx, theme, l, h, 22, '#10182b', false, 0);
  pave(ctx, -l / 2, -h / 2 + 62, l, 1.6, 0, theme.bord);
  ['#ff6159', '#ffbd2e', '#29c740'].forEach((c, i) => disque(ctx, -l / 2 + 34 + i * 28, -h / 2 + 31, 8.5, c));
  const large = l - 320;
  if (titre) mot(ctx, titre, 0, -h / 2 + 40, ajuster(titre, 24, 500, theme.police, large), 500, theme.police, theme.texteDoux, 'centre');
  if (droite) mot(ctx, droite, l / 2 - 28, -h / 2 + 40, 21, 400, MONO, '#6d7a9c', 'droite');
}

const codeBloc: Bloc = {
  cles: ['code', 'langage', 'titre', 'l', 'taille', 'frappe', 'enAvant', 'actif'],
  etats: ['actif'],
  verifier(e, echec) {
    if (typeof e['code'] !== 'string' || !e['code']) echec('« code » manque');
    if (e['langage'] !== undefined && !LANGAGES.includes(e['langage'])) echec(`langage inconnu « ${e['langage']} » (${LANGAGES.join(', ')})`);
    if (e['enAvant'] !== undefined) liste(e, 'enAvant', echec, estNombre, 'de numéros de lignes');
  },
  dimensions(n) {
    const e = n.e;
    if (!n.calcul) {
      const lignes = colorer(e['code'].replace(/\n+$/, ''), e['langage'] ?? 'js');
      const longueurs = lignes.map((l) => l.reduce((a, j) => a + [...j.s].length, 0));
      const l = (e['l'] as number) ?? 940;
      // La police se réduit pour que la plus longue ligne tienne : rien ne sort de la fenêtre.
      const px = Math.min((e['taille'] as number) ?? 32, (l - 140) / (Math.max(1, ...longueurs) * chasse()));
      n.calcul = { lignes, longueurs, px, l, h: 62 + 56 + lignes.length * px * 1.6, total: longueurs.reduce((a, b) => a + b + 1, 0) };
    }
    return [n.calcul.l, n.calcul.h];
  },
  dessiner(ctx, n, { theme }, pose, t) {
    const [l, plein] = codeBloc.dimensions(n, theme);
    const { lignes, longueurs, px, total } = n.calcul as { lignes: Jeton[][]; longueurs: number[]; px: number; total: number };
    const e = n.e, frappe = e['frappe'] as number | undefined;
    // Pendant la frappe, la fenêtre grandit avec les lignes : pas de grand vide en attente.
    let h = plein, avant = 0;
    if (frappe) {
      h = 118 + px * 1.6 * Math.max(1, longueurs.reduce((a, x) => {
        const p = pop(t, n.debut + avant / frappe - 0.06, 0.2);
        avant += x + 1;
        return a + p;
      }, 0));
    }
    ctx.save();
    ctx.translate(0, (h - plein) / 2);
    entete(ctx, theme, l, h, e['titre'], e['langage'] ?? 'js');
    const cw = px * chasse(), pas = px * 1.6, x0 = -l / 2 + 96;
    const fin = n.debut + (frappe ? total / frappe : 0);
    const anime = (e['etats'] as { actif?: number }[] | undefined)?.some((s) => s.actif !== undefined) || e['actif'] !== undefined;
    const force = e['enAvant'] ? borner(anime ? pose['actif']! : pop(t, fin + 0.4, 0.5)) : 0;
    let reste = frappe ? Math.max(0, Math.floor((t - n.debut) * frappe)) : Infinity;
    const alpha = ctx.globalAlpha;
    for (const [i, jetons] of lignes.entries()) {
      const y = -h / 2 + 90 + pas * (i + 0.5);
      const vedette = !!e['enAvant']?.includes(i + 1);
      const fort = vedette ? 1 : 1 - 0.5 * force;
      if (vedette && force > 0) {
        ctx.globalAlpha = alpha * force;
        pave(ctx, -l / 2 + 2, y - pas / 2, l - 4, pas, 0, 'rgba(255,169,77,0.16)');
        pave(ctx, -l / 2 + 2, y - pas / 2, 7, pas, 0, theme.accent[1]);
      }
      ctx.globalAlpha = alpha * fort;
      mot(ctx, String(i + 1), x0 - 30, y + px * 0.34, px * 0.8, 400, MONO, vedette && force > 0.5 ? theme.accent[0] : '#4d5878', 'droite');
      let col = 0, ecrit = reste;
      for (const j of jetons) {
        const lettres = [...j.s];
        const vu = ecrit >= lettres.length ? j.s : lettres.slice(0, ecrit).join('');
        if (vu.trim()) ecrire(ctx, vu, x0 + col * cw, y + px * 0.34, px, 400, MONO, j.c);
        ecrit -= vu === j.s ? lettres.length : ecrit;
        col += lettres.length;
        if (ecrit <= 0) break;
      }
      ctx.globalAlpha = alpha;
      const ici = frappe && reste <= longueurs[i]!;
      if (ici) pave(ctx, x0 + reste * cw + 1, y - px * 0.55, Math.max(3, cw * 0.14), px * 1.1, 0, theme.accent[1]);
      reste -= longueurs[i]! + 1;
      if (reste < 0) break;
    }
    ctx.restore();
  },
};

interface LigneTerminal { texte: string; commande: boolean; couleur?: string; t: number; fin: number; morceaux: string[] }

/** Retour à la ligne à chasse fixe : après une espace si possible ; rien n'est retiré, la frappe compte chaque caractère. */
function replier(texte: string, colonnes: number): string[] {
  const lettres = [...texte], morceaux: string[] = [];
  for (let i = 0; i < Math.max(1, lettres.length);) {
    let fin = i + colonnes;
    const espace = fin < lettres.length ? lettres.lastIndexOf(' ', fin - 1) + 1 : 0;
    if (espace > i + colonnes / 2) fin = espace;
    morceaux.push(lettres.slice(i, fin).join(''));
    i = fin;
  }
  return morceaux;
}

const terminal: Bloc = {
  cles: ['lignes', 'titre', 'l', 'taille', 'frappe', 'invite'],
  verifier(e, echec) {
    liste(e, 'lignes', echec, (v) => estTexte(v) || (estObjet(v, ['texte', 't', 'couleur'], 'texte')), '(textes, ou { texte, t?, couleur? } ; « $ » en tête : commande tapée)');
  },
  dimensions(n) {
    if (!n.calcul) {
      const e = n.e, l = (e['l'] as number) ?? 940, px = (e['taille'] as number) ?? 30, frappe = (e['frappe'] as number) ?? 28;
      const colonnes = Math.max(8, Math.floor((l - 72) / (px * chasse())));
      let fin = n.debut - 0.15;
      const lignes = (e['lignes'] as (string | { texte: string; t?: number; couleur?: string })[]).map((v): LigneTerminal => {
        const o = typeof v === 'string' ? { texte: v } : v;
        const commande = o.texte.startsWith('$ ');
        const texte = commande ? o.texte.slice(2) : o.texte;
        const morceaux = replier(commande ? `${e['invite'] ?? '$'} ${texte}` : texte, colonnes);
        const t = (o as { t?: number }).t ?? fin + 0.35;
        fin = t + (commande ? [...texte].length / frappe : 0);
        return { texte, commande, t, fin, morceaux, ...((o as { couleur?: string }).couleur ? { couleur: (o as { couleur: string }).couleur } : {}) };
      });
      const nombreDe = lignes.reduce((a, x) => a + x.morceaux.length, 0);
      n.calcul = { lignes, l, px, frappe, h: 62 + 48 + nombreDe * px * 1.6 };
    }
    return [n.calcul.l, n.calcul.h];
  },
  dessiner(ctx, n, { theme }, _pose, t) {
    const [l, plein] = terminal.dimensions(n, theme);
    const { lignes, px, frappe } = n.calcul as { lignes: LigneTerminal[]; px: number; frappe: number };
    const pas = px * 1.6, x0 = -l / 2 + 36, cw = px * chasse();
    // La fenêtre grandit avec ce qui arrive : jamais de grand vide en attente.
    const h = 62 + 48 + pas * Math.max(1, lignes.reduce((a, x, i) => a + x.morceaux.length * (i ? pop(t, x.t - 0.12, 0.25) : 1), 0));
    ctx.save();
    ctx.translate(0, (h - plein) / 2);
    entete(ctx, theme, l, h, n.e['titre'] ?? 'Terminal', '');
    let y = -h / 2 + 86 + pas / 2;
    const alpha = ctx.globalAlpha;
    for (const [i, x] of lignes.entries()) {
      if (t < x.t) break;
      const suivant = lignes[i + 1];
      const dernier = !suivant || t < suivant.t;
      let reste = x.commande ? Math.floor((t - x.t) * frappe) + (n.e['invite'] ?? '$').length + 1 : Infinity;
      for (const [k, morceau] of x.morceaux.entries()) {
        const vu = [...morceau].slice(0, reste);
        ctx.globalAlpha = alpha * (x.commande ? 1 : pop(t, x.t, 0.18));
        let s = vu.join(''), col = 0;
        if (x.commande && !k && s) {
          const invite = n.e['invite'] ?? '$';
          ecrire(ctx, invite, x0, y + px * 0.34, px, 700, MONO, theme.ok);
          col = [...invite].length + 1;
          s = vu.slice(col).join('');
        }
        if (s.trim()) ecrire(ctx, s, x0 + col * cw, y + px * 0.34, px, 400, MONO, x.couleur ?? (x.commande ? TEINTES.base : '#9aa7c7'));
        ctx.globalAlpha = alpha;
        const tape = x.commande && vu.length < [...morceau].length;
        const attend = dernier && x.commande && k === x.morceaux.length - 1 && Math.floor(Math.max(0, t - x.fin) / 0.45) % 2 === 0;
        if (tape || attend) pave(ctx, x0 + vu.length * cw + 3, y - px * 0.55, cw * 0.55, px * 1.1, 0, theme.accent[1]);
        reste -= [...morceau].length;
        y += pas;
        if (tape) break;
      }
    }
    ctx.restore();
  },
};

// ── Conversation ────────────────────────────────────────────────────────────

interface Bulle { lignes: string[]; l: number; h: number; droite: boolean; t: number; attente: number }

const bulles: Bloc = {
  cles: ['messages', 'l', 'h', 'taille', 'pas', 'points'],
  verifier(e, echec) {
    liste(e, 'messages', echec, (m: any) => estObjet(m, ['texte', 'cote', 't'], 'texte') && [undefined, 'gauche', 'droite'].includes(m.cote), 'de { texte, cote: "gauche"|"droite", t? }');
  },
  dimensions(n, theme) {
    if (!n.calcul) {
      const e = n.e, l = (e['l'] as number) ?? 680, px = (e['taille'] as number) ?? 36;
      let avant = -Infinity;
      const liste = (e['messages'] as { texte: string; cote?: string; t?: number }[]).map((m, i): Bulle => {
        const lignes = lignesDe(m.texte, px, 500, theme.police, l * 0.76 - px * 1.5);
        const t = m.t ?? n.debut + 0.1 + i * ((e['pas'] as number) ?? 1.3);
        const droite = m.cote === 'droite';
        // Les points « en train d'écrire » : avant une réponse, s'il reste le temps de les voir.
        const attente = !droite && e['points'] !== false && t - Math.max(avant, n.debut) > 0.5 ? Math.min(0.8, t - Math.max(avant, n.debut) - 0.2) : 0;
        avant = t;
        return { lignes, droite, t, attente, l: Math.max(...lignes.map((s) => largeurTexte(s, 500, px, theme.police))) + px * 1.5, h: lignes.length * px * 1.35 + px * 0.95 };
      });
      n.calcul = { liste, l, px, h: (e['h'] as number) ?? liste.reduce((a, b) => a + b.h + 20, -20) };
    }
    return [n.calcul.l, n.calcul.h];
  },
  dessiner(ctx, n, { theme }, _pose, t) {
    const [l, h] = bulles.dimensions(n, theme);
    const { liste, px } = n.calcul as { liste: Bulle[]; px: number };
    const c = encre(theme, n.clair), autre = n.clair ? '#e8eaf1' : '#27375f';
    const places = liste.map((b) => ({
      b,
      points: b.attente > 0 && t >= b.t - b.attente && t < b.t,
      p: pop(t, b.t, 0.3),
    }));
    const hauteurDe = ({ b, points, p }: (typeof places)[number]) => (t >= b.t ? (b.h + 20) * Math.min(1, p * 1.2) : points ? (px * 2.2 + 20) * pop(t, b.t - b.attente, 0.2) : 0);
    const total = places.reduce((a, x) => a + hauteurDe(x), -20);
    ctx.save();
    ctx.beginPath();
    ctx.rect(-l / 2 - 40, -h / 2 - 12, l + 80, h + 24);
    ctx.clip();
    let y = -h / 2 - Math.max(0, total - h);
    const alpha = ctx.globalAlpha;
    for (const x of places) {
      const { b, points, p } = x;
      if (t < b.t && !points) continue;
      const larg = points ? px * 3.2 : b.l, haut = points ? px * 2.2 : b.h;
      const bx = b.droite ? l / 2 - larg : -l / 2;
      const k = points ? pop(t, b.t - b.attente, 0.2) : p;
      const ox = b.droite ? l / 2 : -l / 2, oy = y + haut;
      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(0.8 + 0.2 * k, 0.8 + 0.2 * k);
      ctx.translate(-ox, -oy);
      ctx.globalAlpha = alpha * borner(k * 2);
      const r = px * 0.75;
      ctx.fillStyle = b.droite ? degrade(ctx, theme.accent, bx, y, bx + larg, y + haut) : autre;
      ctx.beginPath();
      ctx.roundRect(bx, y, larg, haut, b.droite ? [r, r, 8, r] : [r, r, r, 8]);
      ctx.fill();
      if (points) {
        for (let i = 0; i < 3; i++) {
          const saut = Math.max(0, Math.sin((t - b.t) * 9 - i * 0.9));
          disque(ctx, bx + larg / 2 + (i - 1) * px * 0.7, y + haut / 2 - saut * px * 0.22, px * 0.19, c.voile(0.45 + 0.4 * saut));
        }
      } else b.lignes.forEach((s, i) => mot(ctx, s, bx + px * 0.75, y + px * 0.475 + px * 1.35 * i + px * 1.03, px, 500, theme.police, b.droite ? '#ffffff' : c.texte));
      ctx.restore();
      y += hauteurDe(x);
    }
    ctx.restore();
  },
};

// ── Appareils ───────────────────────────────────────────────────────────────

function couvrir(ctx: SKRSContext2D, image: Image | Canvas, x: number, y: number, l: number, h: number): void {
  const f = Math.max(l / image.width, h / image.height);
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(image, (image.width - l / f) / 2, (image.height - h / f) / 2, l / f, h / f, x, y, l, h);
}

/** L'écran d'un appareil : centre, taille et arrondi. Les enfants y sont placés et rognés. */
export function ecranDe(type: string, l: number, h: number): { y: number; l: number; h: number; r: number | number[] } | null {
  if (type === 'telephone') return { y: 0, l: l - 28, h: h - 28, r: l * 0.14 };
  if (type === 'navigateur') return { y: 37, l: l - 4, h: h - 76, r: [0, 0, 20, 20] };
  return null;
}

function fondEcran(ctx: SKRSContext2D, n: NoeudBloc, o: Outils, type: string, l: number, h: number): void {
  const e = ecranDe(type, l, h)!;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-e.l / 2, e.y - e.h / 2, e.l, e.h, e.r);
  ctx.clip();
  ctx.fillStyle = n.clair ? '#fbfbfd' : degrade(ctx, ['#1a2a4d', '#0f1a33'], 0, -h / 2, 0, h / 2);
  ctx.fillRect(-e.l / 2, e.y - e.h / 2, e.l, e.h);
  if (o.image) couvrir(ctx, o.image, -e.l / 2, e.y - e.h / 2, e.l, e.h);
  ctx.restore();
}

const telephone: Bloc = {
  cles: ['l', 'h', 'source', 'style', 'enfants'],
  verifier() {},
  dimensions: (n) => {
    const h = (n.e['h'] as number) ?? 900;
    return [(n.e['l'] as number) ?? h * 0.49, h];
  },
  dessiner(ctx, n, o) {
    const [l, h] = telephone.dimensions(n, o.theme);
    plaque(ctx, o.theme, l, h, l * 0.17, '#05070c', true, 0);
    rectangle(ctx, l, h, l * 0.17);
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 3;
    ctx.stroke();
    pave(ctx, l / 2, -h * 0.22, 5, h * 0.11, 2, '#39415a');
    fondEcran(ctx, n, o, 'telephone', l, h);
  },
};

/** L'îlot passe par-dessus le contenu de l'écran. */
export function facade(ctx: SKRSContext2D, type: string, l: number, h: number): void {
  if (type === 'telephone') pave(ctx, -l * 0.15, -h / 2 + 28, l * 0.3, l * 0.085, l * 0.05, '#05070c');
}

const navigateur: Bloc = {
  cles: ['l', 'h', 'url', 'source', 'style', 'enfants'],
  verifier() {},
  dimensions: (n) => [n.e['l'] ?? 1100, n.e['h'] ?? 700],
  dessiner(ctx, n, o) {
    const [l, h] = navigateur.dimensions(n, o.theme), c = encre(o.theme, n.clair);
    plaque(ctx, o.theme, l, h, 22, n.clair ? '#e9ebf0' : '#202b45', n.clair, 0);
    ['#ff6159', '#ffbd2e', '#29c740'].forEach((t, i) => disque(ctx, -l / 2 + 34 + i * 28, -h / 2 + 37, 8.5, t));
    const barre = l - 250;
    pave(ctx, -l / 2 + 130, -h / 2 + 16, barre, 44, 22, n.clair ? '#ffffff' : 'rgba(255,255,255,0.08)');
    const url = (n.e['url'] as string) ?? '';
    if (url) mot(ctx, url, -l / 2 + 158, -h / 2 + 46, ajuster(url, 23, 500, o.theme.police, barre - 56), 500, o.theme.police, c.doux);
    fondEcran(ctx, n, o, 'navigateur', l, h);
  },
};

// ── Chronologie, tableau, liste, citation ───────────────────────────────────

type Etape = { nom: string; detail?: string; date?: string };

const chronologie: Bloc = {
  cles: ['etapes', 'l', 'h', 'verticale', 'avancement', 'temps'],
  etats: ['avancement'],
  verifier(e, echec) {
    liste(e, 'etapes', echec, (v) => estTexte(v) || estObjet(v, ['nom', 'detail', 'date'], 'nom'), '(noms, ou { nom, detail?, date? })');
    if (e['etapes'].length < 2) echec('« etapes » en demande au moins deux');
    temps(e, echec);
  },
  dimensions: (n) => (n.e['verticale']
    ? [n.e['l'] ?? 720, n.e['h'] ?? Math.min(900, 190 * n.e['etapes'].length)]
    : [n.e['l'] ?? 1500, n.e['h'] ?? 300]),
  dessiner(ctx, n, { theme }, pose, t) {
    const e = n.e, v = !!e['verticale'], [l, h] = chronologie.dimensions(n, theme), c = encre(theme, n.clair), police = theme.police;
    const etapes = (e['etapes'] as (string | Etape)[]).map((x) => (typeof x === 'string' ? { nom: x } : x)) as Etape[];
    const nb = etapes.length, pas = v ? h / nb : l / nb;
    // Rang atteint sur la ligne : par `temps`, ou par l'avancement.
    const rang = e['temps']
      ? (e['temps'] as number[]).slice(1, nb).reduce((a, x) => a + courber('douce', (t - x + 0.5) / 0.5), 0)
      : borner(pose['avancement']!) * (nb - 1);
    const commence = e['temps'] ? pop(t, e['temps'][0] - 0.1) : borner(pose['avancement']! * 8);
    const xl = -l / 2 + 30, place = (i: number): [number, number] => (v ? [xl, -h / 2 + pas * (i + 0.5)] : [-l / 2 + pas * (i + 0.5), 0]);
    const long = pas * (nb - 1);
    const [x0, y0] = place(0);
    pave(ctx, x0 - (v ? 4 : 0), y0 - (v ? 0 : 4), v ? 8 : long, v ? long : 8, 4, c.voile(0.12));
    const fait = (long * rang) / (nb - 1);
    if (fait > 0) pave(ctx, x0 - (v ? 4 : 4), y0 - 4, v ? 8 : fait + 4, v ? fait + 4 : 8, 4, degrade(ctx, theme.accent, x0, y0, v ? x0 : x0 + long, v ? y0 + long : y0));
    const alpha = ctx.globalAlpha;
    etapes.forEach((etape, i) => {
      const [x, y] = place(i);
      const p = i === 0 ? commence : borner((rang - i + 0.2) / 0.2);
      const grossi = 1 + 0.35 * Math.sin(Math.PI * borner(p));
      disque(ctx, x, y, 22, n.clair ? theme.carteClaire : theme.carte);
      disque(ctx, x, y, 22, c.voile(0.2));
      if (p > 0) {
        disque(ctx, x, y, 22 * courber('sortie', p) * grossi, theme.accent[1]);
        disque(ctx, x, y, 8 * p, '#ffffff');
      }
      // Les étapes à venir restent lisibles, estompées : rien n'attend dans le vide.
      ctx.globalAlpha = alpha * melanger(0.34, 1, p);
      const large = v ? l - 80 : pas - 30;
      const pxNom = Math.min(36, ...etapes.map((s) => ajuster(s.nom.split(' ').reduce((a, b) => (b.length > a.length ? b : a)), 36, 700, police, large)));
      const noms = lignesDe(etape.nom, pxNom, 700, police, large);
      const details = etape.detail ? lignesDe(etape.detail, 26, 500, police, large) : [];
      if (v) {
        const bloc = (etape.date ? 34 : 0) + noms.length * pxNom * 1.25 + details.length * 34;
        let yy = y - bloc / 2;
        if (etape.date) { mot(ctx, etape.date, x + 50, yy + 26, 25, 700, police, theme.accent[0]); yy += 34; }
        for (const s of noms) { mot(ctx, s, x + 50, yy + pxNom * 0.95, pxNom, 700, police, c.texte); yy += pxNom * 1.25; }
        for (const s of details) { mot(ctx, s, x + 50, yy + 25, 26, 500, police, c.doux); yy += 34; }
      } else {
        if (etape.date) mot(ctx, etape.date, x, y - 52, ajuster(etape.date, 32, 700, police, large), 700, police, p > 0.5 ? theme.accent[0] : c.doux, 'centre');
        let yy = y + 48;
        for (const s of noms) { mot(ctx, s, x, yy + pxNom * 0.95, pxNom, 700, police, c.texte, 'centre'); yy += pxNom * 1.25; }
        for (const s of details) { mot(ctx, s, x, yy + 30, 26, 500, police, c.doux, 'centre'); yy += 34; }
      }
      ctx.globalAlpha = alpha;
    });
  },
};

const tableau: Bloc = {
  cles: ['colonnes', 'lignes', 'l', 'taille', 'enAvant', 'pas', 'temps', 'style'],
  verifier(e, echec) {
    liste(e, 'colonnes', echec, estTexte, 'de titres');
    liste(e, 'lignes', echec, (v) => Array.isArray(v) && v.length === e['colonnes'].length && v.every((x) => ['string', 'number', 'boolean'].includes(typeof x)), `de lignes de ${e['colonnes'].length} cases (texte, nombre, true, false)`);
    temps(e, echec);
  },
  dimensions(n, theme) {
    if (!n.calcul) {
      const e = n.e, l = (e['l'] as number) ?? 1000, px = (e['taille'] as number) ?? 34, nb = e['colonnes'].length;
      // La première colonne, des libellés, est plus large que les autres.
      const autre = l / (nb + 0.7), premiere = l - autre * (nb - 1);
      const largeurs = Array.from({ length: nb }, (_, i) => (i ? autre : premiere));
      const couperCase = (v: unknown, i: number, graisse: number) => (typeof v === 'boolean' ? [] : lignesDe(typeof v === 'number' ? nombre(v, Number.isInteger(v) ? 0 : 1) : String(v), px, graisse, theme.police, largeurs[i]! - 44));
      const titres = (e['colonnes'] as string[]).map((s, i) => couperCase(s, i, 700));
      const rangees = (e['lignes'] as unknown[][]).map((r) => {
        const cases = r.map((v, i) => couperCase(v, i, i ? 500 : 600));
        return { cases, valeurs: r, h: Math.max(px * 2.5, Math.max(1, ...cases.map((c) => c.length)) * px * 1.3 + px * 1.2) };
      });
      const tete = Math.max(px * 2.7, Math.max(...titres.map((c) => c.length)) * px * 1.3 + px * 1.4);
      n.calcul = { l, px, largeurs, titres, rangees, tete, h: tete + rangees.reduce((a, r) => a + r.h, 0) + 12 };
    }
    return [n.calcul.l, n.calcul.h];
  },
  dessiner(ctx, n, { theme }, _pose, t) {
    const [l, plein] = tableau.dimensions(n, theme);
    const { px, largeurs, titres, rangees, tete } = n.calcul as { px: number; largeurs: number[]; titres: string[][]; rangees: { cases: string[][]; valeurs: unknown[]; h: number }[]; tete: number };
    const c = encre(theme, n.clair), police = theme.police;
    const t0 = rangees.map((_, i) => arrivee(n, i, 0.45, 0.25));
    const h = tete + 12 + rangees.reduce((a, r, i) => a + r.h * pop(t, t0[i]! - 0.1, 0.3), 0);
    ctx.save();
    ctx.translate(0, (h - plein) / 2);
    plaque(ctx, theme, l, h, 28, n.clair ? theme.carteClaire : theme.carte, n.clair, 0);
    rectangle(ctx, l, h, 28);
    ctx.clip();
    const centre = (i: number) => -l / 2 + largeurs.slice(0, i).reduce((a, b) => a + b, 0) + largeurs[i]! / 2;
    const vedette = n.e['enAvant'] !== undefined ? (n.e['enAvant'] as number) - 1 : -1;
    if (vedette >= 0 && largeurs[vedette]) {
      pave(ctx, centre(vedette) - largeurs[vedette]! / 2, -h / 2, largeurs[vedette]!, h, 0, n.clair ? 'rgba(240,88,14,0.09)' : 'rgba(255,169,77,0.13)');
      pave(ctx, centre(vedette) - largeurs[vedette]! / 2, -h / 2, largeurs[vedette]!, 7, 0, theme.accent[1]);
    }
    const bloc = (lignes: string[], i: number, y: number, hauteur: number, graisse: number, couleur: string) => {
      const y0 = y + hauteur / 2 - ((lignes.length - 1) * px * 1.3) / 2 + px * 0.35;
      lignes.forEach((s, k) => mot(ctx, s, i ? centre(i) : -l / 2 + 36, y0 + k * px * 1.3, px, graisse, police, couleur, i ? 'centre' : 'gauche'));
    };
    titres.forEach((s, i) => bloc(s, i, -h / 2, tete, 700, i === vedette ? theme.accent[n.clair ? 1 : 0] : c.texte));
    let y = -h / 2 + tete;
    const alpha = ctx.globalAlpha;
    rangees.forEach((r, k) => {
      if (t < t0[k]! - 0.1) return;
      pave(ctx, -l / 2 + 20, y, l - 40, 1.6, 0, c.voile(0.13));
      const p = pop(t, t0[k]!);
      ctx.globalAlpha = alpha * p;
      r.cases.forEach((s, i) => {
        const v = r.valeurs[i];
        if (typeof v === 'boolean') marque(ctx, theme, i ? centre(i) : -l / 2 + 60, y + r.h / 2, px * 1.5, v, (t - t0[k]! - 0.08 * i) / 0.45);
        else bloc(s, i, y + (1 - p) * 14, r.h, i ? 500 : 600, i && i !== vedette ? c.doux : c.texte);
      });
      ctx.globalAlpha = alpha;
      y += r.h;
    });
    ctx.restore();
  },
};

const listeBloc: Bloc = {
  cles: ['items', 'numeros', 'l', 'taille', 'pas', 'temps', 'couleur'],
  verifier(e, echec) {
    liste(e, 'items', echec, estTexte, 'de textes');
    temps(e, echec);
  },
  dimensions(n, theme) {
    if (!n.calcul) {
      const e = n.e, l = (e['l'] as number) ?? 860, px = (e['taille'] as number) ?? 46;
      const items = (e['items'] as string[]).map((s) => lignesDe(s, px, 600, theme.police, l - px * 1.8));
      // La largeur du texte le plus long : le bloc est centré sur ce qu'on voit.
      const large = px * 1.6 + Math.max(...items.flat().map((s) => largeurTexte(s, 600, px, theme.police)));
      n.calcul = { l: large, px, items, h: items.reduce((a, x) => a + x.length * px * 1.3 + px * 0.75, -px * 0.75) };
    }
    return [n.calcul.l, n.calcul.h];
  },
  dessiner(ctx, n, { theme }, _pose, t) {
    const [l, h] = listeBloc.dimensions(n, theme);
    const { px, items } = n.calcul as { px: number; items: string[][] };
    const c = encre(theme, n.clair), police = theme.police;
    let y = -h / 2;
    const alpha = ctx.globalAlpha;
    items.forEach((lignes, i) => {
      const t0 = arrivee(n, i, 0.6);
      const haut = lignes.length * px * 1.3;
      if (t >= t0) {
        const p = pop(t, t0, 0.4), x = -l / 2 - (1 - p) * 60;
        ctx.globalAlpha = alpha * p;
        const cy = y + px * 0.65, r = px * 0.46;
        if (n.e['numeros']) {
          disque(ctx, x + r, cy, r * (1 + 0.25 * Math.sin(Math.PI * p)), degrade(ctx, theme.accent, x, cy - r, x + 2 * r, cy + r));
          mot(ctx, String(i + 1), x + r, cy + px * 0.19, px * 0.54, 700, police, '#ffffff', 'centre');
        } else disque(ctx, x + r, cy, px * 0.2, n.e['couleur'] ?? theme.accent[1]);
        lignes.forEach((s, k) => mot(ctx, s, x + px * 1.6, y + px * 1.0 + k * px * 1.3, px, 600, police, c.texte));
        ctx.globalAlpha = alpha;
      }
      y += haut + px * 0.75;
    });
  },
};

const citation: Bloc = {
  cles: ['texte', 'auteur', 'role', 'l', 'taille'],
  verifier(e, echec) {
    if (typeof e['texte'] !== 'string' || !e['texte']) echec('« texte » manque');
  },
  dimensions(n, theme) {
    if (!n.calcul) {
      const e = n.e, l = (e['l'] as number) ?? 920, px = (e['taille'] as number) ?? 54;
      const lignes = lignesDe(e['texte'], px, 600, theme.police, l);
      n.calcul = { l, px, lignes, h: px * 1.9 + lignes.length * px * 1.34 + (e['auteur'] ? px * 1.4 + (e['role'] ? px * 0.75 : 0) : 0) };
    }
    return [n.calcul.l, n.calcul.h];
  },
  dessiner(ctx, n, { theme }, _pose, t) {
    const [l, h] = citation.dimensions(n, theme);
    const { px, lignes } = n.calcul as { px: number; lignes: string[] };
    const c = encre(theme, n.clair), police = theme.police, alpha = ctx.globalAlpha;
    const p0 = pop(t, n.debut, 0.5);
    ctx.globalAlpha = alpha * p0;
    mot(ctx, '“', -l / 2 - px * 0.1, -h / 2 + px * 2.5 - (1 - p0) * 30, px * 3.6, 400, 'DM Serif Display', theme.accent[1]);
    let y = -h / 2 + px * 1.9;
    lignes.forEach((s, i) => {
      const p = pop(t, n.debut + 0.15 + i * 0.14, 0.45);
      ctx.globalAlpha = alpha * p;
      mot(ctx, s, -l / 2, y + px * 1.0 + (1 - p) * 24, px, 600, police, c.texte);
      y += px * 1.34;
    });
    const auteur = n.e['auteur'] as string | undefined;
    if (auteur) {
      const p = pop(t, n.debut + 0.3 + lignes.length * 0.14, 0.45);
      ctx.globalAlpha = alpha * p;
      pave(ctx, -l / 2, y + px * 0.72, px * 1.3 * p, 7, 3.5, theme.accent[1]);
      mot(ctx, auteur, -l / 2 + px * 1.65, y + px * 0.99, ajuster(auteur, px * 0.66, 700, police, l - px * 1.65), 700, police, c.texte);
      if (n.e['role']) mot(ctx, n.e['role'], -l / 2 + px * 1.65, y + px * 1.72, ajuster(n.e['role'], px * 0.52, 500, police, l - px * 1.65), 500, police, c.doux);
    }
    ctx.globalAlpha = alpha;
  },
};

export const BLOCS: Record<string, Bloc> = {
  barres, courbe, anneau, camembert, classement, comparaison, code: codeBloc, terminal, bulles, telephone, navigateur, chronologie, tableau, liste: listeBloc, citation,
};

/** Durée du dessin spontané d'un graphique ou d'une chronologie dont `avancement` n'est pas réglé. */
export function dureeAvancement(type: string, e: Record<string, any>): number {
  if (type === 'classement') return Math.max(0.001, ((e['duree'] as number) ?? 1.4) * ((e['items'][0].valeurs?.length ?? 1) - 1));
  return type === 'chronologie' ? 0.75 * (e['etapes'].length - 1) : type === 'courbe' ? 1.6 : type === 'camembert' ? 1.4 : 1.2;
}

export const erreurBloc = (nom: string) => (m: string): never => {
  throw new ErreurRude(`infographie : ${nom} : ${m}`);
};

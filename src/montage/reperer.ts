// Meilleurs moments d'un rush sans paroles : une seule passe de décodage réduite, des mesures par image
// (netteté, mouvement, tremblement, exposition, couleur), les visages (Apple Vision, une image par seconde), le
// son, puis un classement qui varie les images, et une planche à regarder.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Readable } from 'node:stream';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { fluxVideo, outilNatif } from '../generation/detourage-video.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, lancer, sonder } from '../noyau/processus.ts';
import { dossierDe, ecrireJson } from '../noyau/projet.ts';
import { fonte } from '../rendu/polices.ts';
import { avecDossier, enveloppe, extraireWav, ms, nomSimple, ouvrirMedia, PAS, sousDossier } from './commun.ts';

/** Images analysées par seconde : assez pour voir les secousses, peu pour aller vite. */
const CADENCE = 8;
const LARGEUR = 384;
/** À augmenter quand le calcul change : les anciens repérages sont alors refaits. */
const VERSION = 3;
/** Moments gardés dans l'analyse, au-delà de ceux montrés. */
export const RESERVE = 100;

export interface Mesure {
  lum: number; blanc: number; nettete: number; couleur: number;
  /** Écart moyen et déplacement global depuis l'image précédente (en largeurs d'image). */
  ecart: number; dx: number; dy: number; saut: number;
  signature: number[];
  /** Part de tons chauds (peau, rouge, orange) par case 8×6 : où se trouve ce qui n'est ni l'eau ni le ciel. */
  chaud: number[];
}

export interface Moment {
  n: number; debut: number; fin: number; note: number;
  /** Bornes du plan qui contient le moment : on peut l'allonger jusque-là. */
  plan: [number, number];
  /** Nombre de visages assez grands vus dans le moment. */
  visages: number;
  /** Instant de la source où on les voit le mieux : un plan s'y centre. */
  regard?: number;
  chaud: number[];
  nettete: number; mouvement: number; tremblement: number; luminosite: number; son: number;
  signature: number[];
}

export interface Reperage {
  version: number; source: string; taille: number; modifie: number;
  duree: number; fenetre: number; nombre: number;
  plans: number[];
  ecartes: Record<string, number>;
  moments: Moment[];
}

/** Moyennes par blocs d'un plan d'image. */
function blocs(p: Uint8Array, l: number, h: number, nx: number, ny: number): number[] {
  const rendu: number[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x0 = Math.floor((i * l) / nx), x1 = Math.floor(((i + 1) * l) / nx), y0 = Math.floor((j * h) / ny), y1 = Math.floor(((j + 1) * h) / ny);
    let s = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += p[y * l + x]!;
    rendu.push(Math.round(s / ((x1 - x0) * (y1 - y0))));
  }
  return rendu;
}

/** Décalage qui superpose au mieux deux profils (moyennes par colonne ou par ligne). */
function decalage(a: Float32Array, b: Float32Array, max: number): number {
  const erreur = (d: number) => {
    let s = 0, n = 0, ma = 0, mb = 0;
    const de = Math.max(0, -d), jusque = Math.min(a.length, a.length - d);
    for (let i = de; i < jusque; i++) { ma += a[i]!; mb += b[i + d]!; n++; }
    ma /= n; mb /= n;
    for (let i = de; i < jusque; i++) s += Math.abs(a[i]! - ma - b[i + d]! + mb);
    return s / n;
  };
  let meilleur = 0, e = erreur(0);
  for (let d = -max; d <= max; d++) {
    const v = erreur(d);
    if (v < e - 1e-3) { e = v; meilleur = d; }
  }
  // Parabole autour du minimum : précision sous le pixel.
  const g = erreur(meilleur - 1), dr = erreur(meilleur + 1);
  const courbe = g + dr - 2 * e;
  return meilleur + (courbe > 1e-6 ? Math.max(-0.5, Math.min(0.5, (g - dr) / (2 * courbe))) : 0);
}

/** Visages vus à une seconde donnée : leurs hauteurs, en fraction de l'image. */
export interface Vus { t: number; tailles: number[] }

/**
 * Décode la vidéo en petites images YUV et mesure chacune, sans les garder. Avec `visages`, la même passe
 * envoie une image par seconde à Apple Vision.
 */
export async function mesurer(chemin: string, cadence = CADENCE, visages?: Vus[]): Promise<Mesure[]> {
  const flux = await fluxVideo(chemin);
  const l = LARGEUR, h = 4 * Math.round((LARGEUR * flux.hauteur) / flux.largeur / 4);
  const taille = (l * h * 3) / 2;
  const reduites = `fps=${cadence}:start_time=0,scale=${l}:${h}:flags=area,format=yuv420p`;
  const vl = 768, vh = 2 * Math.round((vl * flux.hauteur) / flux.largeur / 2);
  const binaire = visages ? await outilNatif('visages') : '';
  const p = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', chemin,
    ...(visages
      ? ['-filter_complex', `[0:V:0]split[a][b];[a]${reduites}[m];[b]fps=1:start_time=0:round=up,scale=${vl}:${vh},format=bgra[f]`,
        '-map', '[m]', '-f', 'rawvideo', 'pipe:1', '-map', '[f]', '-f', 'rawvideo', 'pipe:3']
      : ['-map', '0:V:0', '-vf', reduites, '-f', 'rawvideo', 'pipe:1'])],
  { stdio: ['ignore', 'pipe', 'pipe', visages ? 'pipe' : 'ignore'] });
  let erreurs = '';
  p.stderr!.setEncoding('utf8').on('data', (d: string) => { erreurs = (erreurs + d).slice(-2000); });
  const fini = once(p, 'close') as Promise<[number]>;
  let detection: Promise<void> | undefined;
  if (visages) {
    const v = spawn(binaire, [String(vl), String(vh), '1'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const recu: Buffer[] = [];
    v.stdout.on('data', (d: Buffer) => recu.push(d));
    v.stdin.on('error', () => {}); // l'échec se voit au code de sortie
    (p.stdio[3] as Readable).pipe(v.stdin);
    detection = once(v, 'close').then(([code]) => {
      if (code !== 0) return void dire('détection des visages impossible : repérage sans eux');
      for (const x of JSON.parse(Buffer.concat(recu).toString()) as { t: number; visages: { hauteur: number; confiance: number }[] }[]) {
        const tailles = x.visages.filter((f) => f.confiance >= 0.5 && f.hauteur >= 0.07).map((f) => f.hauteur);
        if (tailles.length) visages.push({ t: x.t, tailles });
      }
    });
  }

  const mesures: Mesure[] = [];
  let avant: { y: Uint8Array; cols: Float32Array; lignes: Float32Array; hist: number[] } | null = null;
  const image = (o: Buffer) => {
    const y = Uint8Array.prototype.slice.call(o, 0, l * h) as Uint8Array;
    const u = o.subarray(l * h, l * h + (l * h) / 4), v = o.subarray(l * h + (l * h) / 4, taille);
    const cols = new Float32Array(l), lignes = new Float32Array(h), hist = new Array<number>(32).fill(0);
    let somme = 0, blanc = 0;
    for (let j = 0; j < h; j++) for (let i = 0; i < l; i++) {
      const c = y[j * l + i]!;
      somme += c; cols[i]! += c / h; lignes[j]! += c / l; hist[c >> 3]! += 1 / (l * h);
      if (c >= 233) blanc++; // 235 est le blanc plein en plage vidéo
    }
    let s1 = 0, s2 = 0, n = 0;
    for (let j = 1; j < h - 1; j++) for (let i = 1; i < l - 1; i++) {
      const k = j * l + i, lap = 4 * y[k]! - y[k - 1]! - y[k + 1]! - y[k - l]! - y[k + l]!;
      s1 += lap; s2 += lap * lap; n++;
    }
    let couleur = 0;
    for (let i = 0; i < u.length; i++) couleur += Math.abs(u[i]! - 128) + Math.abs(v[i]! - 128);
    let ecart = 0, dx = 0, dy = 0, saut = 0;
    if (avant) {
      for (let i = 0; i < l * h; i++) ecart += Math.abs(y[i]! - avant.y[i]!);
      ecart /= l * h;
      dx = decalage(avant.cols, cols, 32) / l;
      dy = decalage(avant.lignes, lignes, 24) / l;
      saut = hist.reduce((s, x, i) => s + Math.abs(x - avant!.hist[i]!), 0);
    }
    avant = { y, cols, lignes, hist };
    mesures.push({
      lum: somme / (l * h), blanc: blanc / (l * h), nettete: s2 / n - (s1 / n) ** 2, couleur: couleur / (2 * u.length),
      ecart, dx, dy, saut,
      chaud: blocs(v.map((x) => (x > 138 ? 100 : 0)), l / 2, h / 2, 8, 6),
      signature: [...blocs(y, l, h, 8, 6), ...blocs(u, l / 2, h / 2, 4, 3), ...blocs(v, l / 2, h / 2, 4, 3)],
    });
  };

  const tampon = Buffer.alloc(taille);
  let rempli = 0;
  for await (const morceau of p.stdout! as AsyncIterable<Buffer>) {
    for (let a = 0; a < morceau.length;) {
      const n = morceau.copy(tampon, rempli, a);
      rempli += n; a += n;
      if (rempli === taille) { image(tampon); rempli = 0; }
    }
  }
  const [code] = await fini;
  await detection;
  if (code !== 0 || !mesures.length) throw new ErreurRude(`Vidéo illisible : ${chemin} ${erreurs.trim()}`);
  return mesures;
}

const distance = (a: number[], b: number[]) => moyenne(a.map((x, i) => Math.abs(x - b[i]!)));

/** Indices des images qui commencent un nouveau plan : l'image change d'un coup, et elle seule. */
export function coupes(m: Mesure[]): number[] {
  const change = m.map((x, i) => (i ? distance(x.signature, m[i - 1]!.signature) : 0));
  const rendu: number[] = [];
  for (let i = 1; i < m.length; i++) {
    const { saut, ecart } = m[i]!;
    if (change[i]! < 18 || (saut < 0.3 && ecart < 40)) continue;
    // Gerbes d'eau et gestes brusques changent beaucoup aussi, mais image après image : une coupe est isolée.
    const autour = [-3, -2, -1, 1, 2, 3].map((k) => change[i + k]).filter((x) => x !== undefined).sort((a, b) => a - b);
    if (change[i]! > 2.5 * (autour.at(-2) ?? autour.at(-1) ?? 0) && i - (rendu.at(-1) ?? -99) > 2) rendu.push(i);
  }
  return rendu;
}

const mediane = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0;
const moyenne = (v: number[]) => v.reduce((s, x) => s + x, 0) / (v.length || 1);

/** Rang de chaque valeur, de 0 à 1 ; les égales partagent le même. */
function rangs(v: number[]): number[] {
  const tri = [...v].sort((a, b) => a - b);
  const premier = new Map<number, number>(), dernier = new Map<number, number>();
  tri.forEach((x, i) => { if (!premier.has(x)) premier.set(x, i); dernier.set(x, i); });
  return v.map((x) => (v.length > 1 ? (premier.get(x)! + dernier.get(x)!) / 2 / (v.length - 1) : 0.5));
}

/**
 * De 0 à 1 : deux images montrent-elles la même chose ? La place des tons chauds (bras, gilet, visage) le dit
 * bien mieux que la clarté ; en pleine mer, sans rien de chaud, c'est la vignette qui compte.
 */
export function ressemblance(a: { chaud: number[]; signature: number[] }, b: { chaud: number[]; signature: number[] }): number {
  let commun = 0, total = 0;
  a.chaud.forEach((x, i) => { commun += Math.min(x, b.chaud[i]!); total += x + b.chaud[i]!; });
  if (total > 6 * a.chaud.length) return (2 * commun) / total;
  return Math.max(0, 1 - moyenne(a.signature.map((x, i) => Math.abs(x - b.signature[i]!))) / 40);
}

interface Fenetre { a: number; b: number; plan: [number, number]; nettete: number; mouvement: number; tremblement: number; lum: number; blanc: number; couleur: number; son: number; signature: number[]; chaud: number[]; visages: number; taille: number; regard?: number }

/** Note les fenêtres, écarte les ratées et garde `nombre` moments différents et espacés, les gens d'abord. */
export function choisir(mesures: Mesure[], niveaux: number[], fenetre: number, nombre: number, duree: number, vus: Vus[] = []) {
  const bornes = [0, ...coupes(mesures), mesures.length];
  const fenetres: Fenetre[] = [];
  for (let p = 0; p + 1 < bornes.length; p++) {
    // Deux images de marge : un fondu ou un raccord ne fait pas un moment.
    const de = bornes[p]! + (p ? 1 : 0), jusque = bornes[p + 1]! - (p + 2 < bornes.length ? 1 : 0);
    const voulu = Math.round(fenetre * CADENCE), n = Math.min(voulu, jusque - de);
    if (n < Math.min(voulu, CADENCE)) continue;
    for (let a = de; a + n <= jusque; a += CADENCE / 2) {
      const m = mesures.slice(a, a + n);
      // La secousse est le changement de déplacement d'une image à l'autre : un panoramique régulier n'en a pas.
      const secousses = m.slice(2).map((x, i) => Math.hypot(x.dx - m[i + 1]!.dx, x.dy - m[i + 1]!.dy));
      const personnes = vus.filter((v) => v.t >= a / CADENCE && v.t <= (a + n) / CADENCE);
      const combien = Math.max(0, ...personnes.map((v) => v.tailles.length));
      const mieux = personnes.filter((v) => v.tailles.length === combien);
      fenetres.push({
        ...(combien ? { regard: ms(moyenne(mieux.map((v) => v.t))) } : {}),
        visages: combien, taille: Math.max(0, ...personnes.flatMap((v) => v.tailles)),
        chaud: m[0]!.chaud.map((_, i) => mediane(m.map((x) => x.chaud[i]!))),
        a, b: a + n, plan: [ms(bornes[p]! / CADENCE), ms(Math.min(duree, bornes[p + 1]! / CADENCE))],
        nettete: mediane(m.map((x) => x.nettete)), mouvement: moyenne(m.slice(1).map((x) => x.ecart)), tremblement: moyenne(secousses),
        lum: moyenne(m.map((x) => x.lum)), blanc: moyenne(m.map((x) => x.blanc)), couleur: moyenne(m.map((x) => x.couleur)),
        son: moyenne(niveaux.slice(Math.round(a / CADENCE / PAS), Math.round((a + n) / CADENCE / PAS))),
        signature: m[m.length >> 1]!.signature,
      });
    }
  }
  const nettes = fenetres.map((f) => f.nettete).sort((a, b) => a - b);
  const reference = nettes[Math.floor(0.75 * nettes.length)] ?? 0;
  const calme = mediane(fenetres.map((f) => f.tremblement));
  const ecartes: Record<string, number> = {};
  const defaut = (f: Fenetre) =>
    // Des gens à l'image : un peu brûlé ou secoué, le souvenir reste.
    f.lum < 35 ? 'noir' : !f.visages && (f.blanc > 0.4 || f.lum > 215) ? 'surexposé' : f.nettete < 0.2 * reference ? 'flou'
    : !f.visages && f.tremblement > Math.max(0.025, 3 * calme) ? 'tremblé' : null;
  const rn = rangs(fenetres.map((f) => f.nettete)), rm = rangs(fenetres.map((f) => f.mouvement)), rt = rangs(fenetres.map((f) => f.tremblement));
  const rc = rangs(fenetres.map((f) => f.couleur)), rs = rangs(fenetres.map((f) => f.son));
  const notees = fenetres.map((f, i) => {
    const exposition = Math.max(0, 1 - Math.abs(f.lum - 115) / 115 - 2 * f.blanc);
    const note = 100 * (0.3 * rn[i]! + 0.25 * rm[i]! + 0.2 * exposition + 0.15 * rs[i]! + 0.1 * rc[i]!) - 25 * Math.max(0, rt[i]! - 0.6) / 0.4;
    const d = defaut(f);
    if (d) ecartes[d] = (ecartes[d] ?? 0) + 1;
    // Les gens passent avant le paysage : visage grand, puis à plusieurs.
    const gens = f.visages ? 30 * Math.min(1, f.taille / 0.18) + 12 * Math.min(2, f.visages - 1) : 0;
    return { f, note: Math.max(0, note) + gens, defaut: d };
  });
  let bonnes = notees.filter((x) => !x.defaut);
  // Tout est raté : mieux vaut les moins mauvais qu'un résultat vide.
  if (!bonnes.length) bonnes = notees;
  bonnes.sort((a, b) => b.note - a.note || a.f.a - b.f.a);

  const choisies: typeof bonnes = [];
  const proche = new Map(bonnes.map((x) => [x, 0]));
  const ecartVoulu = Math.max(2 * fenetre, Math.min(20, duree / (2 * nombre))) * CADENCE;
  // À chaque tour, la meilleure note une fois retiré ce qui ressemble au déjà choisi. Trois passes de moins
  // en moins exigeantes sur l'écart dans le temps ; jamais de recouvrement.
  const completer = (jusqua: number) => {
    for (const espace of [ecartVoulu, fenetre * 1.5 * CADENCE, 0]) {
      while (choisies.length < jusqua) {
        let meilleur: (typeof bonnes)[number] | undefined, valeur = -Infinity;
        for (const x of bonnes) {
          const v = x.note - 30 * Math.min(1, Math.max(0, (proche.get(x)! - 0.35) / 0.45));
          if (v <= valeur || choisies.some((c) => (x.f.a < c.f.b && c.f.a < x.f.b) || Math.abs(x.f.a - c.f.a) < espace)) continue;
          meilleur = x; valeur = v;
        }
        if (!meilleur) break;
        choisies.push(meilleur);
        for (const x of bonnes) proche.set(x, Math.max(proche.get(x)!, ressemblance(x.f, meilleur.f)));
      }
    }
  };
  // Une réserve derrière les premiers : un montage plus long ne relit pas tout le rush.
  completer(Math.max(nombre, RESERVE));
  const moments: Moment[] = choisies.map(({ f, note }, i) => ({
    n: i + 1, debut: ms(f.a / CADENCE), fin: ms(Math.min(duree, f.b / CADENCE)), note: Math.round(note), plan: f.plan,
    visages: f.visages, ...(f.regard !== undefined ? { regard: f.regard } : {}), chaud: f.chaud, nettete: Math.round(f.nettete), mouvement: ms(f.mouvement), tremblement: ms(f.tremblement * 100), luminosite: Math.round(f.lum), son: ms(f.son),
    signature: f.signature,
  }));
  return { plans: bornes.slice(1, -1).map((i) => ms(i / CADENCE)), ecartes, moments };
}

export const horloge = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

/** Trois images par moment (début, milieu, fin), légendées, deux moments par ligne. */
async function planche(chemin: string, moments: Moment[], sortie: string): Promise<void> {
  const flux = await fluxVideo(chemin);
  const l = 300, h = 2 * Math.round((l * flux.hauteur) / flux.largeur / 2), bord = 10, legende = 36;
  const colonnes = flux.hauteur > flux.largeur ? 3 : 2, bloc = 3 * l + 4;
  const toile = createCanvas(colonnes * (bloc + bord) + bord, Math.ceil(moments.length / colonnes) * (h + legende + bord) + bord);
  const x = toile.getContext('2d');
  x.fillStyle = '#2b2b30';
  x.fillRect(0, 0, toile.width, toile.height);
  x.font = fonte(700, 22);
  x.textBaseline = 'middle';
  const vignettes = moments.flatMap((m, i) => [0.1, 0.5, 0.9].map((p, k) => ({ m, i, k, t: m.debut + p * (m.fin - m.debut) })));
  let suivant = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (suivant < vignettes.length) {
      const v = vignettes[suivant++]!;
      const { sortie: png } = await lancer('ffmpeg', ['-v', 'error', '-ss', v.t.toFixed(3), '-i', chemin, '-map', '0:V:0', '-frames:v', '1', '-vf', `scale=${l}:${h}`, '-c:v', 'png', '-f', 'image2pipe', 'pipe:1']);
      const px = bord + (v.i % colonnes) * (bloc + bord), py = bord + Math.floor(v.i / colonnes) * (h + legende + bord);
      if (png.length) x.drawImage(await loadImage(png), px + v.k * (l + 2), py + legende);
      if (v.k === 0) {
        x.fillStyle = '#ffffff';
        const gens = v.m.visages ? `   ${v.m.visages} visage${v.m.visages > 1 ? 's' : ''}` : '';
        x.fillText(`#${v.m.n}   ${horloge(v.m.debut)} → ${horloge(v.m.fin)}   note ${v.m.note}${gens}`, px + 4, py + legende / 2);
      }
    }
  }));
  writeFileSync(sortie, await toile.encode('png'));
}

export interface OptionsReperage { source: string; nombre?: number; duree?: number }

export async function reperer(nom: string, { source, nombre = 20, duree: fenetre = 2 }: OptionsReperage) {
  if (!Number.isInteger(nombre) || nombre < 1 || nombre > 200) throw new ErreurRude('--nombre : entier de 1 à 200');
  if (!(fenetre >= 0.5 && fenetre <= 20)) throw new ErreurRude('--duree : de 0.5 à 20 secondes');
  const media = ouvrirMedia(nom, source);
  const infos = await sonder(media.chemin);
  if (!infos.video) throw new ErreurRude(`Aucune image dans « ${source} »`, 'reperer travaille sur une vidéo.');
  const { size, mtimeMs } = statSync(media.chemin);
  const depuis = Date.now();
  dire(`repérage de ${source} (${horloge(infos.duree)})`);
  const niveaux = infos.audio
    ? avecDossier(async (d) => Array.from(enveloppe(await extraireWav(media.chemin, join(d, 'son.wav'), 8000))))
    : Promise.resolve([] as number[]);
  const vus: Vus[] = [];
  const [mesures, son] = await Promise.all([mesurer(media.chemin, CADENCE, vus), niveaux]);
  const lu = choisir(mesures, son, fenetre, nombre, infos.duree, vus);
  if (!lu.moments.length) throw new ErreurRude(`Aucun moment dans « ${source} » : la vidéo est trop courte`);
  const tronc = nomSimple(media.chemin);
  const dossier = sousDossier(nom, 'analyses');
  const resultat: Reperage = { version: VERSION, source: media.relatif, taille: size, modifie: mtimeMs, duree: infos.duree, fenetre, nombre, ...lu };
  const fichier = join(dossier, `${tronc}.moments.json`), image = join(dossier, `${tronc}.moments.png`);
  ecrireJson(fichier, resultat);
  const montres = lu.moments.slice(0, nombre);
  await planche(media.chemin, montres, image);
  return {
    fichier: relative(dossierDe(nom), fichier), planche: image, duree: ms(infos.duree), plans: lu.plans.length + 1,
    secondesDeCalcul: Math.round((Date.now() - depuis) / 100) / 10, fenetresEcartees: lu.ecartes,
    moments: montres.map((m) => ({ n: m.n, debut: m.debut, fin: m.fin, note: m.note, ...(m.visages ? { visages: m.visages } : {}) })),
    ...(montres.length < nombre ? { alerte: `${montres.length} moments différents seulement sur ${nombre} demandés` } : {}),
  };
}

/** Le repérage à jour d'une source, avec `nombre` moments si le rush en a ; calculé sinon. */
export async function moments(nom: string, source: string, nombre: number): Promise<Reperage> {
  const media = ouvrirMedia(nom, source);
  const fichier = join(dossierDe(nom), 'analyses', `${nomSimple(media.chemin)}.moments.json`);
  const lire = (): Reperage | null => {
    if (!existsSync(fichier)) return null;
    try { return JSON.parse(readFileSync(fichier, 'utf8')) as Reperage; } catch { return null; }
  };
  const lu = lire();
  const { size, mtimeMs } = statSync(media.chemin);
  if (lu && lu.version === VERSION && lu.source === media.relatif && lu.taille === size && lu.modifie === mtimeMs && (lu.moments.length >= nombre || lu.moments.length < Math.max(lu.nombre, RESERVE))) return lu;
  await reperer(nom, { source, nombre: Math.min(200, Math.max(20, nombre)), ...(lu ? { duree: lu.fenetre } : {}) });
  return lire()!;
}

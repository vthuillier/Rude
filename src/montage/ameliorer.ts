// Traitements d'image sans IA (rien n'est inventé, les visages restent les leurs) : débruitage, netteté,
// cadence, et vitesse variable (speed ramp). Chaque résultat est un nouveau média, le son suit.
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer, sonder } from '../noyau/processus.ts';
import { ecrireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import { avecDossier, encodageVideo, HZ, ms, nomSimple, ouvrirMedia } from './commun.ts';
import { imagesOriginales } from './importer.ts';

const BRUIT = { leger: 'hqdn3d=1.5:1.5:4:4', fort: 'hqdn3d=4:3:9:7' };
// minterpolate avale les dernières images : on en ajoute avant, on retaille après.
const interpoler = (ips: number, duree: number) => `tpad=stop_mode=clone:stop_duration=0.5,minterpolate=fps=${ips}:mi_mode=mci:mc_mode=aobmc:vsbmc=1,trim=end_frame=${Math.round(duree * ips)}`;

async function video(nom: string, source: string) {
  const media = ouvrirMedia(nom, source);
  const infos = await sonder(media.chemin);
  if (!infos.video) throw new ErreurRude(`Aucune image dans « ${source} »`);
  return { media, infos: { ...infos, video: infos.video } };
}

async function produire(nom: string, base: string, args: string[], outil: string, demande: Record<string, unknown>): Promise<Media> {
  const { chemin, relatif } = nouveauMedia(nom, base, 'mov');
  // Fichier provisoire : un échec ne laisse pas un média vide ou tronqué.
  const provisoire = join(dirname(chemin), `.${process.pid}-${basename(chemin)}`);
  try {
    await ffmpeg([...args, '-f', 'mov', provisoire]);
    renameSync(provisoire, chemin);
  } finally {
    rmSync(provisoire, { force: true });
  }
  const sorti = await sonder(chemin);
  const taille = { duree: sorti.duree, largeur: sorti.video!.largeur, hauteur: sorti.video!.hauteur };
  ecrireFiche(chemin, { fichier: relatif, outil, cree: new Date().toISOString(), ...taille, demande: { ...demande, racine: nomSimple(chemin) } });
  return { source: relatif, chemin, ...taille };
}

export async function ameliorer(nom: string, o: { source: string; bruit?: keyof typeof BRUIT; nettete?: boolean; ips?: number; fichier?: string }): Promise<Media> {
  if (o.bruit !== undefined && !Object.hasOwn(BRUIT, o.bruit)) throw new ErreurRude('--bruit : leger ou fort');
  if (o.ips !== undefined && !(o.ips >= 1 && o.ips <= 120)) throw new ErreurRude('--ips : de 1 à 120');
  const { media, infos } = await video(nom, o.source);
  // Sans réglage demandé : un débruitage léger.
  const bruit = o.bruit ?? (o.nettete || o.ips ? undefined : 'leger');
  const plus = !!o.ips && o.ips > infos.video.ips + 0.5;
  if (plus) dire(`calcul des images intermédiaires (${Math.round(infos.video.ips)} → ${o.ips} i/s) : c’est long, comptez environ une minute pour 5 s en 1080p`);
  const filtres = [
    ...(bruit ? [BRUIT[bruit]] : []),
    ...(o.nettete ? ['cas=0.5'] : []),
    ...(o.ips ? [plus ? interpoler(o.ips, infos.duree) : `fps=${o.ips}`] : []),
  ];
  return produire(nom, o.fichier ?? `${nomSimple(media.chemin)}-net`, [
    '-i', media.chemin, '-map', '0:V:0', '-map', '0:a:0?', '-vf', filtres.join(','), ...encodageVideo(o.ips ?? infos.video.ips), '-c:a', 'copy',
  ], 'ameliorer', { source: o.source, ...(bruit ? { bruit } : {}), ...(o.nettete ? { nettete: true } : {}), ...(o.ips ? { ips: o.ips } : {}) });
}

export interface CleVitesse { t: number; v: number }

export function lireCles(texte: string): CleVitesse[] {
  const cles = texte.split(',').map((c) => { const [t, v] = c.split(':').map((x) => (x.trim() === '' ? NaN : Number(x))); return { t: t!, v: v! }; });
  if (cles.some((c, i) => !(c.t >= 0 && c.v >= 0.1 && c.v <= 10) || (i > 0 && c.t <= cles[i - 1]!.t))) {
    throw new ErreurRude(`--cles illisible : ${texte}`, 'temps:vitesse, temps de la source croissants, vitesses de 0.1 à 10 : "0:1,3:1,4:0.4,6:0.4,7:1"');
  }
  return cles;
}

/** Vitesse à l'instant `s` de la source : transitions en cosinus, tenue avant la première clé et après la dernière. */
export function vitesseA(cles: CleVitesse[], s: number): number {
  const i = cles.findIndex((c) => c.t > s);
  if (i === 0) return cles[0]!.v;
  if (i < 0) return cles.at(-1)!.v;
  const a = cles[i - 1]!, b = cles[i]!;
  return a.v + (b.v - a.v) * (0.5 - 0.5 * Math.cos((Math.PI * (s - a.t)) / (b.t - a.t)));
}

/** Points [instant source, instant de sortie, vitesse ensuite] : serrés pendant les transitions, rares ailleurs. */
export function courbe(cles: CleVitesse[], duree: number): [number, number, number][] {
  const bornes = [...new Set([0, ...cles.map((c) => c.t).filter((t) => t < duree), duree])].sort((a, b) => a - b);
  const points: [number, number, number][] = [];
  let sortie = 0;
  for (let i = 0; i + 1 < bornes.length; i++) {
    const a = bornes[i]!, b = bornes[i + 1]!;
    const n = Math.abs(vitesseA(cles, a) - vitesseA(cles, b - 1e-6)) < 1e-3 ? 1 : Math.ceil((b - a) / 0.05);
    for (let k = 0; k < n; k++) {
      const de = a + ((b - a) * k) / n, pas = (b - a) / n;
      const v = vitesseA(cles, de + pas / 2);
      points.push([de, sortie, v]);
      sortie += pas / v;
    }
  }
  points.push([duree, sortie, points.at(-1)![2]]);
  return points;
}

/** La courbe écrite pour ffmpeg : un arbre de `if` sur le temps d'entrée. */
function expression(p: [number, number, number][], de = 0, a = p.length - 1): string {
  if (a - de <= 1) return `${p[de]![1].toFixed(5)}+(T-STARTT-${p[de]![0].toFixed(5)})/${p[de]![2].toFixed(5)}`;
  const milieu = (de + a) >> 1;
  return `if(lt(T-STARTT,${p[milieu]![0].toFixed(5)}),${expression(p, de, milieu)},${expression(p, milieu, a)})`;
}

/**
 * Étire un son stéréo le long de la courbe sans changer sa hauteur : des tranches de 43 ms recouvertes à
 * moitié, chacune calée (à ±11 ms) sur la suite naturelle de la précédente.
 */
export function etirer(x: Float32Array, points: [number, number, number][]): Float32Array {
  const N = 2048, H = N / 2, JEU = 512, n = x.length / 2;
  const rendu = new Float32Array(2 * Math.round(points.at(-1)![1] * HZ));
  const fenetre = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const mono = (i: number) => (i >= 0 && i < n ? x[2 * i]! + x[2 * i + 1]! : 0);
  let j = 0, suite: number | null = null;
  for (let pos = -H; pos < rendu.length / 2; pos += H) {
    const t = (pos + H) / HZ;
    while (j < points.length - 2 && points[j + 1]![1] <= t) j++;
    const [s, depuis, v] = points[j]!;
    const vise = Math.round((s + (t - depuis) * v) * HZ) - H;
    let cale = 0;
    if (suite !== null) {
      let meilleur = -Infinity;
      for (let d = -JEU; d <= JEU; d += 4) {
        let c = 0, e = 1e-9;
        for (let i = 0; i < H; i += 4) { const a = mono(vise + d + i); c += a * mono(suite + i); e += a * a; }
        const note = c / Math.sqrt(e);
        if (note > meilleur) { meilleur = note; cale = d; }
      }
      // À vitesse normale la suite exacte est toute trouvée : le son reste intact.
      if (Math.abs(suite - vise) <= JEU) cale = suite - vise;
    }
    const de = vise + cale;
    for (let i = 0; i < N; i++) {
      const o = pos + i, e = de + i;
      if (o < 0 || o >= rendu.length / 2 || e < 0 || e >= n) continue;
      rendu[2 * o]! += fenetre[i]! * x[2 * e]!;
      rendu[2 * o + 1]! += fenetre[i]! * x[2 * e + 1]!;
    }
    suite = de + H;
  }
  return rendu;
}

export async function accelerer(nom: string, o: { source: string; cles: string; son?: 'etirer' | 'couper'; fichier?: string }): Promise<Media & { avertissements?: string[] }> {
  const cles = lireCles(o.cles);
  const son = o.son ?? 'etirer';
  if (son !== 'etirer' && son !== 'couper') throw new ErreurRude('--son : etirer ou couper');
  const { media, infos } = await video(nom, o.source);
  const { ips } = lireProjet(nom).format;
  const points = courbe(cles, infos.duree);
  const total = points.at(-1)![1];
  if (total > 3600) throw new ErreurRude(`Résultat de ${Math.round(total)} s : découpez d’abord la source`);
  const lent = Math.min(...points.map((p) => p[2]));
  const avertissements: string[] = [];
  const rendu = await avecDossier(async (dossier) => {
    // Le média de travail est à la cadence du projet : une prise à 120 ou 240 i/s a gardé ses images dans originaux/.
    const origine = lent * infos.video.ips < ips - 0.5 ? await imagesOriginales(nom, media, infos.video, dossier) : null;
    const cadence = origine?.ips ?? infos.video.ips;
    // Pas assez d'images pour le ralenti : ffmpeg les invente à partir des voisines.
    const manque = lent * cadence < ips - 0.5;
    if (manque) {
      avertissements.push(`ralenti à ${lent.toFixed(2)} avec ${Math.round(cadence)} i/s : images intermédiaires calculées (long, et des déformations possibles sur les mouvements rapides et l’eau)`);
      for (const a of avertissements) dire(a);
    }
    const filtreV = [
      ...(origine ? ['settb=AVTB'] : []),
      ...(manque ? [interpoler(Math.min(240, Math.round(ips / lent)), infos.duree)] : []),
      // Vraies images : un cheveu de retard, pour que celles qui tombent entre deux places ne s’y rangent pas au hasard.
      `setpts='(${expression(points)})/TB${origine ? `+${0.001 / ips}/TB` : ''}'`, `fps=${ips}`,
    ].join(',');
    const entreeSon: string[] = [];
    if (son === 'etirer' && infos.audio) {
      const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', media.chemin, '-map', '0:a:0', '-af', `aresample=${HZ}:async=1:first_pts=0`, '-ac', '2', '-ar', String(HZ), '-f', 'f32le', 'pipe:1']);
      const etire = etirer(new Float32Array(sortie.buffer.slice(sortie.byteOffset, sortie.byteOffset + sortie.length)), points);
      const brut = join(dossier, 'son.f32');
      writeFileSync(brut, new Uint8Array(etire.buffer));
      entreeSon.push('-f', 'f32le', '-ar', String(HZ), '-ac', '2', '-i', brut);
    }
    return produire(nom, o.fichier ?? `${nomSimple(media.chemin)}-vitesse`, [
      '-i', origine?.chemin ?? media.chemin, ...entreeSon, '-filter_complex', `[0:V:0]${filtreV}[v]`, '-map', '[v]',
      ...(entreeSon.length ? ['-map', '1:a', '-c:a', 'pcm_s24le'] : []), ...encodageVideo(ips), '-t', String(ms(total)),
    ], 'accelerer', { source: o.source, cles: o.cles, son });
  });
  return { ...rendu, ...(avertissements.length ? { avertissements } : {}) };
}

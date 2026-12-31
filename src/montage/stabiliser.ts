// Stabilisation : Vision mesure le déplacement d'une image à l'autre, la trajectoire est lissée, puis chaque
// image est replacée, avec un léger recadrage qui évite les bords noirs. Le son est copié tel quel.
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { enChaine, fluxVideo, outilNatif } from '../generation/detourage-video.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, sonder } from '../noyau/processus.ts';
import { ecrireFiche, nouveauMedia, type Media } from '../noyau/projet.ts';
import { avecDossier, encodageVideo, ms, nomSimple, ouvrirMedia } from './commun.ts';
import { coupes, mesurer } from './reperer.ts';

/** Lissage (secondes) et part de l'image sacrifiée de chaque côté. */
const FORCES = { leger: { sigma: 0.35, marge: 0.05 }, fort: { sigma: 1.2, marge: 0.1 } };
export type ForceStab = keyof typeof FORCES;

/** Moyenne gaussienne ; aux bords, la suite est prolongée par symétrie pour ne pas freiner un panoramique. */
function lisser(v: number[], sigma: number): number[] {
  const n = v.length, rayon = Math.ceil(2.5 * sigma);
  const a = (i: number) => (i < 0 ? 2 * v[0]! - v[Math.min(n - 1, -i)]! : i >= n ? 2 * v[n - 1]! - v[Math.max(0, 2 * n - 2 - i)]! : v[i]!);
  const poids = Array.from({ length: 2 * rayon + 1 }, (_, k) => Math.exp(-((k - rayon) ** 2) / (2 * sigma * sigma)));
  const total = poids.reduce((s, p) => s + p, 0);
  return v.map((_, i) => poids.reduce((s, p, k) => s + p * a(i + k - rayon), 0) / total);
}

/** Correction [dx, dy, angle, zoom] de chaque image, d'après les mouvements mesurés (mêmes unités). */
export function corriger(mouvements: number[][], o: { sigma: number; l: number; h: number; marge: number }): number[][] {
  const { l, h, marge } = o;
  const zoom = 1 / (1 - 2 * marge);
  const axes = [0, 1, 2].map((k) => {
    let p = 0;
    // Un saut énorme est une coupe ou une erreur de mesure, pas un tremblement.
    const trajet = mouvements.map((m) => (p += Math.abs(m[k]!) > (k === 2 ? 0.08 : 0.15 * l) ? 0 : m[k]!));
    const doux = lisser(trajet, o.sigma);
    const limite = k === 0 ? marge * l : k === 1 ? marge * h : (marge * h) / l;
    return trajet.map((v, i) => Math.max(-limite, Math.min(limite, doux[i]! - v)));
  });
  // La translation s’applique après le recadrage, qui agrandit aussi le mouvement.
  return mouvements.map((_, i) => [axes[0]![i]! * zoom, axes[1]![i]! * zoom, axes[2]![i]!, zoom]);
}

/** Secousse moyenne d'une vidéo (variation du déplacement d'une image à l'autre), en % de la largeur. */
export async function secousse(chemin: string, ips: number): Promise<number> {
  const m = await mesurer(chemin, ips);
  const ruptures = new Set(coupes(m));
  const s = m.flatMap((x, i) => (i < 2 || ruptures.has(i) || ruptures.has(i - 1) ? [] : [Math.hypot(x.dx - m[i - 1]!.dx, x.dy - m[i - 1]!.dy)]));
  return (100 * s.reduce((a, b) => a + b, 0)) / (s.length || 1);
}

export async function stabiliser(nom: string, o: { source: string; force?: ForceStab; fichier?: string }): Promise<Media & { secousseAvant: number; secousseApres: number }> {
  const force = o.force ?? 'leger';
  if (!Object.hasOwn(FORCES, force)) throw new ErreurRude('--force : leger ou fort');
  const media = ouvrirMedia(nom, o.source);
  const infos = await sonder(media.chemin);
  if (!infos.video) throw new ErreurRude(`Aucune image dans « ${o.source} »`);
  const flux = await fluxVideo(media.chemin);
  const l = 2 * Math.round(flux.largeur / 2), h = 2 * Math.round(flux.hauteur / 2);
  const petit = Math.min(1, 640 / l);
  const pl = 2 * Math.round((l * petit) / 2), ph = 2 * Math.round((h * petit) / 2);
  const [n, d] = flux.cadence.split('/').map(Number);
  const ips = n! / (d || 1);
  const binaire = await outilNatif('stabiliser');
  const silence = ['-hide_banner', '-nostdin', '-loglevel', 'error'];
  const brut = (largeur: number, hauteur: number) => [...silence, '-i', media.chemin, '-map', '0:V:0',
    '-vf', `${flux.variable ? `fps=${flux.cadence},` : ''}scale=${largeur}:${hauteur}:flags=bicubic:in_color_matrix=bt709,setsar=1,format=bgra`,
    '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1'];
  const { chemin, relatif } = nouveauMedia(nom, o.fichier ?? `${nomSimple(media.chemin)}-stable`, 'mov');
  const provisoire = join(dirname(chemin), `.${process.pid}-${relatif.split('/').pop()}`);
  try {
    dire(`mesure du tremblement de ${o.source}`);
    const { sortie } = await enChaine([['ffmpeg', brut(pl, ph)], [binaire, ['mesurer', String(pl), String(ph)]]]);
    const mouvements = (JSON.parse(sortie.toString()) as number[][]).map(([x, y, a]) => [(x! * l) / pl, (y! * h) / ph, a!]);
    const reglage = FORCES[force];
    const corrections = corriger(mouvements, { sigma: reglage.sigma * ips, marge: reglage.marge, l, h });
    dire('recadrage image par image');
    await avecDossier(async (dossier) => {
      const fichier = join(dossier, 'corrections.json');
      writeFileSync(fichier, JSON.stringify(corrections));
      await enChaine([
        ['ffmpeg', brut(l, h)],
        [binaire, ['appliquer', String(l), String(h), fichier]],
        ['ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-video_size', `${l}x${h}`, '-framerate', flux.cadence, '-i', 'pipe:0',
          '-i', media.chemin, '-map', '0:v', '-map', '1:a:0?', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', ...encodageVideo(ips), '-c:a', 'copy', '-f', 'mov', provisoire]],
      ]);
    });
    const [secousseAvant, secousseApres] = (await Promise.all([secousse(media.chemin, ips), secousse(provisoire, ips)])).map(ms) as [number, number];
    renameSync(provisoire, chemin);
    const sorti = await sonder(chemin);
    const taille = { duree: sorti.duree, largeur: l, hauteur: h };
    ecrireFiche(chemin, {
      fichier: relatif, outil: 'stabiliser', cree: new Date().toISOString(), ...taille,
      demande: { source: o.source, force, racine: nomSimple(chemin), secousseAvant, secousseApres },
    });
    if (secousseApres > 0.9 * secousseAvant) dire('peu de gain : le plan bougeait peu, ou le mouvement n’est pas rattrapable (eau, flou)');
    return { source: relatif, chemin, ...taille, secousseAvant, secousseApres };
  } finally {
    rmSync(provisoire, { force: true });
  }
}

// Le moteur de rendu : projet.json → MP4, et images d'aperçu passant exactement par le même dessin.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire } from '../noyau/processus.ts';
import { dossierDe } from '../noyau/projet.ts';
import { mixer } from './audio.ts';
import { charger, type Montage } from './montage.ts';
import { fonte } from './polices.ts';
import { Scene } from './scene.ts';

export interface OptionsRendu { sortie?: string; brouillon?: boolean; format?: string; de?: number; a?: number; /** Autre fichier de sous-titres : une version traduite, par exemple. */ sousTitres?: string }

const etiquette = (m: Montage, format: string | undefined) => format ?? `${m.plein.largeur}x${m.plein.hauteur}`;

function destination(nom: string, demandee: string | undefined, parDefaut: string): string {
  const fichier = demandee ? resolve(demandee) : join(dossierDe(nom), 'rendus', parDefaut);
  mkdirSync(dirname(fichier), { recursive: true });
  return fichier;
}

/** ffmpeg qui reçoit les images brutes sur son entrée et la bande son en fichier. */
function encodeur(m: Montage, brouillon: boolean, son: string, sortie: string) {
  const video = brouillon
    ? ['-c:v', 'h264_videotoolbox', '-q:v', '55', '-profile:v', 'high']
    : ['-c:v', 'libx264', '-crf', '18', '-preset', 'medium'];
  const p = spawn('ffmpeg', [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-video_size', `${m.largeur}x${m.hauteur}`, '-framerate', String(m.ips), '-i', 'pipe:0',
    '-i', son, '-map', '0:v', '-map', '1:a',
    // Conversion réellement faite en bt709, puis étiquetée comme telle.
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
    ...video, '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-f', 'mp4', sortie,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });
  let erreurs = '';
  p.stderr.setEncoding('utf8').on('data', (d: string) => { erreurs = (erreurs + d).slice(-4000); });
  p.stdin.on('error', () => {}); // l'échec remonte par la fin du processus
  const fin = once(p, 'close').then(([code]) => {
    if (code !== 0) throw new ErreurRude(`ffmpeg a échoué à l'encodage (code ${code}) : ${erreurs.trim().slice(-1500)}`);
  });
  fin.catch(() => {});
  return {
    fin,
    /** Attend que ffmpeg ait pris l'image : la mémoire reste constante. */
    async ecrire(pixels: Buffer): Promise<void> {
      const erreur = await new Promise((ok) => p.stdin.write(pixels, ok));
      if (erreur) { await fin; throw erreur; }
    },
    terminer(): Promise<void> { p.stdin.end(); return fin; },
    abandonner(): void { p.kill('SIGKILL'); },
  };
}

export async function rendre(nom: string, options: OptionsRendu = {}) {
  const depart = performance.now();
  const m = await charger(nom, options);
  const total = m.images / m.ips;
  const de = options.de ?? 0, a = Math.min(options.a ?? total, total);
  const premiere = Math.round(de * m.ips), derniere = Math.round(a * m.ips);
  if (!(de >= 0 && derniere > premiere)) throw new ErreurRude(`Extrait vide : de ${de} s à ${a} s pour un montage de ${total.toFixed(2)} s`);
  const images = derniere - premiere;

  const fichier = destination(nom, options.sortie, `${nom}-${etiquette(m, options.format)}${options.de !== undefined || options.a !== undefined ? '-extrait' : ''}${options.sousTitres ? `-${basename(options.sousTitres, '.json')}` : ''}${options.brouillon ? '-brouillon' : ''}.mp4`);
  const provisoire = join(dirname(fichier), `.${basename(fichier)}.${process.pid}.tmp.mp4`);
  const travail = mkdtempSync(join(tmpdir(), 'rude-rendu-'));
  const nettoyer = () => { rmSync(travail, { recursive: true, force: true }); rmSync(provisoire, { force: true }); };
  const interrompre = () => { nettoyer(); process.exit(130); };
  process.once('SIGINT', interrompre).once('SIGTERM', interrompre);

  const scene = new Scene(m);
  let sortie: ReturnType<typeof encodeur> | null = null;
  try {
    dire('mixage du son');
    const son = join(travail, 'son.wav');
    await mixer(m, son, premiere / m.ips, images / m.ips);
    dire(`rendu de ${images} images en ${m.largeur}x${m.hauteur}`);
    sortie = encodeur(m, !!options.brouillon, son, provisoire);
    // L'image suivante se dessine pendant que la précédente part vers ffmpeg.
    let envoi: Promise<void> = Promise.resolve();
    let annonce = performance.now();
    for (let n = premiere; n < derniere; n++) {
      const pixels = (await scene.image(n)).data();
      await envoi;
      envoi = sortie.ecrire(pixels);
      envoi.catch(() => {});
      if (performance.now() - annonce > 5000) {
        annonce = performance.now();
        dire(`${Math.round((100 * (n - premiere)) / images)} %`);
      }
    }
    await envoi;
    await sortie.terminer();
    renameSync(provisoire, fichier);
  } catch (e) {
    sortie?.abandonner();
    throw e;
  } finally {
    scene.liberer();
    process.off('SIGINT', interrompre).off('SIGTERM', interrompre);
    nettoyer();
  }
  return {
    fichier, duree: images / m.ips, images, largeur: m.largeur, hauteur: m.hauteur,
    secondesDeCalcul: Math.round((performance.now() - depart) / 10) / 100,
  };
}

/** Planche contact : toutes les images à la même taille, chacune avec son temps. */
function planche(vignettes: { toile: Canvas; t: number }[], largeur: number, hauteur: number): Canvas {
  const colonnes = Math.min(vignettes.length, largeur > hauteur ? 3 : 5);
  const lignes = Math.ceil(vignettes.length / colonnes);
  const bord = 12, legende = 40;
  const c = createCanvas(colonnes * (largeur + bord) + bord, lignes * (hauteur + legende + bord) + bord);
  const x = c.getContext('2d');
  x.fillStyle = '#2b2b30';
  x.fillRect(0, 0, c.width, c.height);
  x.font = fonte(600, 24);
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  vignettes.forEach((v, i) => {
    const px = bord + (i % colonnes) * (largeur + bord), py = bord + Math.floor(i / colonnes) * (hauteur + legende + bord);
    x.drawImage(v.toile, px, py);
    x.fillStyle = '#ffffff';
    x.fillText(`${v.t.toFixed(2)} s`, px + largeur / 2, py + hauteur + legende / 2);
  });
  return c;
}

export async function apercu(nom: string, temps: number[], options: { format?: string; sortie?: string } = {}) {
  if (!temps.length || temps.some((t) => !Number.isFinite(t) || t < 0)) throw new ErreurRude('Donnez au moins un temps positif, en secondes');
  const m = await charger(nom, options);
  const scene = new Scene(m);
  const rang = (t: number) => Math.min(Math.round(t * m.ips), m.images - 1);
  // Vignettes : assez grandes pour lire les sous-titres.
  const f = Math.min(1, (m.largeur > m.hauteur ? 640 : 360) / m.largeur);
  const l = Math.round(m.largeur * f), h = Math.round(m.hauteur * f);
  const vignettes: { toile: Canvas; t: number }[] = [];
  let image: Canvas | null = null;
  try {
    for (const t of temps) {
      const n = rang(t);
      const toile = await scene.image(n);
      if (temps.length === 1) image = toile;
      else {
        const petite = createCanvas(l, h);
        const x = petite.getContext('2d');
        x.imageSmoothingQuality = 'high';
        x.drawImage(toile, 0, 0, l, h);
        vignettes.push({ toile: petite, t: n / m.ips });
      }
      // Chaque instant repart d'une recherche rapide dans les vidéos, quel que soit l'ordre demandé.
      scene.liberer();
    }
  } finally {
    scene.liberer();
  }
  const suffixe = image ? `apercu-${(rang(temps[0]!) / m.ips).toFixed(2)}s` : 'planche';
  const fichier = destination(nom, options.sortie, `${nom}-${etiquette(m, options.format)}-${suffixe}.png`);
  writeFileSync(fichier, await (image ?? planche(vignettes, l, h)).encode('png'));
  return { fichier };
}

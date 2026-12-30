// Importation d'un rush : l'original est recopié dans originaux/, puis un fichier de travail régulier
// est fabriqué dans medias/ (image droite, pixels carrés, SDR BT.709, cadence constante, son 48 kHz).
import { chmodSync, constants, copyFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { RACINE } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer } from '../noyau/processus.ts';
import { ecrireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import { avecDossier, HZ, ms, nomSimple, sousDossier } from './commun.ts';
import { ecrireCube, type Source } from './couleurs.ts';

export type Genre = 'video' | 'son' | 'image';
export type Importation = Media & { genre: Genre; original: string };

const PHOTOS = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.tif', '.tiff', '.bmp', '.webp', '.dng', '.avif']);

interface Flux {
  codec_type: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string;
  sample_aspect_ratio?: string; color_space?: string; color_transfer?: string; color_primaries?: string; color_range?: string; field_order?: string;
  r_frame_rate?: string; avg_frame_rate?: string; start_time?: string; duration?: string; channels?: number; index: number;
  disposition?: { attached_pic?: number }; side_data_list?: { rotation?: number }[];
}

export interface Sonde { video: Flux | undefined; audio: Flux | undefined; duree: number; debut: number }

export async function ausculter(fichier: string): Promise<Sonde> {
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', fichier]);
  const d = JSON.parse(sortie.toString()) as { format?: { duration?: string; start_time?: string }; streams?: Flux[] };
  const video = d.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic && s.width);
  // Les iPhone ajoutent une piste « audio spatial » (APAC) que ffmpeg ne sait pas lire.
  const audio = d.streams?.find((s) => s.codec_type === 'audio' && s.channels && s.codec_name && s.codec_name !== 'unknown' && s.codec_name !== 'apac');
  return { video, audio, duree: Number(d.format?.duration) || 0, debut: Number(d.format?.start_time) || 0 };
}

const fraction = (s: string | undefined) => { const [n, m] = (s ?? '').split(/[/:]/).map(Number); return n && m ? n / m : 0; };
const pair = (v: number) => 2 * Math.max(8, Math.round(v / 2));

/** Ce que l'image d'origine demande comme traitement. */
export function examiner(v: Flux) {
  const rotation = v.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0;
  const sar = fraction(v.sample_aspect_ratio) || 1;
  let largeur = Math.round(v.width! * sar), hauteur = v.height!;
  if (Math.abs(rotation) % 180 === 90) [largeur, hauteur] = [hauteur, largeur];
  const hdr: Source | null = v.color_transfer === 'arib-std-b67' ? 'hlg' : v.color_transfer === 'smpte2084' ? 'pq' : v.color_primaries === 'bt2020' ? 'sdr2020' : null;
  const moyenne = fraction(v.avg_frame_rate), nominale = fraction(v.r_frame_rate);
  return {
    largeur, hauteur, rotation, hdr,
    ips: moyenne || nominale,
    variable: !!moyenne && !!nominale && Math.abs(moyenne - nominale) / nominale > 0.001,
    entrelace: ['tt', 'bb', 'tb', 'bt'].includes(v.field_order ?? ''),
  };
}

/** Outil Swift compilé à la première utilisation s'il manque. */
async function redresser(): Promise<string> {
  const outil = join(RACINE, 'outils/redresser');
  if (!existsSync(outil)) await lancer('swiftc', ['-O', join(RACINE, 'natif/redresser.swift'), '-o', outil]);
  return outil;
}

async function importerVideo(source: string, sortie: string, s: Sonde, format: { largeur: number; hauteur: number; ips: number }, travail: string) {
  const v = examiner(s.video!);
  const { ips } = format;
  // Garder de quoi zoomer et recadrer (25 % de marge), sans traîner du 4K inutile.
  const f = Math.min(1, 1.25 * Math.max(format.largeur / v.largeur, format.hauteur / v.hauteur));
  const largeur = pair(v.largeur * f), hauteur = pair(v.hauteur * f);

  // t0 commun aux deux pistes : un son qui part après l'image reste après l'image.
  const debutV = Number(s.video!.start_time) || 0, debutA = s.audio ? Number(s.audio.start_time) || 0 : debutV;
  const t0 = Math.min(debutV, debutA);
  const finV = debutV - t0 + (Number(s.video!.duration) || s.duree - (debutV - s.debut));
  const finA = s.audio ? debutA - t0 + (Number(s.audio.duration) || s.duree - (debutA - s.debut)) : 0;
  const images = Math.max(1, Math.round(Math.max(finV, finA) * ips));
  const echantillons = Math.round((images / ips) * HZ);

  const matrice = s.video!.color_space && s.video!.color_space !== 'unknown' ? s.video!.color_space : v.hauteur >= 720 ? 'bt709' : 'smpte170m';
  const redimension = `scale=${largeur}:${hauteur}:flags=lanczos+accurate_rnd+full_chroma_int`;
  const couleurs: string[] = [];
  if (v.hdr) {
    const cube = join(travail, 'hdr.cube');
    ecrireCube(cube, v.hdr);
    couleurs.push(`${redimension}:in_color_matrix=bt2020`, 'format=gbrp16le', `lut3d=file=${cube}:interp=tetrahedral`, 'scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int');
  } else {
    couleurs.push(`${redimension}:in_color_matrix=${matrice.startsWith('bt2020') ? 'bt2020' : matrice}:out_color_matrix=bt709:out_range=tv`);
  }
  const filtreV = [
    ...(v.entrelace ? ['bwdif'] : []),
    `setpts=PTS-${t0}/TB`,
    // Cadence constante : images doublées ou retirées selon leur horodatage, jamais étirées.
    `fps=${ips}:start_time=0`,
    ...couleurs, 'setsar=1', 'format=yuv420p', 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
    `tpad=stop_mode=clone:stop_duration=${ms(Math.max(0, images / ips - finV) + 1)}`,
    `trim=end_frame=${images}`,
  ];
  const filtreA = [`asetpts=PTS-${t0}/TB`, `aresample=${HZ}:async=1:min_hard_comp=0.01:first_pts=0`, `apad=whole_len=${echantillons}`, `atrim=end_sample=${echantillons}`];
  const chaines = [`[0:${s.video!.index}]${filtreV.join(',')}[v]`, ...(s.audio ? [`[0:${s.audio.index}]${filtreA.join(',')}[a]`] : [])];
  await ffmpeg([
    '-copyts', '-i', source, '-filter_complex', chaines.join(';'),
    '-map', '[v]', ...(s.audio ? ['-map', '[a]', '-c:a', 'pcm_s24le', ...((s.audio.channels ?? 1) > 2 ? ['-ac', '2'] : [])] : []),
    // Une image clé toutes les demi-secondes : les coupes et les recherches restent rapides.
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-g', String(Math.max(1, Math.round(ips / 2))), '-pix_fmt', 'yuv420p',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-map_metadata', '-1', '-movflags', '+faststart', '-f', 'mov', sortie,
  ]);
  return {
    duree: images / ips, largeur, hauteur,
    infos: {
      codec: s.video!.codec_name, largeurOrigine: v.largeur, hauteurOrigine: v.hauteur, rotation: v.rotation, hdr: v.hdr,
      cadenceOrigine: ms(v.ips), cadenceVariable: v.variable, cadence: ips, decalageSon: s.audio ? ms(debutA - debutV) : null, sonPresent: !!s.audio,
    },
  };
}

async function genreDe(fichier: string): Promise<{ genre: Genre; sonde: Sonde | null }> {
  if (PHOTOS.has(extname(fichier).toLowerCase())) return { genre: 'image', sonde: null };
  let sonde: Sonde;
  try { sonde = await ausculter(fichier); } catch (e) { throw new ErreurRude(`Fichier illisible : ${fichier} (${messageDe(e).slice(-200)})`, 'Vérifiez qu’il s’ouvre dans QuickTime ou renvoyez-le.'); }
  if (sonde.video) return { genre: 'video', sonde };
  if (sonde.audio) return { genre: 'son', sonde };
  throw new ErreurRude(`Aucune piste vidéo, audio ou image exploitable : ${fichier}`);
}

export async function importer(nom: string, fichiers: string[]): Promise<Importation[]> {
  const projet = lireProjet(nom);
  if (!fichiers.length) throw new ErreurRude('Aucun fichier à importer');
  // Tout est vérifié avant la première copie : pas d'importation à moitié faite.
  const prevus: { chemin: string; genre: Genre; sonde: Sonde | null }[] = [];
  for (const f of fichiers) {
    const chemin = isAbsolute(f) ? f : resolve(f);
    if (!existsSync(chemin) || !statSync(chemin).isFile()) throw new ErreurRude(`Fichier introuvable : ${chemin}`);
    if (!statSync(chemin).size) throw new ErreurRude(`Fichier vide : ${chemin}`);
    prevus.push({ chemin, ...(await genreDe(chemin)) });
  }

  const rendus: Importation[] = [];
  const originaux = sousDossier(nom, 'originaux');
  for (const p of prevus) {
    const extension = extname(p.chemin);
    const tronc = basename(p.chemin, extension);
    let copie = join(originaux, basename(p.chemin));
    for (let i = 2; existsSync(copie); i++) copie = join(originaux, `${tronc}-${i}${extension}`);
    // Clone APFS sur le même volume (instantané, sans place), vraie copie ailleurs.
    copyFileSync(p.chemin, copie, constants.COPYFILE_FICLONE);
    chmodSync(copie, 0o644);

    const { chemin, relatif } = nouveauMedia(nom, tronc, p.genre === 'video' ? 'mov' : p.genre === 'son' ? 'wav' : 'png');
    dire(`importation de ${basename(p.chemin)} → ${relatif}`);
    try {
      let duree: number | undefined, largeur: number | undefined, hauteur: number | undefined, infos: Record<string, unknown> = {};
      if (p.genre === 'video') {
        ({ duree, largeur, hauteur, infos } = await avecDossier((d) => importerVideo(copie, chemin, p.sonde!, projet.format, d)));
      } else if (p.genre === 'son') {
        const a = p.sonde!.audio!;
        await ffmpeg(['-i', copie, '-map', `0:${a.index}`, '-vn', '-af', `aresample=${HZ}`, ...((a.channels ?? 1) > 2 ? ['-ac', '2'] : []), '-c:a', 'pcm_s24le', chemin]);
        duree = ms((await ausculter(chemin)).duree);
        infos = { codec: a.codec_name, canaux: a.channels };
      } else {
        await lancer(await redresser(), [copie, chemin]);
        const image = (await ausculter(chemin)).video!;
        largeur = image.width; hauteur = image.height;
      }
      const taille = { ...(duree ? { duree } : {}), ...(largeur ? { largeur, hauteur: hauteur! } : {}) };
      ecrireFiche(chemin, {
        fichier: relatif, outil: 'importer', cree: new Date().toISOString(), ...taille,
        demande: { genre: p.genre, original: p.chemin, copie: `originaux/${basename(copie)}`, racine: nomSimple(chemin), ...infos },
      });
      rendus.push({ source: relatif, chemin, ...taille, genre: p.genre, original: p.chemin });
    } catch (e) {
      rmSync(chemin, { force: true });
      rmSync(copie, { force: true });
      if (e instanceof ErreurRude) throw new ErreurRude(`Importation impossible : ${p.chemin}. ${e.message.slice(-600)}`);
      throw e;
    }
  }
  return rendus;
}

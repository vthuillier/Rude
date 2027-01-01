// Importation d'un rush : l'original est recopié dans originaux/, puis un fichier de travail régulier
// est fabriqué dans medias/ (image droite, pixels carrés, SDR BT.709, cadence constante, son 48 kHz).
import { chmodSync, constants, copyFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { RACINE } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer } from '../noyau/processus.ts';
import { cheminMedia, dossierDe, ecrireFiche, lireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import { outilNatif } from '../generation/detourage-video.ts';
import { avecDossier, HZ, ms, nomSimple, sousDossier, type Importe } from './commun.ts';
import { ecrireCube, type Source } from './couleurs.ts';

export type Genre = 'video' | 'son' | 'image';
export type Importation = Media & { genre: Genre; original: string; /** Vitesse la plus basse sans image inventée, quand la prise a plus d'images que le projet. */ ralentiPossible?: number };

const PHOTOS = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.tif', '.tiff', '.bmp', '.webp', '.dng', '.avif']);

interface Flux {
  codec_type: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string;
  sample_aspect_ratio?: string; color_space?: string; color_transfer?: string; color_primaries?: string; color_range?: string; field_order?: string;
  r_frame_rate?: string; avg_frame_rate?: string; start_time?: string; duration?: string; channels?: number; index: number;
  disposition?: { attached_pic?: number }; side_data_list?: { rotation?: number }[];
}

export interface Sonde { video: Flux | undefined; audio: Flux | undefined; duree: number; debut: number; sons: number }

export async function ausculter(fichier: string): Promise<Sonde> {
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', fichier]);
  const d = JSON.parse(sortie.toString()) as { format?: { duration?: string; start_time?: string }; streams?: Flux[] };
  const video = d.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic && s.width);
  // Les iPhone ajoutent une piste « audio spatial » (APAC) que ffmpeg ne sait pas lire.
  const sons = d.streams?.filter((s) => s.codec_type === 'audio' && s.channels && s.codec_name && s.codec_name !== 'unknown' && s.codec_name !== 'apac') ?? [];
  return { video, audio: sons[0], duree: Number(d.format?.duration) || 0, debut: Number(d.format?.start_time) || 0, sons: sons.length };
}

/** Instant où une piste se tait. Le MKV ne donne pas sa durée et compte celle du fichier depuis zéro : on lit ses paquets. */
async function finDe(fichier: string, piste: Flux): Promise<number> {
  if (Number(piste.duration)) return (Number(piste.start_time) || 0) + Number(piste.duration);
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-select_streams', String(piste.index), '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', fichier]);
  return sortie.toString().split('\n').reduce((fin, l) => { const [t, d] = l.split(','); return Math.max(fin, (Number(t) || 0) + (Number(d) || 0)); }, 0);
}

const fraction = (s: string | undefined) => { const [n, m] = (s ?? '').split(/[/:]/).map(Number); return n && m ? n / m : 0; };
const pair = (v: number) => 2 * Math.max(8, Math.round(v / 2));

/** Ce que l'image d'origine demande comme traitement. */
export function examiner(v: Flux) {
  const rotation = v.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0;
  const sar = fraction(v.sample_aspect_ratio) || 1;
  let largeur = Math.round(v.width! * sar), hauteur = v.height!;
  if (Math.abs(rotation) % 180 === 90) [largeur, hauteur] = [hauteur, largeur];
  const hdr = (v.color_transfer === 'arib-std-b67' ? 'hlg' : v.color_transfer === 'smpte2084' ? 'pq' : v.color_primaries === 'bt2020' ? 'sdr2020' : null) as Source | null;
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

/** Courbe Apple Log : ffprobe ne la voit pas, AVFoundation si. */
async function journal(source: string, flux: Flux): Promise<Source | null> {
  const muet = !flux.color_transfer || flux.color_transfer === 'unknown';
  if (!muet || !(flux.color_primaries === 'bt2020' || flux.color_space?.startsWith('bt2020'))) return null;
  // Un conteneur qu'AVFoundation n'ouvre pas (MKV) ne doit pas bloquer l'importation.
  const courbe = await lancer(await outilNatif('journal'), [source]).then((r) => r.sortie.toString().trim()).catch((e) => { dire(`courbe log illisible : ${messageDe(e).slice(-200)}`); return ''; });
  if (courbe === 'com.apple.rec2020.apple-log') return 'applelog';
  if (courbe) dire(`attention : courbe « ${courbe} » non reconnue, l’image restera délavée`);
  return null;
}

/** `taille` : celle d'un média déjà importé, à retrouver à l'identique. */
async function importerVideo(source: string, sortie: string, s: Sonde, format: { largeur: number; hauteur: number; ips: number }, travail: string, taille?: { largeur: number; hauteur: number }) {
  const v = examiner(s.video!);
  v.hdr = (await journal(source, s.video!)) ?? v.hdr;
  const { ips } = format;
  // Garder de quoi zoomer et recadrer (25 % de marge), sans traîner du 4K inutile.
  const f = Math.min(1, 1.25 * Math.max(format.largeur / v.largeur, format.hauteur / v.hauteur));
  const { largeur, hauteur } = taille ?? { largeur: pair(v.largeur * f), hauteur: pair(v.hauteur * f) };

  // t0 commun aux deux pistes : un son qui part après l'image reste après l'image.
  const debutV = Number(s.video!.start_time) || 0, debutA = s.audio ? Number(s.audio.start_time) || 0 : debutV;
  const t0 = Math.min(debutV, debutA);
  const finV = (await finDe(source, s.video!)) - t0;
  const finA = s.audio ? (await finDe(source, s.audio)) - t0 : 0;
  if (s.sons > 1) dire(`${basename(source)} a ${s.sons} pistes son : seule la première est gardée`);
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
      cadenceOrigine: ms(v.ips), cadenceVariable: v.variable, cadence: ips, decalageSon: s.audio ? ms(debutA - debutV) : null, sonPresent: !!s.audio, pistesSon: s.sons,
    },
  };
}

/**
 * Pour un ralenti : la prise d'origine reconvertie à sa propre cadence, avec les couleurs, le sens et la taille
 * du média importé. `null` si l'original n'a pas plus d'images que lui.
 */
export async function imagesOriginales(nom: string, media: Importe, image: { largeur: number; hauteur: number; ips: number }, travail: string): Promise<{ chemin: string; ips: number } | null> {
  let fiche = media.fiche;
  // Un son nettoyé garde les images de sa source, telles quelles.
  while (fiche?.outil === 'nettoyer' && typeof fiche.demande.source === 'string') fiche = lireFiche(cheminMedia(nom, fiche.demande.source));
  const ips = Math.round(Number(fiche?.demande.cadenceOrigine));
  if (fiche?.outil !== 'importer' || !(ips > image.ips + 0.5)) return null;
  const original = join(dossierDe(nom), String(fiche.demande.copie));
  if (!existsSync(original)) { dire(`original absent (${fiche.demande.copie}) : ses images en plus sont perdues`); return null; }
  dire(`ralenti : reprise des ${ips} images par seconde de l’original`);
  const chemin = join(travail, 'original.mov');
  await importerVideo(original, chemin, await ausculter(original), { ...image, ips }, travail, image);
  return { chemin, ips };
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
      let ralentiPossible: number | undefined;
      if (p.genre === 'video') {
        ({ duree, largeur, hauteur, infos } = await avecDossier((d) => importerVideo(copie, chemin, p.sonde!, projet.format, d)));
        const cadence = Math.round(Number(infos.cadenceOrigine));
        if (cadence > projet.format.ips + 0.5) ralentiPossible = Math.max(0.1, Math.ceil((1000 * projet.format.ips) / cadence) / 1000);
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
      const lent = ralentiPossible ? { ralentiPossible } : {};
      ecrireFiche(chemin, {
        fichier: relatif, outil: 'importer', cree: new Date().toISOString(), ...taille,
        demande: { genre: p.genre, original: p.chemin, copie: `originaux/${basename(copie)}`, racine: nomSimple(chemin), ...infos, ...lent },
      });
      rendus.push({ source: relatif, chemin, ...taille, genre: p.genre, original: p.chemin, ...lent });
    } catch (e) {
      rmSync(chemin, { force: true });
      rmSync(copie, { force: true });
      if (e instanceof ErreurRude) throw new ErreurRude(`Importation impossible : ${p.chemin}. ${e.message.slice(-600)}`);
      throw e;
    }
  }
  return rendus;
}

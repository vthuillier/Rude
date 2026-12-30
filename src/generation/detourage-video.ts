// Personne isolée dans une vidéo : ffmpeg décode, natif/personne.swift pose la transparence, ffmpeg encode en HEVC avec alpha.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { RACINE } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, lancer, sonder } from '../noyau/processus.ts';
import { cheminMedia, ecrireFiche, nouveauMedia, type Media } from '../noyau/projet.ts';
import { avecVerrou } from '../noyau/verrou.ts';

/** Chemin de l'outil Swift, compilé s'il manque ou si sa source a changé. */
export async function outilNatif(nom: string): Promise<string> {
  const source = join(RACINE, 'natif', `${nom}.swift`), binaire = join(RACINE, 'outils', nom);
  if (existsSync(binaire) && statSync(binaire).mtimeMs >= statSync(source).mtimeMs) return binaire;
  dire(`compilation de outils/${nom}`);
  mkdirSync(dirname(binaire), { recursive: true });
  const provisoire = `${binaire}.${process.pid}.tmp`;
  try {
    await lancer('swiftc', ['-O', source, '-o', provisoire], { delaiMs: 5 * 60_000 });
    renameSync(provisoire, binaire);
  } finally {
    rmSync(provisoire, { force: true });
  }
  return binaire;
}

/**
 * Programmes branchés l'un sur l'autre, sans tout garder en mémoire. Rend la sortie du dernier
 * et les messages de chacun ; au premier échec, les autres sont arrêtés.
 */
export async function enChaine(etapes: [programme: string, args: string[]][]): Promise<{ sortie: Buffer; erreurs: string[] }> {
  const processus = etapes.map(([programme, args]) => spawn(programme, args, { stdio: ['pipe', 'pipe', 'pipe'] }));
  const erreurs = etapes.map(() => '');
  const sortie: Buffer[] = [];
  let premiere: ErreurRude | null = null;
  const fins = processus.map((p, i) => new Promise<void>((ok) => {
    const echouer = (cause: string) => {
      premiere ??= new ErreurRude(`${etapes[i]![0].split('/').pop()} a échoué : ${cause}`);
      for (const autre of processus) autre.kill('SIGKILL');
    };
    p.stderr.setEncoding('utf8').on('data', (d: string) => { erreurs[i] = (erreurs[i] + d).slice(-4000); });
    p.on('error', (e) => { echouer(messageDe(e)); ok(); });
    p.on('close', (code) => { if (code !== 0 && code !== null) echouer(erreurs[i]!.trim().slice(-1500) || `code ${code}`); ok(); });
  }));
  processus[0]!.stdin.end();
  // Un tuyau rompu vient toujours d'un programme arrêté : c'est son message qui compte.
  const tuyaux = processus.slice(1).map((p, i) => pipeline(processus[i]!.stdout, p.stdin).catch(() => {}));
  processus.at(-1)!.stdout.on('data', (d: Buffer) => sortie.push(d));
  await Promise.all([...fins, ...tuyaux]);
  if (premiere) throw premiere;
  return { sortie: Buffer.concat(sortie), erreurs };
}

export interface Flux {
  /** Dimensions affichées, rotation et pixels non carrés compris. */
  largeur: number; hauteur: number;
  cadence: string;
  /** Cadence variable (téléphone) : il faut la régulariser. */
  variable: boolean;
  matrice: string;
  duree: number;
}

export async function fluxVideo(fichier: string): Promise<Flux> {
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-of', 'json', '-select_streams', 'V:0', '-show_entries',
    'format=duration:stream=duration,width,height,sample_aspect_ratio,r_frame_rate,avg_frame_rate,color_space:stream_side_data=rotation', fichier]);
  const d = JSON.parse(sortie.toString()) as {
    format?: { duration?: string };
    streams?: { duration?: string; width: number; height: number; sample_aspect_ratio?: string; r_frame_rate: string; avg_frame_rate: string; color_space?: string; side_data_list?: { rotation?: number }[] }[];
  };
  const v = d.streams?.[0];
  if (!v) throw new ErreurRude(`Aucune image dans ${fichier}`);
  const [n, m] = (v.sample_aspect_ratio ?? '1:1').split(':').map(Number);
  let largeur = Math.round(v.width * (n && m ? n / m : 1)), hauteur = v.height;
  if (Math.abs(v.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0) % 180 === 90) [largeur, hauteur] = [hauteur, largeur];
  const debit = (r: string) => { const [a, b] = r.split('/').map(Number); return b ? a! / b : 0; };
  const variable = debit(v.avg_frame_rate) > 0 && Math.abs(debit(v.r_frame_rate) / debit(v.avg_frame_rate) - 1) > 0.005;
  return {
    largeur, hauteur, variable,
    cadence: debit(v.avg_frame_rate) > 0 && variable ? v.avg_frame_rate : v.r_frame_rate,
    matrice: v.color_space ?? 'unknown',
    duree: Number(v.duration) || Number(d.format?.duration) || 0,
  };
}

/** `depart` et `duree` en secondes de la source ; sans eux, toute la vidéo. */
export async function detourerVideo(nom: string, o: { source: string; depart?: number; duree?: number; fichier?: string }): Promise<Media> {
  const entree = cheminMedia(nom, o.source);
  if (!existsSync(entree)) throw new ErreurRude(`Vidéo introuvable : ${o.source}`);
  const flux = await fluxVideo(entree);
  const depart = o.depart ?? 0;
  if (!(depart >= 0 && (!flux.duree || depart < flux.duree))) throw new ErreurRude(`Départ hors de la vidéo : ${depart} s`);
  if (o.duree !== undefined && !(o.duree > 0)) throw new ErreurRude('Durée attendue positive');
  const { largeur, hauteur } = flux;
  const extrait = [...(depart ? ['-ss', String(depart)] : []), ...(o.duree === undefined ? [] : ['-t', String(o.duree)]), '-i', entree];
  const matrice = flux.matrice === 'unknown' && hauteur >= 720 ? ':in_color_matrix=bt709' : '';
  const binaire = await outilNatif('personne');
  const { chemin, relatif } = nouveauMedia(nom, o.fichier ?? `${o.source.split('/').pop()!.replace(/\.\w+$/, '')}-detoure`, 'mov');
  const provisoire = join(dirname(chemin), `.${process.pid}-${relatif.split('/').pop()}`);
  const silence = ['-hide_banner', '-nostdin', '-loglevel', 'error'];

  try {
    const { erreurs } = await avecVerrou('détourage vidéo', () => enChaine([
      ['ffmpeg', [...silence, ...extrait, '-map', '0:V:0',
        '-vf', `${flux.variable ? `fps=${flux.cadence},` : ''}scale=${largeur}:${hauteur}:flags=bicubic${matrice},setsar=1,format=bgra`,
        '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']],
      [binaire, [String(largeur), String(hauteur)]],
      ['ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'rawvideo', '-pix_fmt', 'bgra', '-video_size', `${largeur}x${hauteur}`, '-framerate', flux.cadence, '-i', 'pipe:0',
        ...extrait, '-map', '0:v', '-map', '1:a:0?',
        // setparams : sans lui, le fichier n'est pas étiqueté et les couleurs dérivent à la relecture.
        '-vf', 'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709',
        '-c:v', 'hevc_videotoolbox', '-allow_sw', '1', '-q:v', '78', '-alpha_quality', '0.95', '-tag:v', 'hvc1',
        '-c:a', 'pcm_s16le', provisoire]],
    ]));
    const bilan = JSON.parse(erreurs[1]!.trim().split('\n').at(-1)!) as { images: number; vides: number };
    if (!bilan.images) throw new ErreurRude('Aucune image lue dans la vidéo');
    if (bilan.vides === bilan.images) throw new ErreurRude('Aucune personne trouvée dans la vidéo');
    if (bilan.vides) dire(`attention : ${bilan.vides} image(s) sur ${bilan.images} sans personne`);
    renameSync(provisoire, chemin);
    const infos = { duree: (await sonder(chemin)).duree, largeur, hauteur };
    ecrireFiche(chemin, {
      fichier: relatif, outil: 'Apple Vision (personne)', cree: new Date().toISOString(), ...infos,
      demande: { source: o.source, depart, duree: o.duree, images: bilan.images, sansPersonne: bilan.vides },
    });
    return { source: relatif, chemin, ...infos };
  } finally {
    rmSync(provisoire, { force: true });
  }
}

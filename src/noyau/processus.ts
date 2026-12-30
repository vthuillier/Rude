import { spawn } from 'node:child_process';
import { ErreurRude } from './erreurs.ts';

export interface OptionsProcessus {
  entree?: string | Uint8Array;
  env?: Record<string, string>;
  dossier?: string;
  /** Reçoit chaque ligne écrite sur stderr. */
  surLigne?: (ligne: string) => void;
  delaiMs?: number;
}

/** Lance un programme et rend ses sorties. Échoue avec la fin de stderr. */
export function lancer(programme: string, args: string[], options: OptionsProcessus = {}): Promise<{ sortie: Buffer; erreurs: string }> {
  return new Promise((ok, echec) => {
    const p = spawn(programme, args, {
      cwd: options.dossier,
      env: { ...process.env, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const sortie: Buffer[] = [];
    let erreurs = '';
    let reste = '';
    let expire = false;
    const minuteur = options.delaiMs
      ? setTimeout(() => { expire = true; p.kill('SIGKILL'); }, options.delaiMs)
      : undefined;
    p.stdout.on('data', (d: Buffer) => sortie.push(d));
    p.stderr.setEncoding('utf8').on('data', (d: string) => {
      erreurs = (erreurs + d).slice(-20_000);
      if (!options.surLigne) return;
      const lignes = (reste + d).split(/[\r\n]+/);
      reste = lignes.pop() ?? '';
      for (const l of lignes) if (l.trim()) options.surLigne(l);
    });
    p.on('error', (e) => { clearTimeout(minuteur); echec(new ErreurRude(`${programme} introuvable : ${e.message}`)); });
    p.on('close', (code) => {
      clearTimeout(minuteur);
      if (code === 0) return ok({ sortie: Buffer.concat(sortie), erreurs });
      const cause = expire ? `délai de ${options.delaiMs} ms dépassé` : `code ${code}`;
      echec(new ErreurRude(`${programme.split('/').pop()} a échoué (${cause}) : ${erreurs.trim().slice(-1500)}`));
    });
    p.stdin.on('error', () => {}); // le programme peut fermer son entrée avant la fin ; l'échec remonte par « close »
    p.stdin.end(options.entree);
  });
}

export const ffmpeg = (args: string[], options?: OptionsProcessus) =>
  lancer('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args], options);

export interface InfosMedia {
  duree: number;
  video?: { largeur: number; hauteur: number; ips: number; codec: string; alpha: boolean };
  audio?: { frequence: number; canaux: number; codec: string };
}

export async function sonder(fichier: string): Promise<InfosMedia> {
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', fichier]);
  const d = JSON.parse(sortie.toString()) as { format?: { duration?: string }; streams?: Record<string, string | number>[] };
  const v = d.streams?.find((s) => s.codec_type === 'video');
  const a = d.streams?.find((s) => s.codec_type === 'audio');
  const [n, m] = String(v?.avg_frame_rate ?? '0/1').split('/').map(Number);
  return {
    duree: Number(d.format?.duration ?? 0) || 0,
    ...(v ? { video: { largeur: Number(v.width), hauteur: Number(v.height), ips: m ? (n ?? 0) / m : 0, codec: String(v.codec_name), alpha: /a/.test(String(v.pix_fmt).replace(/^gray/, '')) && /rgba|bgra|argb|abgr|yuva|gbrap|ya/.test(String(v.pix_fmt)) } } : {}),
    ...(a ? { audio: { frequence: Number(a.sample_rate), canaux: Number(a.channels), codec: String(a.codec_name) } } : {}),
  };
}

/** Progression lisible par Claude : sur stderr, jamais mêlée au résultat JSON. */
export const dire = (message: string) => { if (!process.env.RUDE_SILENCE) process.stderr.write(`· ${message}\n`); };

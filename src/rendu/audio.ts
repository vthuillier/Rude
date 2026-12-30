// Mixage : une seule passe ffmpeg pour les pistes, puis la normalisation en deux passes.
import { rmSync } from 'node:fs';
import { ffmpeg, lancer } from '../noyau/processus.ts';
import type { Montage } from './montage.ts';

const CIBLE = { I: -14, TP: -1.5 }; // 0,5 dB de marge sous -1 dBTP pour l'encodage AAC
const HZ = 48000;
/** Secondes lues de part et d'autre d'un passage, pour que la coupe reste exacte à l'échantillon. */
const MARGE = 0.5;

interface Source {
  bus: 'voix' | 'fond' | 'effets';
  fichier: string;
  dureeSource: number;
  depart: number;
  debut: number;
  duree: number;
  boucle: boolean;
  vitesse: number;
  gain: number;
  fonduEntree: number;
  fonduSortie: number;
}

function sourcesDe(m: Montage, duree: number): Source[] {
  const sources: Source[] = [];
  for (const s of m.projet.sons) {
    const { fichier, duree: dureeSource } = m.sons.get(s)!;
    const depart = s.depart ?? 0;
    sources.push({
      bus: s.role === 'voix' ? 'voix' : s.role === 'effet' ? 'effets' : 'fond',
      fichier, dureeSource, depart, debut: s.debut,
      duree: s.duree ?? (s.boucle ? duree - s.debut : dureeSource - depart),
      boucle: !!s.boucle, vitesse: 1, gain: s.gain ?? 0, fonduEntree: s.fonduEntree ?? 0, fonduSortie: s.fonduSortie ?? 0,
    });
  }
  for (const [c, v] of m.videos) {
    if (c.gain === undefined || !v.audio) continue;
    const depart = c.depart ?? 0, vitesse = c.vitesse ?? 1, boucle = c.fin === 'boucler';
    sources.push({
      bus: c.parle ? 'voix' : 'effets', fichier: v.fichier, dureeSource: v.duree, depart, debut: c.debut,
      duree: boucle ? c.duree : Math.min(c.duree, (v.duree - depart) / vitesse),
      // 10 ms de fondu évitent les claquements aux coupes.
      boucle, vitesse, gain: c.gain, fonduEntree: 0.01, fonduSortie: 0.01,
    });
  }
  // Une source qui commence après la fin, ou après sa propre fin, ne s'entend pas.
  return sources
    .map((s) => ({ ...s, duree: Math.min(s.duree, duree - s.debut) }))
    .filter((s) => s.duree > 0.001 && s.depart < s.dureeSource);
}

/** atempo n'accepte pas moins de 0,5 : on enchaîne. */
function tempo(vitesse: number): string[] {
  const filtres: string[] = [];
  for (; vitesse < 0.5; vitesse /= 0.5) filtres.push('atempo=0.5');
  if (vitesse !== 1) filtres.push(`atempo=${vitesse}`);
  return filtres;
}

function graphe(sources: Source[], duree: number): { entrees: string[]; filtre: string } {
  const s = (v: number) => v.toFixed(4);
  const entrees: string[] = [];
  const chaines = sources.map((x, i) => {
    // Aller droit au passage : un rush coupé cent fois ne doit pas être décodé cent fois en entier.
    const avance = x.boucle ? 0 : Math.max(0, x.depart - MARGE);
    if (avance) entrees.push('-ss', s(avance));
    if (!x.boucle) entrees.push('-t', s(x.depart - avance + x.duree * x.vitesse + MARGE));
    entrees.push('-i', x.fichier);
    const f = [`aresample=${HZ}`, 'aformat=sample_fmts=fltp:channel_layouts=stereo', `atrim=start=${s(x.depart - avance)}`, 'asetpts=PTS-STARTPTS'];
    if (x.boucle) f.push(`aloop=loop=-1:size=${Math.max(1, Math.min(2147483647, Math.round((x.dureeSource - x.depart) * HZ)))}`, 'asetpts=N/SR/TB');
    f.push(...tempo(x.vitesse), `atrim=duration=${s(x.duree)}`);
    if (x.fonduEntree) f.push(`afade=t=in:d=${s(Math.min(x.fonduEntree, x.duree))}`);
    if (x.fonduSortie) f.push(`afade=t=out:st=${s(Math.max(0, x.duree - x.fonduSortie))}:d=${s(Math.min(x.fonduSortie, x.duree))}`);
    f.push(`volume=${x.gain}dB`, `adelay=${Math.round(x.debut * HZ)}S:all=1`);
    return `[${i}:a:0]${f.join(',')}[s${i}]`;
  });
  // Chaque bus couvre tout le montage ; les pistes, elles, s'arrêtent à leur fin.
  const fin = Math.round(duree * HZ);
  const reunir = (etiquettes: string[], sortie: string) =>
    `${etiquettes.join('')}${etiquettes.length > 1 ? `amix=inputs=${etiquettes.length}:normalize=0,` : ''}apad=whole_len=${fin},atrim=end_sample=${fin}[${sortie}]`;
  const bus = (['voix', 'fond', 'effets'] as const).filter((b) => sources.some((x) => x.bus === b));
  for (const b of bus) chaines.push(reunir(sources.flatMap((x, i) => (x.bus === b ? [`[s${i}]`] : [])), b));
  let finales: string[] = bus.map((b) => `[${b}]`);
  if (bus.includes('voix') && bus.includes('fond')) {
    // La voix sert de commande : la musique et l'ambiance s'effacent dessous et reviennent ensuite.
    chaines.push('[voix]asplit[voix1][cle]', '[fond][cle]sidechaincompress=threshold=0.015:ratio=10:attack=15:release=450:knee=4[baisse]');
    finales = ['[voix1]', '[baisse]', ...(bus.includes('effets') ? ['[effets]'] : [])];
  }
  chaines.push(reunir(finales, 'mix'));
  return { entrees, filtre: chaines.join(';') };
}

const flottant = ['-c:a', 'pcm_f32le', '-ar', String(HZ), '-ac', '2'];

/** Écrit la bande son (WAV) de l'extrait [de, de + dureeExtrait], mixée comme dans le montage entier. */
export async function mixer(m: Montage, sortie: string, de: number, dureeExtrait: number): Promise<void> {
  const duree = m.images / m.ips;
  const echantillons = Math.round(dureeExtrait * HZ);
  const sources = sourcesDe(m, duree);
  if (!sources.length) {
    await ffmpeg(['-f', 'lavfi', '-i', `anullsrc=r=${HZ}:cl=stereo`, '-af', `atrim=end_sample=${echantillons}`, ...flottant, sortie]);
    return;
  }
  const brut = `${sortie}.brut.wav`;
  try {
    const { entrees, filtre } = graphe(sources, duree);
    await ffmpeg([...entrees, '-filter_complex', filtre, '-map', '[mix]', ...flottant, brut]);
    const reglage = `loudnorm=I=${CIBLE.I}:TP=${CIBLE.TP}`;
    const { erreurs } = await lancer('ffmpeg', ['-hide_banner', '-nostdin', '-i', brut, '-af', `${reglage}:LRA=11:print_format=json`, '-f', 'null', '-']);
    const mesure = JSON.parse(erreurs.slice(erreurs.lastIndexOf('{'), erreurs.lastIndexOf('}') + 1)) as Record<string, string>;
    const filtres: string[] = [];
    // Un mixage muet n'a pas de niveau : rien à normaliser.
    if (Number.isFinite(Number(mesure.input_i))) {
      const plage = Math.min(50, Math.max(11, Number(mesure.input_lra) + 1));
      filtres.push(`${reglage}:LRA=${plage}:measured_I=${mesure.input_i}:measured_TP=${mesure.input_tp}:measured_LRA=${mesure.input_lra}:measured_thresh=${mesure.input_thresh}:offset=${mesure.target_offset}:linear=true`);
    }
    filtres.push(`aresample=${HZ}`, `apad=whole_len=${Math.round(duree * HZ)}`, `atrim=start_sample=${Math.round(de * HZ)}:end_sample=${Math.round(de * HZ) + echantillons}`, 'asetpts=PTS-STARTPTS');
    await ffmpeg(['-i', brut, '-af', filtres.join(','), ...flottant, sortie]);
  } finally {
    rmSync(brut, { force: true });
  }
}

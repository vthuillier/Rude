// Mixage : une seule passe ffmpeg pour les pistes, puis la normalisation en deux passes.
import { rmSync, writeFileSync } from 'node:fs';
import { ffmpeg, lancer } from '../noyau/processus.ts';
import type { Cle, FiltreSon } from '../noyau/types.ts';
import { valeurCles } from './animation.ts';
import type { Montage } from './montage.ts';

const CIBLE = { I: -14, TP: -1.5 }; // 0,5 dB de marge sous -1 dBTP pour l'encodage AAC
const HZ = 48000;
/** Secondes lues de part et d'autre d'un passage, pour que la coupe reste exacte à l'échantillon. */
const MARGE = 0.5;
/**
 * `sidechaincompress` jette ce qu'il a en tampon quand une de ses entrées finit, plus ou moins selon l'ordonnancement :
 * d'une fois sur l'autre la musique perdait une fin différente. On lui donne ce silence à perdre, recoupé derrière.
 */
const SILENCE_PERDU = 10 * HZ;

/**
 * Chaque `atempo` rend le son en avance d'à peu près autant de son entrée (15 à 20 ms, mesurés sur des clics) :
 * ce silence devant le remet à sa place.
 */
const AVANCE = 720;

const FILTRES: Record<FiltreSon, string[]> = {
  telephone: ['pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1', 'highpass=f=350', 'highpass=f=350', 'lowpass=f=3200', 'lowpass=f=3200', 'volume=4dB'],
  radio: ['highpass=f=150', 'lowpass=f=4500', 'equalizer=f=1800:t=q:w=1:g=5', 'acompressor=threshold=0.1:ratio=4:makeup=2'],
  etouffe: ['lowpass=f=500', 'lowpass=f=500'],
  grotte: ['aecho=0.8:0.7:90|170|290|430:0.45|0.35|0.25|0.18', 'lowpass=f=5000'],
  echo: ['aecho=0.8:0.85:350|700:0.4|0.18'],
};

export interface Source {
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
  cles?: Cle[] | undefined;
  hauteur?: number | undefined;
  panoramique?: number | undefined;
  filtre?: FiltreSon | undefined;
  attenuation?: number | undefined;
}

export function sourcesDe(m: Montage, duree: number): Source[] {
  const sources: Source[] = [];
  for (const s of m.projet.sons) {
    const { fichier, duree: dureeSource } = m.sons.get(s)!;
    const depart = s.depart ?? 0, vitesse = s.vitesse ?? 1;
    sources.push({
      bus: s.role === 'voix' ? 'voix' : s.role === 'effet' ? 'effets' : 'fond',
      fichier, dureeSource, depart, debut: s.debut,
      duree: s.duree ?? (s.boucle ? duree - s.debut : (dureeSource - depart) / vitesse),
      boucle: !!s.boucle, vitesse, gain: s.gain ?? 0, fonduEntree: s.fonduEntree ?? 0, fonduSortie: s.fonduSortie ?? 0,
      cles: s.cles, hauteur: s.hauteur, panoramique: s.panoramique, filtre: s.filtre, attenuation: s.attenuation,
    });
  }
  for (const [c, v] of m.videos) {
    if (c.gain === undefined || !v.audio) continue;
    const depart = c.depart ?? 0, vitesse = c.vitesse ?? 1, boucle = c.fin === 'boucler';
    sources.push({
      bus: c.parle ? 'voix' : 'effets', fichier: v.fichier, dureeSource: v.duree, depart, debut: c.debut,
      duree: boucle ? c.duree : Math.min(c.duree, (v.duree - depart) / vitesse),
      // 10 ms de fondu évitent les claquements aux coupes.
      boucle, vitesse, gain: c.gain, fonduEntree: 0.01, fonduSortie: 0.01, cles: c.sonCles, filtre: c.sonFiltre,
    });
  }
  // Une source qui commence après la fin, ou après sa propre fin, ne s'entend pas.
  return sources
    .map((s) => ({ ...s, duree: Math.min(s.duree, duree - s.debut) }))
    .filter((s) => s.duree > 0.001 && s.depart < s.dureeSource);
}

/** Le montage fait-il entendre quelque chose (piste de `sons` ou son d'un calque vidéo) ? La règle du mixage, pour le contrôle. */
export const sonAttendu = (m: Montage) => sourcesDe(m, m.images / m.ips).length > 0;

/** atempo refuse moins de 0,5, et au-delà de 2 il saute des échantillons (un son bref disparaît) : on enchaîne. */
function tempo(vitesse: number): string[] {
  const filtres: string[] = [];
  for (; vitesse < 0.5; vitesse /= 0.5) filtres.push('atempo=0.5');
  for (; vitesse > 2; vitesse /= 2) filtres.push('atempo=2');
  if (vitesse !== 1) filtres.push(`atempo=${vitesse}`);
  return filtres.flatMap((f) => [`adelay=${AVANCE}S:all=1`, f]);
}

/**
 * Gain en dB qui suit les clés, en expression `aeval` évaluée à chaque échantillon : des segments droits en dB
 * (les courbes sont découpées en 32), rangés en arbre pour que des centaines de clés ne coûtent rien.
 */
function automation(cles: Cle[]): string {
  const triees = [...cles].sort((a, b) => a.t - b.t);
  const instants = [0];
  triees.forEach((c, i) => {
    const avant = triees[i - 1];
    if (avant && c.courbe && c.courbe !== 'lineaire') for (let k = 1; k < 32; k++) instants.push(avant.t + ((c.t - avant.t) * k) / 32);
    instants.push(c.t);
  });
  const bornes = [...new Set(instants)].sort((a, b) => a - b);
  const n = (v: number) => (Math.abs(v) < 5e-7 ? '0' : v.toFixed(6));
  const segments = bornes.map((a, i) => {
    const b = bornes[i + 1], v = valeurCles(triees, a, 0);
    const pente = b === undefined ? 0 : (valeurCles(triees, b - 1e-9, 0) - v) / (b - a);
    return { a, expression: Math.abs(pente) < 1e-6 ? n(v) : `${n(v)}+(t-${n(a)})*(${n(pente)})` };
  });
  const arbre = (de: number, a: number): string => {
    if (a - de === 1) return segments[de]!.expression;
    const m = (de + a) >> 1;
    return `if(lt(t,${n(segments[m]!.a)}),${arbre(de, m)},${arbre(m, a)})`;
  };
  return `aeval=exprs='val(ch)*pow(10,(${arbre(0, segments.length)})/20)':c=same`;
}

export function graphe(sources: Source[], duree: number): { entrees: string[]; filtre: string } {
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
    // La hauteur se change en relisant plus vite ou plus lentement ; `atempo` rend ensuite la durée voulue.
    const cadence = Math.round(HZ * 2 ** ((x.hauteur ?? 0) / 12));
    if (cadence !== HZ) f.push(`asetrate=${cadence}`, `aresample=${HZ}`, 'asetpts=N/SR/TB');
    f.push(...tempo(x.vitesse / (cadence / HZ)), `atrim=duration=${s(x.duree)}`);
    if (x.fonduEntree) f.push(`afade=t=in:d=${s(Math.min(x.fonduEntree, x.duree))}`);
    if (x.fonduSortie) f.push(`afade=t=out:st=${s(Math.max(0, x.duree - x.fonduSortie))}:d=${s(Math.min(x.fonduSortie, x.duree))}`);
    // Après les fondus : la queue d'un écho dépasse la fin de la piste au lieu d'être coupée.
    if (x.filtre) f.push(...FILTRES[x.filtre]);
    f.push(`volume=${x.gain}dB`);
    if (x.panoramique) {
      // Balance : le centre ne change rien, l'autre côté s'efface.
      const autre = Math.cos((Math.abs(x.panoramique) * Math.PI) / 2).toFixed(4);
      f.push(`pan=stereo|c0=${x.panoramique > 0 ? autre : 1}*c0|c1=${x.panoramique > 0 ? 1 : autre}*c1`);
    }
    if (x.cles?.length) f.push(automation(x.cles));
    f.push(`adelay=${Math.round(x.debut * HZ)}S:all=1`);
    return `[${i}:a:0]${f.join(',')}[s${i}]`;
  });
  // Chaque bus couvre tout le montage ; les pistes, elles, s'arrêtent à leur fin.
  const fin = Math.round(duree * HZ);
  const reunir = (etiquettes: string[], sortie: string) =>
    `${etiquettes.join('')}${etiquettes.length > 1 ? `amix=inputs=${etiquettes.length}:normalize=0,` : ''}apad=whole_len=${fin},atrim=end_sample=${fin}[${sortie}]`;
  const de = (b: Source['bus']) => sources.flatMap((x, i) => (x.bus === b ? [{ x, etiquette: `[s${i}]` }] : []));
  const voix = de('voix'), fond = de('fond'), effets = de('effets');
  if (voix.length) chaines.push(reunir(voix.map((v) => v.etiquette), 'voix'));
  // Sous une voix, un bus de fond par réglage d'atténuation ; sans voix, un seul.
  const doses = [...new Set(fond.map((v) => (voix.length ? (v.x.attenuation ?? 1) : 1)))];
  const fonds = doses.map((dose, k) => ({ dose, nom: dose === 1 ? 'fond' : `fond${k}` }));
  for (const b of fonds) chaines.push(reunir(fond.filter((v) => !voix.length || (v.x.attenuation ?? 1) === b.dose).map((v) => v.etiquette), b.nom));
  if (effets.length) chaines.push(reunir(effets.map((v) => v.etiquette), 'effets'));
  const baisses = voix.length ? fonds.filter((b) => b.dose > 0) : [];
  let voixFinale = 'voix';
  if (baisses.length) {
    // La voix sert de commande : la musique et l'ambiance s'effacent dessous et reviennent ensuite.
    voixFinale = 'voix1';
    chaines.push(`[voix]asplit${baisses.length > 1 ? `=${baisses.length + 1}` : ''}[voix1]${baisses.map((b) => `[cle_${b.nom}]`).join('')}`);
    for (const b of baisses) {
      // Le taux donne la profondeur de la baisse en dB : 10 à la dose 1, proportionnelle en dessous.
      const taux = b.dose === 1 ? 10 : Number((1 / (1 - 0.9 * b.dose)).toFixed(3));
      chaines.push(
        `[cle_${b.nom}]apad=pad_len=${SILENCE_PERDU}[c_${b.nom}]`,
        `[${b.nom}]apad=pad_len=${SILENCE_PERDU}[f_${b.nom}]`,
        `[f_${b.nom}][c_${b.nom}]sidechaincompress=threshold=0.015:ratio=${taux}:attack=15:release=450:knee=4,atrim=end_sample=${fin}[baisse_${b.nom}]`,
      );
    }
  }
  const finales = [
    ...(voix.length ? [`[${voixFinale}]`] : []),
    ...fonds.map((b) => (baisses.includes(b) ? `[baisse_${b.nom}]` : `[${b.nom}]`)),
    ...(effets.length ? ['[effets]'] : []),
  ];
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
  // Le graphe passe par un fichier : des centaines de clés de volume dépassent la longueur d'une ligne de commande.
  const brut = `${sortie}.brut.wav`, ecrit = `${sortie}.graphe`;
  try {
    const { entrees, filtre } = graphe(sources, duree);
    writeFileSync(ecrit, filtre);
    await ffmpeg([...entrees, '-/filter_complex', ecrit, '-map', '[mix]', ...flottant, brut]);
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
    rmSync(ecrit, { force: true });
  }
}

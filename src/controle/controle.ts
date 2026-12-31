// Contrôle d'un MP4 rendu : ce qu'un spectateur verrait ou entendrait de travers.
import { closeSync, existsSync, fstatSync, mkdtempSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErreurRude } from '../noyau/erreurs.ts';
import { lancer } from '../noyau/processus.ts';

export interface Attendu { duree?: number; largeur?: number; hauteur?: number; ips?: number; sonAttendu?: boolean; /** Extrait (--de, --a) : le son s’arrête forcément en plein élan. */ extrait?: boolean }
export interface Passage { debut: number; fin: number }
export interface Mesures {
  duree: number;
  largeur?: number;
  hauteur?: number;
  ips?: number;
  codecVideo?: string;
  codecAudio?: string;
  formatPixels?: string;
  /** Index en tête de fichier : la lecture en ligne démarre sans tout télécharger. */
  faststart: boolean | null;
  /** LUFS intégrés et crête réelle en dBTP ; null si muet ou sans son. */
  volume: number | null;
  crete: number | null;
  noirs: Passage[];
  figes: Passage[];
  silences: Passage[];
  dureeImage?: number;
  dureeSon?: number;
  /** Clarté moyenne de l'image, de 0 à 255. */
  clarte?: number;
  /** Passages à plus de trois éclairs par seconde. */
  clignotements: Passage[];
  /** Passages d'échantillons collés au maximum. */
  ecretages: number;
  /** Niveau moyen de chaque canal, en dBFS. */
  canaux?: number[];
}

// Cible usuelle des plateformes : -14 LUFS, crêtes sous -1 dBTP.
const VOLUME = { min: -19, max: -11 };
const CRETE_MAX = -0.5;
const DUREE = { noir: 0.5, fige: 5, silence: 2, ecartSon: 0.25 };

const s = (t: number) => `${t.toFixed(2)} s`;
const de = (p: Passage) => `de ${s(p.debut)} à ${s(p.fin)}`;

/** Grille de clarté relevée à chaque image : assez fine pour voir un éclair sur un quart de l'écran. */
const GRILLE = { l: 16, h: 9 };
const CASES = GRILLE.l * GRILLE.h;

/**
 * Éclairs dangereux (règle des trois éclairs, WCAG 2.3.1) : un quart de l'image au moins change de 10 % de luminance,
 * dans un sens puis dans l'autre, plus de trois fois en une seconde.
 */
function eclairs(gris: Buffer, ips: number): Passage[] {
  const lumiere = Float32Array.from({ length: 256 }, (_, v) => (v / 255) ** 2.2);
  const repere = new Float32Array(CASES), sens = new Int8Array(CASES);
  const bascules: { n: number; sens: number }[] = [];
  let avant = [0, 0];
  for (let n = 0; n * CASES < gris.length; n++) {
    const ici = [0, 0];
    for (let i = 0; i < CASES; i++) {
      const v = lumiere[gris[n * CASES + i]!]!;
      if (!n) { repere[i] = v; continue; }
      const ecart = v - repere[i]!;
      if (ecart >= 0.1 && sens[i] !== 1 && repere[i]! < 0.8) { sens[i] = 1; repere[i] = v; ici[0]!++; }
      else if (ecart <= -0.1 && sens[i] !== -1 && v < 0.8) { sens[i] = -1; repere[i] = v; ici[1]!++; }
      // Le repère suit l'extrême atteint dans le sens en cours.
      else if ((sens[i] === 1 && ecart > 0) || (sens[i] === -1 && ecart < 0)) repere[i] = v;
    }
    // Deux images réunies : un changement peut être à cheval.
    // Seul le solde compte : un mouvement éclaircit des cases autant qu'il en assombrit, un éclair va dans un seul sens.
    const solde = ici[0]! + avant[0]! - ici[1]! - avant[1]!;
    if (Math.abs(solde) >= CASES / 4 && bascules.at(-1)?.sens !== Math.sign(solde)) bascules.push({ n, sens: Math.sign(solde) });
    avant = ici;
  }
  const passages: Passage[] = [];
  for (let i = 0; i + 6 < bascules.length; i++) {
    const a = bascules[i]!.n / ips, z = bascules[i + 6]!.n / ips;
    if (z - a > 1) continue;
    const dernier = passages.at(-1);
    if (dernier && a <= dernier.fin + 0.5) dernier.fin = z;
    else passages.push({ debut: a, fin: z });
  }
  return passages;
}

/** Écrêtage, niveau par canal et coupe à la dernière image, sur le PCM 16 bits entrelacé. */
function echantillons(pcm: Buffer, canaux: number, frequence: number, duree: number | undefined) {
  const x = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
  const total = Math.floor(x.length / canaux);
  // Le remplissage de fin de l'AAC ne compte pas.
  const n = Math.min(total, duree ? Math.round(duree * frequence) : total);
  const carres = new Array<number>(canaux).fill(0), suite = new Array<number>(canaux).fill(0);
  let ecretages = 0, premier: number | undefined;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < canaux; c++) {
      const v = x[i * canaux + c]!;
      carres[c]! += v * v;
      if (v >= 32700 || v <= -32700) { if (++suite[c]! === 3) { ecretages++; premier ??= i / frequence; } }
      else suite[c] = 0;
    }
  }
  const db = (moyenne: number) => Math.max(-100, Math.round(100 * Math.log10(moyenne / 32768 ** 2 + 1e-10)) / 10);
  const niveau = (a: number, z: number) => {
    let t = 0;
    for (let i = a * canaux; i < z * canaux; i++) t += x[i]! * x[i]!;
    return db(t / Math.max(1, (z - a) * canaux));
  };
  const queue = Math.round(0.03 * frequence), avant = Math.round(0.3 * frequence);
  const fin = niveau(Math.max(0, n - queue), n), precedent = niveau(Math.max(0, n - queue - avant), Math.max(0, n - queue));
  return { ecretages, premier, canaux: carres.map((c) => db(c / Math.max(1, n))), coupe: fin > -32 && fin > precedent - 6 ? fin : null };
}

/** `moov` avant `mdat` ? null si ce n'est pas un MP4. */
export function estFaststart(fichier: string): boolean | null {
  const f = openSync(fichier, 'r');
  try {
    const fin = fstatSync(f).size;
    const tete = Buffer.alloc(16);
    for (let p = 0; p + 8 <= fin; ) {
      readSync(f, tete, 0, 16, p);
      const type = tete.toString('latin1', 4, 8);
      if (p === 0 && type !== 'ftyp') return null;
      if (type === 'moov') return true;
      if (type === 'mdat') return false;
      let taille = tete.readUInt32BE(0);
      if (taille === 1) taille = Number(tete.readBigUInt64BE(8));
      if (taille < 8) return null;
      p += taille;
    }
    return null;
  } finally {
    closeSync(f);
  }
}

interface Flux {
  codec_type: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string;
  avg_frame_rate?: string; duration?: string; channels?: number; sample_rate?: string; disposition?: { attached_pic?: number };
}

/** Une seule passe de décodage pour tous les détecteurs. */
async function analyser(fichier: string, video: boolean, audio: boolean, duree: number, pcm: string) {
  const noirs: Passage[] = [];
  const figes: Passage[] = [];
  const silences: Passage[] = [];
  let figeDepuis: number | undefined;
  let silenceDepuis: number | undefined;
  let resume = false;
  let volume: number | null = null;
  let crete: number | null = null;
  const nombre = (t: string) => (Number.isFinite(Number(t)) ? Number(t) : null);

  const lire = (ligne: string) => {
    let m: RegExpMatchArray | null;
    if ((m = ligne.match(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/))) noirs.push({ debut: Number(m[1]), fin: Number(m[2]) });
    else if ((m = ligne.match(/freeze_start:\s*([\d.]+)/))) figeDepuis = Number(m[1]);
    else if ((m = ligne.match(/freeze_end:\s*([\d.]+)/))) { figes.push({ debut: figeDepuis ?? 0, fin: Number(m[1]) }); figeDepuis = undefined; }
    else if ((m = ligne.match(/silence_start:\s*(-?[\d.]+)/))) silenceDepuis = Math.max(0, Number(m[1]));
    else if ((m = ligne.match(/silence_end:\s*([\d.]+)/))) { silences.push({ debut: silenceDepuis ?? 0, fin: Number(m[1]) }); silenceDepuis = undefined; }
    else if (/Parsed_ebur128.*Summary:/.test(ligne)) resume = true;
    else if (resume && (m = ligne.match(/^\s*I:\s+(\S+) LUFS/))) volume = nombre(m[1]!);
    else if (resume && (m = ligne.match(/^\s*Peak:\s+(\S+) dBFS/))) crete = nombre(m[1]!);
  };

  const filtres: string[] = [];
  const sorties: string[] = [];
  if (video) {
    // L'image est réduite avant détection : même verdict, bien plus vite.
    filtres.push(`[0:V:0]scale=480:-2:flags=area,split[x][y]`, `[x]blackdetect=d=${DUREE.noir}:pix_th=0.10,freezedetect=n=-70dB:d=${DUREE.fige}[v]`,
      `[y]scale=${GRILLE.l}:${GRILLE.h}:flags=area,format=gray[g]`);
    sorties.push('-map', '[v]', '-f', 'null', '-', '-map', '[g]', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1');
  }
  if (audio) {
    filtres.push(`[0:a:0]asplit[s][p]`, `[s]silencedetect=n=-50dB:d=${DUREE.silence},ebur128=peak=true:framelog=verbose[a]`);
    sorties.push('-map', '[a]', '-f', 'null', '-', '-map', '[p]', '-c:a', 'pcm_s16le', '-f', 's16le', pcm);
  }
  let gris: Buffer = Buffer.alloc(0);
  if (filtres.length) {
    gris = (await lancer('ffmpeg', ['-hide_banner', '-nostdin', '-nostats', '-y', '-loglevel', 'info', '-i', fichier,
      '-filter_complex', filtres.join(';'), ...sorties], { surLigne: lire })).sortie;
  }
  // Un passage encore ouvert à la fin du fichier n'a pas de ligne de fin.
  if (figeDepuis !== undefined) figes.push({ debut: figeDepuis, fin: duree });
  if (silenceDepuis !== undefined) silences.push({ debut: silenceDepuis, fin: duree });
  // ebur128 annonce -70 LUFS quand rien ne dépasse sa porte : le son est muet.
  const integre = volume as number | null;
  return { gris, noirs, figes, silences, volume: integre !== null && integre <= -69.9 ? null : integre, crete: crete as number | null };
}

/** `avertissements` : à signaler à la livraison, sans refuser la vidéo (des images filmées peuvent l’expliquer). */
export async function controler(fichier: string, attendu: Attendu = {}): Promise<{ ok: boolean; mesures: Mesures; problemes: string[]; avertissements: string[] }> {
  if (!existsSync(fichier)) throw new ErreurRude(`Fichier introuvable : ${fichier}`, 'Lancez d’abord le rendu.');
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', fichier]);
  const d = JSON.parse(sortie.toString()) as { format?: { duration?: string }; streams?: Flux[] };
  const v = d.streams?.find((f) => f.codec_type === 'video' && !f.disposition?.attached_pic);
  const a = d.streams?.find((f) => f.codec_type === 'audio');
  const duree = Number(d.format?.duration) || 0;
  const [n, m] = (v?.avg_frame_rate ?? '0/0').split('/').map(Number);
  const dureeImage = Number(v?.duration) || undefined;
  const dureeSon = Number(a?.duration) || undefined;
  const faststart = estFaststart(fichier);
  const travail = mkdtempSync(join(tmpdir(), 'rude-controle-son-'));
  let gris: Buffer, mesureSon: Omit<Awaited<ReturnType<typeof analyser>>, 'gris'>, pcm: ReturnType<typeof echantillons> | undefined;
  try {
    const brut = join(travail, 'son.pcm');
    ({ gris, ...mesureSon } = await analyser(fichier, !!v, !!a, duree, brut));
    if (a?.channels && existsSync(brut)) pcm = echantillons(readFileSync(brut), a.channels, Number(a.sample_rate) || 48000, dureeSon);
  } finally {
    rmSync(travail, { recursive: true, force: true });
  }
  const ips = m ? n! / m : 30;
  let clarte: number | undefined, vives = 0;
  if (gris.length) {
    let somme = 0;
    for (const g of gris) { somme += g; if (g > 80) vives++; }
    clarte = Math.round(somme / gris.length);
  }

  const mesures: Mesures = {
    duree,
    ...(v ? { largeur: v.width!, hauteur: v.height!, ips: m ? Math.round((n! / m) * 1000) / 1000 : 0, codecVideo: v.codec_name!, formatPixels: v.pix_fmt! } : {}),
    ...(a ? { codecAudio: a.codec_name! } : {}),
    ...(dureeImage ? { dureeImage } : {}),
    ...(dureeSon ? { dureeSon } : {}),
    faststart,
    ...mesureSon,
    ...(clarte === undefined ? {} : { clarte }),
    clignotements: eclairs(gris, ips || 30),
    ecretages: pcm?.ecretages ?? 0,
    ...(pcm ? { canaux: pcm.canaux } : {}),
  };

  const p: string[] = [];
  const tout = `de ${s(0)} à ${s(duree)}`;
  if (!v) p.push(`Aucune image (${tout}) : vérifiez que le rendu a produit une piste vidéo.`);
  else {
    if ((attendu.largeur && v.width !== attendu.largeur) || (attendu.hauteur && v.height !== attendu.hauteur))
      p.push(`Taille ${v.width}x${v.height} au lieu de ${attendu.largeur ?? v.width}x${attendu.hauteur ?? v.height} (${tout}) : corrigez « format » dans projet.json ou rendez avec le bon --format.`);
    if (attendu.ips && Math.abs(mesures.ips! - attendu.ips) > 0.05)
      p.push(`${mesures.ips} images par seconde au lieu de ${attendu.ips} (${tout}) : corrigez « format.ips » et relancez le rendu.`);
    if (v.codec_name !== 'h264' && v.codec_name !== 'hevc') p.push(`Codec vidéo ${v.codec_name} (${tout}) : encodez en H.264 pour les plateformes.`);
    if (v.pix_fmt !== 'yuv420p') p.push(`Format de pixels ${v.pix_fmt} (${tout}) : encodez avec -pix_fmt yuv420p, seul lu partout.`);
  }
  if (a && a.codec_name !== 'aac') p.push(`Codec audio ${a.codec_name} (${tout}) : encodez le son en AAC.`);
  if (faststart === false) p.push(`Index en fin de fichier (lecture à ${s(0)} retardée) : réencodez avec -movflags +faststart.`);
  if (faststart === null) p.push(`Le fichier n’est pas un MP4 (${tout}) : rendez en .mp4.`);
  if (attendu.duree && Math.abs(duree - attendu.duree) > Math.max(0.1, 2 / (mesures.ips || 30)))
    p.push(`Durée ${s(duree)} au lieu de ${s(attendu.duree)} (écart à partir de ${s(Math.min(duree, attendu.duree))}) : ajustez « duree » ou le dernier calque.`);

  for (const x of mesures.noirs) p.push(`Image noire ${de(x)} : couvrez ce moment par un calque, ou raccourcissez la transition.`);
  for (const x of mesures.figes) {
    if (mesures.noirs.some((y) => y.debut < x.fin - 0.5 && y.fin > x.debut + 0.5)) continue; // déjà signalé comme noir
    p.push(`Image figée ${de(x)} : ajoutez un mouvement de caméra ou une animation, ou raccourcissez le plan.`);
  }

  const avis: string[] = [];
  for (const x of mesures.clignotements) avis.push(`Clignotements dangereux (plus de 3 éclairs par seconde) ${de(x)} : ralentissez ou adoucissez les changements de luminosité.`);
  // Très exigeant : un fond noir avec quelques éléments clairs reste un choix.
  if (clarte !== undefined && clarte < 22 && vives < gris.length * 0.01)
    avis.push(`Vidéo très sombre (clarté moyenne ${clarte}/255, ${tout}) : illisible en plein jour, éclaircissez (« etalonnage.exposition », fond, lumières).`);
  if (clarte !== undefined && clarte > 232) avis.push(`Vidéo très claire (clarté moyenne ${clarte}/255, ${tout}) : image délavée, baissez « etalonnage.exposition » ou assombrissez le fond.`);

  if (!a) {
    if (attendu.sonAttendu) p.push(`Aucune piste son (${tout}) : ajoutez la voix ou la musique dans « sons » et relancez le rendu.`);
  } else if (attendu.sonAttendu !== false) {
    if (mesures.volume === null) p.push(`Son entièrement muet (${tout}) : vérifiez les sources et les gains de « sons ».`);
    else {
      for (const x of mesures.silences) p.push(`Silence ${de(x)} : prolongez la musique ou l’ambiance, ou rapprochez les voix.`);
      if (mesures.volume > VOLUME.max) p.push(`Son trop fort : ${mesures.volume} LUFS (${tout}), viser -14 LUFS : baissez les gains ou normalisez le mixage.`);
      if (mesures.volume < VOLUME.min) p.push(`Son trop faible : ${mesures.volume} LUFS (${tout}), viser -14 LUFS : montez les gains ou normalisez le mixage.`);
      if (mesures.crete !== null && mesures.crete > CRETE_MAX)
        p.push(`Crête réelle à ${mesures.crete} dBTP, risque de saturation (${tout}) : limitez à -1 dBTP.`);
      if (pcm && pcm.ecretages >= 10)
        p.push(`Son écrêté (${pcm.ecretages} passages au maximum, le premier vers ${s(pcm.premier!)}) : baissez le gain de la source ou reprenez une prise moins forte.`);
      const [g, d] = pcm?.canaux.length === 2 ? pcm.canaux : [];
      if (g !== undefined && d !== undefined && Math.min(g, d) < -60 && Math.max(g, d) > -40)
        p.push(`Canal ${g < d ? 'gauche' : 'droit'} muet (${tout}) : le son ne sort que d’un côté ; vérifiez la source (panoramique, micro mono sur une piste).`);
      if (pcm?.coupe != null && !attendu.extrait)
        p.push(`Son coupé net à la dernière image (${s(duree)}, encore à ${pcm.coupe} dBFS) : ajoutez « fonduSortie » ou allongez la vidéo.`);
    }
  }
  if (dureeImage && dureeSon && Math.abs(dureeImage - dureeSon) > DUREE.ecartSon && attendu.sonAttendu !== false) {
    const court = dureeSon < dureeImage;
    p.push(`${court ? 'Le son' : 'L’image'} s’arrête à ${s(Math.min(dureeImage, dureeSon))}, ${court ? 'l’image' : 'le son'} à ${s(Math.max(dureeImage, dureeSon))} : alignez « duree » des sons et des calques.`);
  }
  return { ok: p.length === 0, mesures, problemes: p, avertissements: avis };
}

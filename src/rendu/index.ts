// Le moteur de rendu : projet.json → MP4, et images d'aperçu passant exactement par le même dessin.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, ffmpeg } from '../noyau/processus.ts';
import { cheminMedia, dossierDe, dureeProjet } from '../noyau/projet.ts';
import type { Projet } from '../noyau/types.ts';
import { mixer, sonAttendu } from './audio.ts';
import { decouper, lancerTroncons, nombreDeFils, type Troncon } from './fils.ts';
import { charger, type Montage } from './montage.ts';
import { fonte } from './polices.ts';
import { Scene } from './scene.ts';

export const QUALITES = ['brouillon', 'standard', 'haute', 'archive'] as const;
export const CODECS = ['h264', 'hevc', 'prores'] as const;
export type Qualite = (typeof QUALITES)[number];
export type Codec = (typeof CODECS)[number];

export interface OptionsRendu {
  sortie?: string; brouillon?: boolean; format?: string; de?: number; a?: number; /** Autre fichier de sous-titres : une version traduite, par exemple. */ sousTitres?: string;
  qualite?: Qualite; codec?: Codec; /** ProRes 4444 avec alpha, fond du montage non peint. */ transparent?: boolean;
  /** Fils de rendu ; choisi selon la durée et la machine. */
  fils?: number;
}

/** Réglages d'encodage. `standard` en H.264 est le réglage d'origine : ne pas le changer. */
function reglages(qualite: Qualite, codec: Codec, transparent: boolean) {
  const rang = QUALITES.indexOf(qualite);
  const pixels = transparent ? 'yuva444p10le' : codec !== 'prores' ? 'yuv420p' : qualite === 'archive' ? 'yuv444p10le' : 'yuv422p10le';
  const video = codec === 'prores' ? ['-c:v', 'prores_ks', '-profile:v', transparent ? '4444' : ['proxy', 'standard', 'hq', '4444'][rang]!, '-vendor', 'apl0', ...(transparent ? ['-alpha_bits', '16'] : [])]
    : qualite === 'brouillon' ? [...(codec === 'h264' ? ['-c:v', 'h264_videotoolbox', '-q:v', '55', '-profile:v', 'high'] : ['-c:v', 'hevc_videotoolbox', '-q:v', '55', '-tag:v', 'hvc1'])]
    : codec === 'h264' ? ['-c:v', 'libx264', '-crf', ['', '18', '16', '12'][rang]!, '-preset', qualite === 'standard' ? 'medium' : 'slow']
    : ['-c:v', 'libx265', '-crf', ['', '21', '18', '14'][rang]!, '-preset', qualite === 'archive' ? 'slow' : 'medium', '-tag:v', 'hvc1', '-x265-params', 'log-level=error'];
  const son = codec === 'prores' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', qualite === 'archive' ? '320k' : '192k'];
  return { pixels, video, son: [...son, '-ar', '48000'], extension: codec === 'prores' ? 'mov' : 'mp4' };
}

const etiquette = (m: Montage, format: string | undefined) => format ?? `${m.plein.largeur}x${m.plein.hauteur}`;

/** Un média, un original ou un projet.json existant, liens suivis et casse du disque rétablie. */
function intouchable(fichier: string): boolean {
  if (!existsSync(fichier)) return false;
  const reel = realpathSync.native(fichier);
  if (basename(reel).toLowerCase() === 'projet.json') return true;
  const morceaux = reel.split(sep);
  return morceaux.some((m, i) => i < morceaux.length - 1 && /^(medias|originaux)$/i.test(m) && existsSync(join(morceaux.slice(0, i).join(sep), 'projet.json')));
}

/**
 * Où écrire. `medias/…`, `rendus/…`, `soustitres/…` et `analyses/…` sont ceux du projet ; le reste part du dossier courant.
 * Ne remplace jamais un média, un original ni un projet.json.
 */
export function destination(nom: string | undefined, demandee: string | undefined, parDefaut: string): string {
  const duProjet = nom !== undefined && demandee !== undefined && /^(\.\/)?(medias|rendus|soustitres|analyses)\//.test(demandee);
  const fichier = !demandee ? join(dossierDe(nom!), 'rendus', parDefaut) : duProjet ? cheminMedia(nom, demandee) : resolve(demandee);
  if (intouchable(fichier)) throw new ErreurRude(`${demandee ?? fichier} existe déjà : --sortie ne remplace pas un média, un original ni projet.json`, 'Donnez un nouveau nom à --sortie');
  mkdirSync(dirname(fichier), { recursive: true });
  return fichier;
}

/** ffmpeg qui reçoit les images brutes sur son entrée et n'écrit que l'image ; le son est joint ensuite. */
function encodeur(m: Montage, r: ReturnType<typeof reglages>, transparent: boolean, sortie: string) {
  const p = spawn('ffmpeg', [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-video_size', `${m.largeur}x${m.hauteur}`, '-framerate', String(m.ips), '-i', 'pipe:0',
    // Skia livre des couleurs prémultipliées : ProRes les veut droites.
    // Conversion réellement faite en bt709, puis étiquetée comme telle.
    '-vf', `${transparent ? 'setparams=alpha_mode=premultiplied,unpremultiply=inplace=1,' : ''}scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=${r.pixels},setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv`,
    ...r.video, '-pix_fmt', r.pixels, '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    '-f', r.extension, sortie,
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

const reglagesDe = (o: { brouillon?: boolean | undefined; qualite?: string | undefined; codec?: string | undefined; transparent?: boolean | undefined }) => {
  const transparent = !!o.transparent;
  const qualite = (o.qualite ?? (o.brouillon ? 'brouillon' : 'standard')) as Qualite;
  const codec = (o.codec ?? (transparent ? 'prores' : 'h264')) as Codec;
  return { transparent, qualite, codec, ...reglages(qualite, codec, transparent) };
};

/**
 * Dessine les images `[premiere, derniere[` et les encode, sans le son. `suite` est appelée après chaque image ;
 * faux : on abandonne. `tenir` reçoit de quoi tuer l'encodeur.
 */
async function encoderImages(m: Montage, r: ReturnType<typeof reglagesDe>, premiere: number, derniere: number, fichier: string, suite: () => boolean, tenir?: (abandonner: () => void) => void): Promise<void> {
  const scene = new Scene(m, { transparent: r.transparent });
  let sortie: ReturnType<typeof encodeur> | null = null;
  try {
    sortie = encodeur(m, r, r.transparent, fichier);
    tenir?.(sortie.abandonner);
    // L'image suivante se dessine pendant que la précédente part vers ffmpeg.
    let envoi: Promise<void> = Promise.resolve();
    for (let n = premiere; n < derniere; n++) {
      const pixels = (await scene.image(n)).data();
      await envoi;
      envoi = sortie.ecrire(pixels);
      envoi.catch(() => {});
      if (!suite()) throw new ErreurRude('Rendu interrompu');
    }
    await envoi;
    await sortie.terminer();
  } catch (e) {
    sortie?.abandonner();
    throw e;
  } finally {
    scene.liberer();
  }
}

/** Le travail d'un fil de rendu. */
export const encoderTroncon = (m: Montage, t: Troncon, suite: () => boolean) => encoderImages(m, reglagesDe(t.options), t.premiere, t.derniere, t.fichier, suite);

export async function rendre(nom: string, options: OptionsRendu = {}) {
  const depart = performance.now();
  const m = await charger(nom, options);
  const total = m.images / m.ips;
  const de = options.de ?? 0, a = Math.min(options.a ?? total, total);
  const premiere = Math.round(de * m.ips), derniere = Math.round(a * m.ips);
  if (!(de >= 0 && derniere > premiere)) throw new ErreurRude(`Extrait vide : de ${de} s à ${a} s pour un montage de ${total.toFixed(2)} s`);
  const images = derniere - premiere;

  const r = reglagesDe(options);
  const { transparent, qualite, codec } = r;
  const suffixes = [
    options.de !== undefined || options.a !== undefined ? '-extrait' : '', options.sousTitres ? `-${basename(options.sousTitres, '.json')}` : '',
    qualite !== 'standard' ? `-${qualite}` : '', transparent ? '-transparent' : codec !== 'h264' ? `-${codec}` : '',
  ].join('');
  const fichier = destination(nom, options.sortie, `${nom}-${etiquette(m, options.format)}${suffixes}.${r.extension}`);
  const provisoire = join(dirname(fichier), `.${basename(fichier)}.${process.pid}.tmp.${r.extension}`);
  const muet = join(dirname(fichier), `.${basename(fichier)}.${process.pid}.muet.tmp.${r.extension}`);
  // Les tronçons restent sur le disque de destination : en ProRes ils pèsent des Go.
  const troncons = join(dirname(fichier), `.${basename(fichier)}.${process.pid}.troncons.tmp`);
  const travail = mkdtempSync(join(tmpdir(), 'rude-rendu-'));
  const nettoyer = () => { for (const f of [travail, troncons, provisoire, muet]) rmSync(f, { recursive: true, force: true }); };
  let abandonner = () => {};
  let equipe: ReturnType<typeof lancerTroncons> | null = null;
  const interrompre = () => {
    abandonner();
    equipe?.arreter();
    // Les fils ferment leurs ffmpeg avant qu'on efface et qu'on sorte.
    void Promise.resolve(equipe?.fini).catch(() => {}).then(() => { nettoyer(); process.exit(130); });
  };
  process.once('SIGINT', interrompre).once('SIGTERM', interrompre);

  let mixage: Promise<void> | null = null;
  try {
    // Le son se mixe pendant que les images se dessinent : il n'est joint qu'à la fin.
    dire('mixage du son');
    const son = join(travail, 'son.wav');
    let panne: unknown;
    mixage = mixer(m, son, premiere / m.ips, images / m.ips).catch((e: unknown) => { panne = e; });
    const parts = decouper(premiere, derniere, options.fils ?? nombreDeFils(images));
    dire(`rendu de ${images} images en ${m.largeur}x${m.hauteur}${parts.length > 1 ? ` sur ${parts.length} fils` : ''}`);
    let faites = 0;
    const annonce = setInterval(() => dire(`${Math.round((100 * (equipe?.faites() ?? faites)) / images)} %`), 5000);
    let entree = ['-i', muet];
    try {
      if (parts.length === 1) await encoderImages(m, r, premiere, derniere, muet, () => { faites++; if (panne) throw panne; return true; }, (tuer) => { abandonner = tuer; });
      else {
        mkdirSync(troncons);
        const noms = parts.map((_, i) => `${i}.${r.extension}`);
        equipe = lancerTroncons(parts.map(([de, a], i) => ({ nom, options: { ...options }, projet: JSON.stringify(m.projet), premiere: de, derniere: a, fichier: join(troncons, noms[i]!) })));
        await equipe.fini;
        const liste = join(troncons, 'liste.txt');
        // La durée exacte de chaque part, pour que la suivante commence sur la bonne image.
        writeFileSync(liste, parts.map(([de, a], i) => `file '${noms[i]}'\nduration ${((a - de) / m.ips).toFixed(6)}\n`).join(''));
        entree = ['-f', 'concat', '-i', liste];
      }
    } finally {
      clearInterval(annonce);
    }
    await mixage;
    if (panne) throw panne;
    await ffmpeg([...entree, '-i', son, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', ...r.son, '-movflags', '+faststart', '-f', r.extension, provisoire]);
    renameSync(provisoire, fichier);
  } finally {
    await mixage;
    process.off('SIGINT', interrompre).off('SIGTERM', interrompre);
    nettoyer();
  }
  return {
    fichier, duree: images / m.ips, images, largeur: m.largeur, hauteur: m.hauteur, sonAttendu: sonAttendu(m),
    secondesDeCalcul: Math.round((performance.now() - depart) / 10) / 100,
  };
}

/** `nombre` instants qui disent le montage : le milieu de chaque plan (vidéo ou image), complétés à intervalles réguliers. */
export function instantsAuto(p: Projet, nombre: number): number[] {
  const total = dureeProjet(p);
  if (!(nombre >= 1 && nombre <= 60)) throw new ErreurRude('--auto : de 1 à 60 instants');
  const visuels = p.calques.filter((c) => c.type === 'video' || c.type === 'image');
  const milieux = [...new Set((visuels.length ? visuels : p.calques).filter((c) => c.debut < total).map((c) => Math.round((c.debut + Math.min(total, c.debut + c.duree)) * 50) / 100))].sort((x, y) => x - y);
  // Trop de plans : un sur quelques-uns ; trop peu : on remplit les plus grands vides.
  const choisis = milieux.length > nombre ? Array.from({ length: nombre }, (_, i) => milieux[Math.floor(((i + 0.5) * milieux.length) / nombre)]!) : [...milieux];
  while (choisis.length < nombre) {
    const bornes = [0, ...choisis, total];
    let i = 0;
    for (let k = 1; k + 1 < bornes.length; k++) if (bornes[k + 1]! - bornes[k]! > bornes[i + 1]! - bornes[i]!) i = k;
    choisis.splice(i, 0, Math.round((bornes[i]! + bornes[i + 1]!) * 50) / 100);
  }
  return choisis;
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

// Décodage en flux : ffmpeg livre des images RGBA à la taille et à la cadence voulues, lues une à une.
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable } from 'node:stream';
import { ErreurRude } from '../noyau/erreurs.ts';

export interface SourceVideo {
  fichier: string;
  duree: number;
  /** Dimensions affichées (rotation et pixels non carrés compris). */
  largeur: number;
  hauteur: number;
  codec: string;
  matrice: string;
  audio: boolean;
}

export interface Reglage {
  depart: number; vitesse: number; ips: number; largeur: number; hauteur: number; recadrer: boolean;
  /** La source entière est mise à `entiere`, et seule la zone `largeur × hauteur` placée en x, y est livrée. */
  zone?: { x: number; y: number; entiere: { largeur: number; hauteur: number } };
  /** Table de couleurs .cube à appliquer. */
  lut?: string | undefined;
  /** Saut : les images avant celle-ci ne sont pas voulues, on ne décode pas tout depuis `depart`. */
  premiere?: number;
}

/**
 * Image numéro k = instant `depart + k × vitesse / ips` de la source.
 *
 * Un saut doit livrer exactement l'image k d'une lecture continue depuis `depart`. On cherche donc un nombre
 * entier de secondes plus loin (les horodatages retombent sur les mêmes valeurs, quelle que soit leur base),
 * on les recale sur ceux de la lecture continue, et le filtre `fps` reprend sa grille un peu avant l'image k.
 */
export class Decodeur {
  readonly depart: number;
  index = -1;
  #processus: ChildProcessByStdio<null, Readable, Readable>;
  #flux: AsyncIterator<Buffer>;
  #reste: Buffer = Buffer.alloc(0);
  #prete: Buffer;
  #travail: Buffer;
  #fini = false;
  #vide = true;
  #erreurs = '';
  #source: SourceVideo;

  constructor(source: SourceVideo, r: Reglage) {
    this.#source = source;
    this.depart = r.depart;
    // `fps` jette ce qui précède `start_time`, sans garder la dernière image : sa grille reprend donc une
    // seconde de source après le point cherché, et au moins deux secondes avant l'image voulue.
    const saut = Math.max(0, Math.floor(((r.premiere ?? 0) * r.vitesse) / r.ips) - 3);
    const reprise = saut ? Math.ceil(((saut + 1) * r.ips) / r.vitesse) : 0;
    this.index = reprise - 1;
    const taille = r.largeur * r.hauteur * 4;
    this.#prete = Buffer.alloc(taille);
    this.#travail = Buffer.alloc(taille);
    // Les décodeurs natifs VP8 et VP9 ignorent la couche de transparence.
    const decodeur = source.codec === 'vp9' ? ['-c:v', 'libvpx-vp9'] : source.codec === 'vp8' ? ['-c:v', 'libvpx'] : [];
    // Une source HD sans étiquette est presque toujours en bt709, pas en bt601.
    const matrice = source.matrice === 'unknown' && source.hauteur >= 720 ? ':in_color_matrix=bt709' : '';
    const scale = (l: number, h: number) => `scale=${l}:${h}:flags=bicubic${matrice}`;
    const echelle = scale(r.largeur, r.hauteur);
    const cadrage = r.zone ? [scale(r.zone.entiere.largeur, r.zone.entiere.hauteur), 'format=rgba', `crop=${r.largeur}:${r.hauteur}:${r.zone.x}:${r.zone.y}`]
      : r.recadrer ? [`${echelle}:force_original_aspect_ratio=increase,format=rgba,crop=${r.largeur}:${r.hauteur}`]
      : [`${echelle},format=rgba`];
    const filtres = [
      saut ? `setpts=(PTS+${saut}/TB)/${r.vitesse}` : `setpts=PTS/${r.vitesse}`,
      `fps=${r.ips}:start_time=${reprise / r.ips}`,
      ...cadrage,
      // Après la mise à taille et la découpe : moins de pixels à corriger.
      ...(r.lut ? [`lut3d=file='${r.lut}':interp=tetrahedral`] : []),
    ];
    this.#processus = spawn('ffmpeg', [
      '-hide_banner', '-nostdin', '-loglevel', 'error',
      ...decodeur, '-ss', (Number(r.depart.toFixed(4)) + saut).toFixed(4), '-i', source.fichier,
      '-map', '0:v:0', '-vf', filtres.join(','),
      // Sans quoi, sur une source qui a une piste son, ffmpeg comble avec des doublons le temps d'avant la première
      // image : après un saut, l'image k serait une image bien antérieure.
      '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    this.#processus.stderr.setEncoding('utf8').on('data', (d: string) => { this.#erreurs = (this.#erreurs + d).slice(-2000); });
    this.#processus.on('error', (e) => { this.#erreurs = e.message; });
    this.#flux = this.#processus.stdout[Symbol.asyncIterator]();
  }

  async #suivante(): Promise<boolean> {
    let rempli = 0;
    while (rempli < this.#travail.length) {
      if (!this.#reste.length) {
        const { value, done } = await this.#flux.next();
        if (done) return false;
        this.#reste = value;
      }
      const n = this.#reste.copy(this.#travail, rempli);
      rempli += n;
      this.#reste = this.#reste.subarray(n);
    }
    [this.#prete, this.#travail] = [this.#travail, this.#prete];
    return true;
  }

  /** Avance jusqu'à l'image k (ou la dernière de la source) et la rend. */
  async lire(k: number): Promise<{ pixels: Buffer; index: number }> {
    while (!this.#fini && this.index < k) {
      if (await this.#suivante()) { this.index++; this.#vide = false; }
      else this.#fini = true;
    }
    if (this.#vide) throw new ErreurRude(`Aucune image lue dans ${this.#source.fichier} : ${this.#erreurs.trim()}`);
    return { pixels: this.#prete, index: this.index };
  }

  fermer(): void {
    this.#processus.kill('SIGKILL');
    this.#processus.stdout.destroy();
  }
}

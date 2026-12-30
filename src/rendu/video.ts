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
}

/** Image numéro k = instant `depart + k × vitesse / ips` de la source. */
export class Decodeur {
  readonly depart: number;
  index = -1;
  #processus: ChildProcessByStdio<null, Readable, Readable>;
  #flux: AsyncIterator<Buffer>;
  #reste: Buffer = Buffer.alloc(0);
  #prete: Buffer;
  #travail: Buffer;
  #fini = false;
  #erreurs = '';
  #source: SourceVideo;

  constructor(source: SourceVideo, r: Reglage) {
    this.#source = source;
    this.depart = r.depart;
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
      `setpts=PTS/${r.vitesse}`,
      `fps=${r.ips}:start_time=0`,
      ...cadrage,
      // Après la mise à taille et la découpe : moins de pixels à corriger.
      ...(r.lut ? [`lut3d=file='${r.lut}':interp=tetrahedral`] : []),
    ];
    this.#processus = spawn('ffmpeg', [
      '-hide_banner', '-nostdin', '-loglevel', 'error',
      ...decodeur, '-ss', r.depart.toFixed(4), '-i', source.fichier,
      '-map', '0:v:0', '-vf', filtres.join(','), '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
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
      if (await this.#suivante()) this.index++;
      else this.#fini = true;
    }
    if (this.index < 0) throw new ErreurRude(`Aucune image lue dans ${this.#source.fichier} : ${this.#erreurs.trim()}`);
    return { pixels: this.#prete, index: this.index };
  }

  fermer(): void {
    this.#processus.kill('SIGKILL');
    this.#processus.stdout.destroy();
  }
}

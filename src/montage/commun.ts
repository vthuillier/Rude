// Ce que partagent les modules du montage : fiches des médias, sons en PCM, enveloppes.
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join, relative } from 'node:path';
import { ErreurRude } from '../noyau/erreurs.ts';
import { ffmpeg } from '../noyau/processus.ts';
import { aideMedia, cheminMedia, dossierDe, lireFiche, lireProjet } from '../noyau/projet.ts';
import type { Fiche } from '../noyau/types.ts';

export const HZ = 48000;
/** Pas de l'enveloppe, en secondes. */
export const PAS = 0.01;

export const ms = (t: number) => Math.round(t * 1000) / 1000;
export const nomSimple = (chemin: string) => basename(chemin, extname(chemin));

export async function avecDossier<T>(action: (dossier: string) => Promise<T>): Promise<T> {
  const dossier = mkdtempSync(join(tmpdir(), 'rude-montage-'));
  try { return await action(dossier); } finally { rmSync(dossier, { recursive: true, force: true }); }
}

export interface Importe { chemin: string; relatif: string; fiche: Fiche | null; /** Nom du média importé dont celui-ci descend. */ racine: string }

export function ouvrirMedia(nom: string, source: string): Importe {
  lireProjet(nom);
  const chemin = cheminMedia(nom, source);
  if (!existsSync(chemin)) throw new ErreurRude(`Média introuvable : ${source}`, aideMedia(chemin, 'Importez-le d’abord : rude importer <projet> <fichiers…>'));
  const fiche = lireFiche(chemin);
  const racine = typeof fiche?.demande?.racine === 'string' ? fiche.demande.racine : nomSimple(chemin);
  return { chemin, relatif: relative(dossierDe(nom), chemin), fiche, racine };
}

export function sousDossier(nom: string, sous: string): string {
  const d = join(dossierDe(nom), sous);
  mkdirSync(d, { recursive: true });
  return d;
}

/** Son mono d'un média, dans un WAV temporaire. Le temps 0 du WAV est le temps 0 du média. */
export async function extraireWav(source: string, sortie: string, hz: number, filtres: string[] = []): Promise<Wav> {
  await ffmpeg(['-i', source, '-map', '0:a:0', '-vn', '-af', [`aresample=${hz}:async=1:first_pts=0`, ...filtres].join(','), '-ac', '1', '-ar', String(hz), '-c:a', 'pcm_s16le', sortie]);
  return new Wav(sortie);
}

/** WAV PCM 16 bits mono lu par tranches : un rush de plusieurs heures ne passe jamais entier en mémoire. */
export class Wav {
  readonly fichier: string;
  readonly hz: number;
  readonly echantillons: number;
  #debut: number;

  constructor(fichier: string) {
    this.fichier = fichier;
    const f = openSync(fichier, 'r');
    try {
      const tete = Buffer.alloc(4096);
      const lus = readSync(f, tete, 0, tete.length, 0);
      let p = 12, hz = 0, debut = 0, taille = 0;
      while (p + 8 <= lus) {
        const bloc = tete.toString('latin1', p, p + 4), n = tete.readUInt32LE(p + 4);
        if (bloc === 'fmt ') hz = tete.readUInt32LE(p + 12);
        if (bloc === 'data') { debut = p + 8; taille = n; break; }
        p += 8 + n + (n % 2);
      }
      if (!hz || !debut) throw new ErreurRude(`WAV illisible : ${fichier}`);
      this.hz = hz;
      this.#debut = debut;
      this.echantillons = Math.floor(taille / 2);
    } finally {
      closeSync(f);
    }
  }

  get duree() { return this.echantillons / this.hz; }

  /** Échantillons [a, b[ entre -1 et 1 ; hors du fichier : silence. */
  lire(a: number, b: number): Float32Array {
    const rendu = new Float32Array(Math.max(0, b - a));
    const de = Math.max(0, a), jusque = Math.min(this.echantillons, b);
    if (jusque <= de) return rendu;
    const octets = Buffer.alloc((jusque - de) * 2);
    const f = openSync(this.fichier, 'r');
    try { readSync(f, octets, 0, octets.length, this.#debut + de * 2); } finally { closeSync(f); }
    for (let i = 0; i < jusque - de; i++) rendu[de - a + i] = octets.readInt16LE(i * 2) / 32768;
    return rendu;
  }

  secondes(de: number, a: number) { return this.lire(Math.round(de * this.hz), Math.round(a * this.hz)); }
}

/** Niveau (dBFS, plancher -100) de chaque tranche de 10 ms. */
export function enveloppe(wav: Wav): Float32Array {
  const pas = Math.round(wav.hz * PAS);
  const rendu = new Float32Array(Math.ceil(wav.echantillons / pas));
  const bloc = pas * 1000;
  for (let a = 0; a < wav.echantillons; a += bloc) {
    const x = wav.lire(a, Math.min(a + bloc, wav.echantillons));
    for (let i = 0; i * pas < x.length; i++) {
      let s = 0;
      const fin = Math.min(x.length, (i + 1) * pas);
      for (let j = i * pas; j < fin; j++) s += x[j]! * x[j]!;
      rendu[a / pas + i] = Math.max(-100, 10 * Math.log10(s / (fin - i * pas) + 1e-12));
    }
  }
  return rendu;
}

/** Image d'un média de travail : mêmes réglages qu'à l'importation, pour des coupes et des recherches rapides. */
export const encodageVideo = (ips: number) => [
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-g', String(Math.max(1, Math.round(ips / 2))), '-pix_fmt', 'yuv420p',
  '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', '-movflags', '+faststart',
];

// Transcription par whisper.cpp : des mots horodatés à partir de n'importe quel son ou vidéo.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lireConfig } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer } from '../noyau/processus.ts';
import type { Mot } from '../noyau/types.ts';
import { avecVerrou } from '../noyau/verrou.ts';

export interface Jeton { text: string; offsets: { from: number; to: number } }

/** Recolle les jetons en mots. Les textes arrivent octet par octet (latin1) : un « é » peut être coupé en deux. */
export function motsDeJetons(segments: { tokens: Jeton[] }[]): Mot[] {
  const mots: { octets: string; debut: number; fin: number }[] = [];
  let neuf = true;
  for (const { tokens } of segments) {
    neuf = true;
    for (const j of tokens) {
      if (/^\[_|^<\|/.test(j.text)) continue;
      const octets = j.text.trimStart();
      if (!octets) { neuf = true; continue; }
      const dernier = mots.at(-1);
      // La ponctuation seule n'allonge pas le mot : whisper la place souvent dans le silence.
      const ponctuation = !/[\p{L}\p{N}]/u.test(Buffer.from(octets, 'latin1').toString('utf8'));
      if (dernier && (ponctuation || (!neuf && !j.text.startsWith(' ')))) {
        dernier.octets += (j.text.startsWith(' ') ? ' ' : '') + octets;
        if (!ponctuation) dernier.fin = j.offsets.to / 1000;
      } else mots.push({ octets, debut: j.offsets.from / 1000, fin: j.offsets.to / 1000 });
      neuf = false;
    }
  }
  let precedent = 0;
  return mots.map((m) => {
    const debut = Math.max(m.debut, precedent);
    precedent = Math.max(m.fin, debut + 0.02);
    return { texte: Buffer.from(m.octets, 'latin1').toString('utf8'), debut: Math.round(debut * 1000) / 1000, fin: Math.round(precedent * 1000) / 1000 };
  });
}

/** `sansVerrou` : l'appelant le tient déjà. */
export async function ecouter(source: string, langue = 'auto', { sansVerrou = false } = {}): Promise<{ langue: string; mots: Mot[] }> {
  if (!existsSync(source)) throw new ErreurRude(`Fichier introuvable : ${source}`);
  const modele = lireConfig().modeles.whisper;
  if (!existsSync(modele)) throw new ErreurRude(`Modèle whisper absent : ${modele}`);
  const dossier = mkdtempSync(join(tmpdir(), 'rude-whisper-'));
  try {
    const wav = join(dossier, 'son.wav');
    await ffmpeg(['-i', source, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
    const transcrire = async () => {
      dire('transcription');
      const sortie = join(dossier, 'resultat');
      await lancer('whisper-cli', ['-m', modele, '-f', wav, '-l', langue, '-ojf', '-of', sortie, '-np', '-sns'], { delaiMs: 60 * 60_000 });
      const d = JSON.parse(readFileSync(`${sortie}.json`, 'latin1')) as { result: { language: string }; transcription: { tokens: Jeton[] }[] };
      return { langue: d.result.language, mots: motsDeJetons(d.transcription) };
    };
    return await (sansVerrou ? transcrire() : avecVerrou('transcription', transcrire));
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

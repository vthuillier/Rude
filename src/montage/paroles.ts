// Ce qui est dit : whisper.cpp passage par passage, puis recalage précis des mots (Qwen3-ForcedAligner).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DOSSIER_HF, lireConfig, RACINE } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, lancer } from '../noyau/processus.ts';
import type { Mot } from '../noyau/types.ts';
import { avecVerrou } from '../noyau/verrou.ts';
import { motsDeJetons, type Jeton } from '../langue/whisper.ts';
import { ms, PAS, type Wav } from './commun.ts';

export interface Intervalle { debut: number; fin: number }

/** Formules que whisper invente sur du bruit ou du silence. */
const FORMULES = [
  "(?:sous-titres?|sous-titrage)(?: (?:réalisés?|faits?))?(?: (?:par|para))? la communauté d'amara\\.org",
  "sous-titrage (?:st ?'? ?501|société radio-canada|mfp)",
  "merci d'avoir regardé(?: (?:cette|la) vidéo)?",
  "abonnez-vous(?: à (?:la|ma|notre) chaîne)?",
  "thanks?(?: you)? for watching",
  "subtitles by the amara\\.org community",
].join('|');
const INVENTION = new RegExp(`^(?:(?:${FORMULES})[\\s.!?…,]*)+$`, 'i');
// Seul un passage fait en entier de ces formules tombe : une phrase qui en contient les mots est gardée.
// « Abonnez-vous ! » isolé tombe aussi : vraiment dit, il suit d'ordinaire de près une phrase et partage son passage (voir `blocs`).
export const estInvention = (texte: string) => INVENTION.test(texte.replaceAll('’', "'").trim());
/** Une amorce hésitante encourage whisper à écrire les « euh » au lieu de les effacer. */
const AMORCE: Record<string, string> = { fr: 'Euh, alors, hum… je, je vais, euh, vous dire.', en: 'Um, so, uh… I, I will, um, tell you.' };

/** Passages à transcrire : la parole entre les longs silences, en morceaux de 28 s au plus. */
export function blocs(silences: Intervalle[], niveaux: Float32Array, duree: number): Intervalle[] {
  const parole: Intervalle[] = [];
  let t = 0;
  for (const s of [...silences, { debut: duree, fin: duree }]) {
    if (s.debut - t > 0.08) parole.push({ debut: t, fin: s.debut });
    t = s.fin;
  }
  // Coupés à 0,7 s de silence : une phrase ratée et sa reprise ne sont pas dans la même écoute (whisper en effacerait une).
  const groupes: Intervalle[] = [];
  for (const p of parole) {
    const g = groupes.at(-1);
    const ecart = g ? p.debut - g.fin : Infinity;
    if (g && p.fin - g.debut <= 26 && (ecart < 0.7 || (ecart < 1.5 && (p.fin - p.debut < 1.2 || g.fin - g.debut < 1.2)))) g.fin = p.fin;
    else groupes.push({ ...p });
  }
  const coupes: Intervalle[] = [];
  const couper = (b: Intervalle) => {
    if (b.fin - b.debut <= 28) return void coupes.push(b);
    let meilleur = Math.round((b.debut + 14) / PAS);
    for (let i = meilleur; i < Math.round((b.debut + 27) / PAS); i++) if (niveaux[i]! < niveaux[meilleur]!) meilleur = i;
    couper({ debut: b.debut, fin: meilleur * PAS });
    couper({ debut: meilleur * PAS, fin: b.fin });
  };
  groupes.forEach(couper);
  return coupes.map((b, i) => ({
    debut: ms(Math.max(b.debut - 0.2, coupes[i - 1] ? (coupes[i - 1]!.fin + b.debut) / 2 : 0)),
    fin: ms(Math.min(b.fin + 0.2, coupes[i + 1] ? (b.fin + coupes[i + 1]!.debut) / 2 : duree)),
  }));
}

/** WAV 16 kHz mono d'un passage, encadré d'un peu de silence que whisper apprécie. */
function ecrireWav(fichier: string, x: Float32Array) {
  const marge = 8000;
  const n = x.length + 2 * marge;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i]!)) * 32767), 44 + (marge + i) * 2);
  writeFileSync(fichier, b);
  return marge / 16000;
}

async function whisper(fichiers: string[], langue: string, amorce: string): Promise<{ langue: string; mots: Mot[] }[]> {
  const modele = lireConfig().modeles.whisper;
  const rendus: { langue: string; mots: Mot[] }[] = [];
  // Un seul chargement du modèle pour cinquante passages.
  for (let i = 0; i < fichiers.length; i += 50) {
    const lot = fichiers.slice(i, i + 50);
    if (i) dire(`transcription : passage ${i + 1} sur ${fichiers.length}`);
    await lancer('whisper-cli', ['-m', modele, ...lot.flatMap((f) => ['-f', f]), '-l', langue, '-ojf', '-np', '-sns', ...(amorce ? ['--prompt', amorce] : [])], { delaiMs: 60 * 60_000 });
    for (const f of lot) {
      const d = JSON.parse(readFileSync(`${f}.json`, 'latin1')) as { result: { language: string }; transcription: { tokens: Jeton[] }[] };
      rendus.push({ langue: d.result.language, mots: motsDeJetons(d.transcription) });
    }
  }
  return rendus;
}

/** Mots de tout un son 16 kHz. `wav` est lu passage par passage. */
export async function ecouterRush(wav: Wav, passages: Intervalle[], travail: string, { langue, contexte }: { langue?: string | undefined; contexte?: string | undefined }): Promise<{ langue: string; mots: Mot[] }> {
  const modele = lireConfig().modeles.whisper;
  const python = join(RACINE, 'python/audio/.venv/bin/python');
  const fichiers: string[] = [];
  const marges = passages.map((p, i) => {
    const f = join(travail, `bloc-${i}.wav`);
    fichiers.push(f);
    return ecrireWav(f, wav.secondes(p.debut, p.fin));
  });
  const amorcer = (l: string) => [AMORCE[l] ?? '', contexte ?? ''].join(' ').trim();

  const { dite, entendus } = await avecVerrou('transcription du rush', async () => {
    let dite = langue;
    if (!dite || dite === 'auto') {
      // La langue se juge sur le plus long passage, puis vaut pour tous.
      const long = passages.map((p, i) => [p.fin - p.debut, i] as const).sort((a, b) => b[0] - a[0])[0]![1];
      dite = (await whisper([fichiers[long]!], 'auto', contexte ?? ''))[0]!.langue;
    }
    dire(`transcription (${dite}, ${passages.length} passages) avec ${modele.split('/').pop()}`);
    return { dite, entendus: await whisper(fichiers, dite, amorcer(dite)) };
  });

  const textes = entendus.map((e, i) => {
    const p = passages[i]!;
    const mots = e.mots
      .map((m) => ({ texte: m.texte, debut: ms(p.debut + m.debut - marges[i]!), fin: ms(p.debut + m.fin - marges[i]!) }))
      .filter((m) => /[\p{L}\p{N}]/u.test(m.texte));
    return estInvention(mots.map((m) => m.texte).join(' ')) ? [] : mots;
  });
  const aCaler = textes.flatMap((mots, i) => (mots.length ? [{ i, debut: passages[i]!.debut, fin: passages[i]!.fin, texte: mots.map((m) => m.texte).join(' ') }] : []));
  if (aCaler.length) {
    const sortie = await avecVerrou('calage des mots', async () => {
      dire('calage des mots');
      return lancer(python, [join(RACINE, 'python/montage/caler.py')], {
        entree: JSON.stringify({ audio: wav.fichier, modeleCalage: lireConfig().modeles.calage, blocs: aCaler }),
        env: { HF_HOME: DOSSIER_HF, HF_HUB_OFFLINE: '1' }, delaiMs: 60 * 60_000,
      });
    });
    const { blocs: cales } = JSON.parse(sortie.sortie.toString()) as { blocs: Mot[][] };
    if (cales.length !== aCaler.length) throw new ErreurRude('Le calage des mots a rendu une réponse incomplète');
    cales.forEach((mots, k) => { if (mots.length) textes[aCaler[k]!.i] = mots; });
  }

  const mots: Mot[] = [];
  for (const m of textes.flat().sort((a, b) => a.debut - b.debut)) {
    const avant = mots.at(-1);
    const debut = ms(Math.max(m.debut, avant?.fin ?? 0, 0));
    mots.push({ texte: m.texte, debut, fin: ms(Math.min(wav.duree, Math.max(m.fin, debut + 0.02))) });
  }
  return { langue: dite, mots };
}

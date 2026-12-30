// Transcription, sous-titres, traduction, export.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { ErreurRude } from '../noyau/erreurs.ts';
import { cheminMedia, dossierDe, ecrireJson, ecrireProjet, lireFiche, lireProjet, lireSousTitres } from '../noyau/projet.ts';
import type { Mot, PisteSon, Segment, SousTitres } from '../noyau/types.ts';
import { versSrt, versVtt } from './formats.ts';
import { traduireParOllama } from './ollama.ts';
import { decouper, ranger, repartir } from './segments.ts';
import { ecouter } from './whisper.ts';

type Resultat = { fichier: string; segments: Segment[] };

const nomSimple = (chemin: string) => basename(chemin, extname(chemin));

/** Chemin d'un fichier de soustitres/, sans pouvoir en sortir. */
function dansSousTitres(nom: string, base: string, extension: string) {
  const propre = base.replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^[.-]+/, '') || 'sous-titres';
  const dossier = join(dossierDe(nom), 'soustitres');
  mkdirSync(dossier, { recursive: true });
  return { chemin: join(dossier, `${propre}.${extension}`), relatif: `soustitres/${propre}.${extension}` };
}

function enregistrer(nom: string, base: string, contenu: SousTitres): Resultat {
  const { chemin, relatif } = dansSousTitres(nom, base, 'json');
  ecrireJson(chemin, contenu);
  return { fichier: relatif, segments: contenu.segments };
}

/** Accepte un chemin du projet, un chemin absolu ou un simple nom comme « fr ». */
function ouvrir(nom: string, source: string): SousTitres {
  let chemin = cheminMedia(nom, source);
  if (!existsSync(chemin)) chemin = cheminMedia(nom, `soustitres/${source}.json`);
  if (!existsSync(chemin)) throw new ErreurRude(`Sous-titres introuvables : ${source}`, 'Créez-les avec la transcription ou le sous-titrage du projet.');
  const lu = lireSousTitres(chemin);
  if (!Array.isArray(lu.segments)) throw new ErreurRude(`Ce fichier n'est pas un fichier de sous-titres : ${source}`);
  return lu;
}

export async function transcrire(nom: string, { source, langue, fichier }: { source: string; langue?: string; fichier?: string }): Promise<Resultat> {
  lireProjet(nom);
  const entendu = await ecouter(cheminMedia(nom, source), langue ?? 'auto');
  return enregistrer(nom, nomSimple(fichier ?? source), { langue: entendu.langue, segments: ranger(decouper(entendu.mots)) });
}

/** Mots d'une piste voix, replacés sur la ligne de temps du projet selon `debut`, `depart` et `duree`. */
export function placer(mots: Mot[], piste: Pick<PisteSon, 'debut' | 'depart' | 'duree'>): Mot[] {
  const depart = piste.depart ?? 0;
  const fin = depart + (piste.duree ?? Infinity);
  // Un mot coupé par le montage reste si sa plus grande partie s'entend.
  return mots.filter((m) => (m.debut + m.fin) / 2 >= depart && (m.debut + m.fin) / 2 < fin).map((m) => ({
    texte: m.texte,
    debut: piste.debut + Math.max(m.debut, depart) - depart,
    fin: piste.debut + Math.min(m.fin, fin) - depart,
  }));
}

export async function sousTitrerProjet(nom: string): Promise<Resultat> {
  const projet = lireProjet(nom);
  const voix = projet.sons.filter((s) => s.role === 'voix');
  if (!voix.length) throw new ErreurRude('Aucune piste de rôle « voix » dans projet.sons', 'Ajoutez la voix au montage, ou transcrivez un fichier.');
  const segments: Segment[] = [];
  for (const piste of voix) {
    const chemin = cheminMedia(nom, piste.source);
    const mots = lireFiche(chemin)?.mots ?? (await ecouter(chemin, projet.langue)).mots;
    // Découpage piste par piste : deux voix ne partagent jamais un segment.
    segments.push(...decouper(placer(mots, piste)));
  }
  const resultat = enregistrer(nom, projet.langue, { langue: projet.langue, segments: ranger(segments) });
  // Relu après les transcriptions, qui peuvent durer : on n'écrase pas un montage modifié entre-temps.
  const actuel = lireProjet(nom);
  if (!actuel.sousTitres) ecrireProjet({ ...actuel, sousTitres: { fichier: resultat.fichier } });
  return resultat;
}

export async function traduire(nom: string, { vers, source, textes }: { vers: string; source?: string; textes?: string[] }): Promise<Resultat> {
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(vers)) throw new ErreurRude(`Code de langue invalide : ${vers}`, 'Exemples : en, es, de.');
  const projet = lireProjet(nom);
  const origine = ouvrir(nom, source ?? projet.sousTitres?.fichier ?? `soustitres/${projet.langue}.json`);
  if (origine.langue === vers) throw new ErreurRude(`Les sous-titres sont déjà en « ${vers} »`);
  const lignes = origine.segments.map((s) => s.texte);
  if (textes && (textes.length !== lignes.length || textes.some((t) => typeof t !== 'string' || !t.trim()))) {
    throw new ErreurRude(`Il faut ${lignes.length} textes non vides, un par segment (reçus : ${textes.length})`, `Segments : ${JSON.stringify(lignes)}`);
  }
  const traduits = textes ?? (await traduireParOllama(lignes, origine.langue, vers));
  return enregistrer(nom, vers, { langue: vers, segments: origine.segments.map((s, i) => repartir(traduits[i]!, s.debut, s.fin)) });
}

export async function exporter(nom: string, { source, format }: { source: string; format: 'srt' | 'vtt' }): Promise<{ fichier: string }> {
  if (format !== 'srt' && format !== 'vtt') throw new ErreurRude(`Format inconnu : ${format}`, 'Formats : srt, vtt.');
  lireProjet(nom);
  const { segments } = ouvrir(nom, source);
  const { chemin, relatif } = dansSousTitres(nom, nomSimple(source), format);
  writeFileSync(chemin, (format === 'srt' ? versSrt : versVtt)(segments));
  return { fichier: relatif };
}

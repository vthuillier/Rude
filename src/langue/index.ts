// Transcription, sous-titres, traduction, export.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { ErreurRude } from '../noyau/erreurs.ts';
import { cheminMedia, dossierDe, dureeProjet, ecrireJson, ecrireProjet, lireFiche, lireProjet, lireSousTitres } from '../noyau/projet.ts';
import type { Mot, PisteSon, Projet, Segment, SousTitres } from '../noyau/types.ts';
import { versAss } from './ass.ts';
import { texteChapitres } from './chapitres.ts';
import { corrigerSegments, lireRegle } from './corriger.ts';
import { versSrt, versTxt, versVtt } from './formats.ts';
import { lireSrtVtt } from './import.ts';
import { traduireParOllama } from './ollama.ts';
import { DUREE_MIN, relireSegments, type Probleme } from './relire.ts';
import { decouper, ranger, repartir } from './segments.ts';
import { ecouter } from './whisper.ts';

type Resultat = { fichier: string; segments: Segment[]; ancien?: string };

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
  // Un fichier corrigé à la main ou par `corriger` ne se perd pas quand on retranscrit par-dessus.
  const ancien = existsSync(chemin) && readFileSync(chemin, 'utf8') !== `${JSON.stringify(contenu, null, 2)}\n` ? garder(chemin) : undefined;
  ecrireJson(chemin, contenu);
  return { fichier: relatif, segments: contenu.segments, ...(ancien ? { ancien } : {}) };
}

/** Un mot seul reste à l'écran assez longtemps pour être lu, s'il y a la place avant la suite. */
function tenir(segments: Segment[], duree = Infinity): Segment[] {
  return segments.map((s, i) => {
    const mot = s.mots.length === 1 ? s.mots[0]! : undefined;
    const fin = Math.round(Math.min(s.debut + DUREE_MIN, segments[i + 1]?.debut ?? Infinity, duree) * 1000) / 1000;
    return mot && fin > s.fin ? { ...s, fin, mots: [{ ...mot, fin }] } : s;
  });
}

/** Accepte un chemin du projet, un chemin absolu ou un simple nom comme « fr ». */
function ouvrir(nom: string, source: string): SousTitres {
  let chemin = cheminMedia(nom, source);
  if (!existsSync(chemin)) chemin = cheminMedia(nom, `soustitres/${source}.json`);
  if (!existsSync(chemin)) throw new ErreurRude(`Sous-titres introuvables : ${source}`, 'Créez-les avec la transcription ou le sous-titrage du projet.');
  if (/\.(srt|vtt)$/i.test(chemin)) {
    throw new ErreurRude(`${source} est un fichier ${extname(chemin).slice(1).toUpperCase()}, pas des sous-titres Rude`, `rude importer-sous-titres ${nom} --fichier "${chemin}"`);
  }
  let lu: SousTitres;
  try { lu = lireSousTitres(chemin); } catch (e) {
    throw new ErreurRude(`Sous-titres illisibles : ${chemin} (${(e as Error).message})`, 'Corrigez le JSON, ou reprenez une copie « -avant » de soustitres/.');
  }
  if (!Array.isArray(lu?.segments)) throw new ErreurRude(`Ce fichier n'est pas un fichier de sous-titres : ${source}`);
  return lu;
}

export async function transcrire(nom: string, { source, langue, fichier }: { source: string; langue?: string; fichier?: string }): Promise<Resultat> {
  lireProjet(nom);
  const entendu = await ecouter(cheminMedia(nom, source), langue ?? 'auto');
  return enregistrer(nom, nomSimple(fichier ?? source), { langue: entendu.langue, segments: tenir(ranger(decouper(entendu.mots))) });
}

/** Mots d'une voix, replacés sur la ligne de temps du projet selon `debut`, `depart`, `duree` et `vitesse`. */
export function placer(mots: Mot[], piste: Pick<PisteSon, 'debut' | 'depart' | 'duree'> & { vitesse?: number }): Mot[] {
  const depart = piste.depart ?? 0, vitesse = piste.vitesse ?? 1;
  const fin = depart + (piste.duree ?? Infinity) * vitesse;
  const place = (t: number) => piste.debut + (t - depart) / vitesse;
  // Un mot coupé par le montage reste si sa plus grande partie s'entend.
  return mots.filter((m) => (m.debut + m.fin) / 2 >= depart && (m.debut + m.fin) / 2 < fin).map((m) => ({
    texte: m.texte,
    ...(m.locuteur ? { locuteur: m.locuteur } : {}),
    debut: place(Math.max(m.debut, depart)),
    fin: place(Math.min(m.fin, fin)),
  }));
}

/** Ce qui fait entendre quelqu'un : les pistes « voix » et les vidéos où l'on parle, son ouvert. */
function voixDuProjet(projet: Projet): (Pick<PisteSon, 'source' | 'debut' | 'depart' | 'duree'> & { vitesse?: number })[] {
  const videos = projet.calques.flatMap((c) => (c.type === 'video' && c.parle && c.gain !== undefined && c.gain > -60 ? [c] : []));
  return [...projet.sons.filter((s) => s.role === 'voix'), ...videos];
}

export async function sousTitrerProjet(nom: string): Promise<Resultat> {
  const projet = lireProjet(nom);
  const voix = voixDuProjet(projet);
  if (!voix.length) throw new ErreurRude('Aucune piste de rôle « voix » dans projet.sons, ni calque vidéo avec « parle » et « gain »', 'Ajoutez la voix au montage, ou transcrivez un fichier.');
  // Source par source : les coupes d'un même rush se relisent comme une seule prise.
  const parSource = new Map<string, Mot[]>();
  const connus = new Map<string, Mot[]>();
  for (const piste of voix) {
    const chemin = cheminMedia(nom, piste.source);
    let mots = connus.get(chemin);
    if (!mots) connus.set(chemin, (mots = lireFiche(chemin)?.mots ?? (await ecouter(chemin, projet.langue)).mots));
    const places = parSource.get(chemin) ?? [];
    for (const m of placer(mots, piste)) {
      // Le même son posé deux fois (image en double, son détaché) ne donne pas deux sous-titres.
      const double = [...parSource.values(), places].some((l) => l.some((x) => x.texte === m.texte && Math.abs(x.debut - m.debut) < 0.05));
      if (!double) places.push(m);
    }
    parSource.set(chemin, places);
  }
  // Découpage source par source : deux voix ne partagent jamais un segment.
  const segments: Segment[] = [...parSource.values()].flatMap((mots) => decouper(mots.sort((a, b) => a.debut - b.debut)));
  const resultat = enregistrer(nom, projet.langue, { langue: projet.langue, segments: tenir(ranger(segments), dureeProjet(projet) || Infinity) });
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

type Format = 'srt' | 'vtt' | 'ass' | 'txt';
export const FORMATS: Format[] = ['srt', 'vtt', 'ass', 'txt'];

export async function exporter(nom: string, { source, format }: { source: string; format: Format }): Promise<{ fichier: string }> {
  if (!FORMATS.includes(format)) throw new ErreurRude(`Format inconnu : ${format}`, `Formats : ${FORMATS.join(', ')}.`);
  const projet = lireProjet(nom);
  const lus = ouvrir(nom, source);
  const { chemin, relatif } = dansSousTitres(nom, nomSimple(source), format);
  const texte = format === 'ass' ? versAss(lus, projet.sousTitres?.style ?? {}, projet.format)
    : { srt: versSrt, vtt: versVtt, txt: versTxt }[format](lus.segments);
  writeFileSync(chemin, texte);
  return { fichier: relatif };
}

/** Copie un fichier avant de le réécrire, sous un nom encore libre. */
function garder(chemin: string): string | undefined {
  if (!existsSync(chemin)) return undefined;
  const base = chemin.slice(0, -extname(chemin).length);
  let copie = `${base}-avant${extname(chemin)}`;
  for (let i = 2; existsSync(copie); i++) copie = `${base}-avant-${i}${extname(chemin)}`;
  copyFileSync(chemin, copie);
  return `soustitres/${basename(copie)}`;
}

export async function importerSousTitres(nom: string, { fichier, langue }: { fichier: string; langue?: string }): Promise<Resultat> {
  const projet = lireProjet(nom);
  const code = langue ?? projet.langue;
  if (!/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(code)) throw new ErreurRude(`Code de langue invalide : ${code}`, 'Exemples : fr, en, es.');
  const chemin = resolve(fichier);
  if (!existsSync(chemin)) throw new ErreurRude(`Fichier introuvable : ${fichier}`);
  const segments = lireSrtVtt(readFileSync(chemin));
  if (!segments.length) throw new ErreurRude(`Aucune réplique horodatée dans ${fichier}`, 'Il faut un fichier SRT ou WebVTT.');
  const resultat = enregistrer(nom, code, { langue: code, segments });
  if (!projet.sousTitres) ecrireProjet({ ...projet, sousTitres: { fichier: resultat.fichier } });
  return resultat;
}

export async function corriger(nom: string, { source, remplacer = [], decaler = 0 }: { source: string; remplacer?: string[]; decaler?: number }) {
  lireProjet(nom);
  if (!remplacer.length && !decaler) throw new ErreurRude('Rien à corriger', 'Donnez --remplacer "faux=juste" ou --decaler 0.2');
  const regles = remplacer.map(lireRegle);
  const lus = ouvrir(nom, source);
  let chemin = cheminMedia(nom, source);
  if (!existsSync(chemin)) chemin = cheminMedia(nom, `soustitres/${source}.json`);
  const dans = relative(dossierDe(nom), chemin);
  if (dans.startsWith('..') || isAbsolute(dans)) throw new ErreurRude(`Fichier hors du projet : ${source}`, 'Copiez-le dans soustitres/ avant de le corriger.');
  const { segments, comptes } = corrigerSegments(lus.segments, regles, decaler);
  const introuvables = regles.filter((_, i) => !comptes[i]).map((r) => r.ecrit);
  if (!decaler && introuvables.length === regles.length) throw new ErreurRude(`Introuvable dans les sous-titres : ${introuvables.join(', ')}`, 'Recopiez les mots tels qu’ils sont écrits (accents compris).');
  const ancien = garder(chemin)!;
  // Ce qui a été voulu à la main n'est plus « inconnu de la voix » pour `relire`.
  const corriges = [...new Set([...(lus.corriges ?? []), ...regles.flatMap((r, i) => (comptes[i] ? r.cible : []))])];
  ecrireJson(chemin, { ...lus, segments, ...(corriges.length ? { corriges } : {}) });
  return { fichier: dans, ancien, remplacements: comptes.reduce((a, b) => a + b, 0), introuvables, ...(decaler ? { decalage: decaler } : {}) };
}

/** Les sous-titres du montage, à défaut ceux de la langue du projet. */
const habituels = (projet: Projet) => projet.sousTitres?.fichier ?? `soustitres/${projet.langue}.json`;

export async function chapitres(nom: string, { titres, source }: { titres: string; source?: string }): Promise<{ fichier: string; texte: string }> {
  const projet = lireProjet(nom);
  let liste: unknown;
  try { liste = JSON.parse(readFileSync(resolve(titres), 'utf8')); } catch (e) { throw new ErreurRude(`Liste de chapitres illisible : ${(e as Error).message}`); }
  const voulu = source ?? habituels(projet);
  const segments = source || existsSync(cheminMedia(nom, voulu)) ? ouvrir(nom, voulu).segments : null;
  const texte = texteChapitres(liste, segments, dureeProjet(projet));
  const dossier = join(dossierDe(nom), 'rendus');
  mkdirSync(dossier, { recursive: true });
  let fichier = 'chapitres.txt';
  for (let i = 2; existsSync(join(dossier, fichier)); i++) fichier = `chapitres-${i}.txt`;
  writeFileSync(join(dossier, fichier), texte);
  return { fichier: `rendus/${fichier}`, texte };
}

export async function relire(nom: string, { source }: { source?: string } = {}): Promise<{ ok: boolean; fichier: string; voixComparee: boolean; problemes: Probleme[]; avertissements: Probleme[] }> {
  const projet = lireProjet(nom);
  const fichier = source ?? habituels(projet);
  const { langue, segments, corriges = [] } = ouvrir(nom, fichier);
  const textes = voixDuProjet(projet).map((v) => lireFiche(cheminMedia(nom, v.source))?.texte);
  // Un rush n'a pas de texte écrit, et une traduction n'a pas les mots de la voix.
  const voix = langue === projet.langue && textes.length && textes.every((t) => t) ? (textes as string[]) : undefined;
  // Les modèles qui suivent la voix mot à mot : tous, sauf ceux qui montrent des phrases à lire.
  const motAMot = !['classique', 'bandeau'].includes(projet.sousTitres?.style?.modele ?? 'karaoke');
  const tous = relireSegments(segments, { duree: dureeProjet(projet), voix: voix && [...voix, ...corriges], motAMot });
  // Mot à mot, la vitesse et la brièveté viennent de la parole : à signaler, sans refuser.
  const leger = (p: Probleme) => motAMot && (p.genre === 'vitesse' || p.genre === 'court');
  const problemes = tous.filter((p) => !leger(p));
  return { ok: !problemes.length, fichier, voixComparee: !!voix, problemes, avertissements: tous.filter(leger) };
}

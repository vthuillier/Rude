// Images, retouches et clips avec Draw Things, en important le code d'Atelier (jamais modifié).
// Mêmes modèles et mêmes réglages que src/media/studio.ts d'Atelier ; le prompt part tel quel.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lireConfig, RACINE } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, lancer, sonder } from '../noyau/processus.ts';
import { cheminMedia, ecrireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import { avecVerrou } from '../noyau/verrou.ts';

// Atelier est hors de tsconfig : on ne décrit ici que ce que Rude utilise.
interface Preset {
  label: string; model: string; requires?: string[]; width: number; height: number; steps: number; negativePrompt: string;
  maxReferences?: number; imageStrength?: number; maxFrames?: number; fps?: number;
}
type NomPreset = 'image' | 'edit' | 'video' | 'animate' | 'photo' | 'photoFast';
type Presets = Partial<Record<NomPreset, Preset>>;
interface ImageRgb { width: number; height: number; data: Uint8Array }
interface Indice { type: string; tensors: { tensor: Uint8Array; weight: number }[] }
interface ClientDT {
  listFiles(delaiMs?: number): Promise<string[]>;
  generate(
    demande: { prompt: string; negativePrompt: string; configuration: Uint8Array; image?: Uint8Array; hints?: Indice[] },
    surProgres: (p: { stage: string; step?: number }) => void,
    signal?: AbortSignal,
  ): Promise<{ images: Uint8Array[] }>;
  close(): void;
}

async function importer<T>(relatif: string): Promise<T> {
  const fichier = join(lireConfig().atelier, relatif);
  if (!existsSync(fichier)) throw new ErreurRude(`Atelier introuvable : ${fichier}`, 'Lancez `git submodule update --init`, puis `npm ci` dans atelier/ (ou vérifiez « atelier » dans config/rude.json).');
  return (await import(pathToFileURL(fichier).href)) as T;
}

async function chargerAtelier() {
  const [config, client, configuration, tenseur, video, studio] = await Promise.all([
    importer<{ loadSettings(): { drawThings: { sharedSecret: string | null } }; presetSource(r: object): () => Presets }>('src/config.ts'),
    importer<{ DrawThingsClient: new (adresse: string, secret?: string | null) => ClientDT }>('src/providers/drawthings/client.ts'),
    importer<{ buildConfiguration(o: { preset: Preset; width: number; height: number; seed?: number; frames?: number; strength?: number }): { bytes: Uint8Array; seed: number } }>('src/providers/drawthings/configuration.ts'),
    importer<{ rgbToTensor(i: ImageRgb): Uint8Array; tensorToRgb(o: Uint8Array): ImageRgb[] }>('src/providers/drawthings/tensor.ts'),
    importer<{
      decodeImage(f: Uint8Array, l: number, h: number): Promise<ImageRgb>;
      probeSize(f: Uint8Array): Promise<{ width: number; height: number }>;
      encodePng(i: ImageRgb): Promise<Buffer>;
      encodeMp4(images: ImageRgb[], ips: number, sortie: string): Promise<void>;
    }>('src/media/ffmpeg.ts'),
    importer<{ framesFor(s: number, p: Preset): number; sizeForAspect(l: number, h: number, pixels?: number): [number, number] }>('src/media/studio.ts'),
  ]);
  const reglages = config.loadSettings();
  return {
    presets: config.presetSource(reglages)(),
    client: new client.DrawThingsClient(lireConfig().drawThings, reglages.drawThings.sharedSecret),
    configurer: configuration.buildConfiguration,
    ...tenseur, ...video, ...studio,
  };
}
type Atelier = Awaited<ReturnType<typeof chargerAtelier>>;

type Format = 'youtube' | 'short' | 'carre' | 'portrait';
/** Tailles par format : multiples de 64, comme l'exige Draw Things. */
export const TAILLES_IMAGE: Record<Format, [number, number]> = { youtube: [1344, 768], short: [768, 1344], carre: [1024, 1024], portrait: [1024, 1280] };
export const TAILLES_CLIP: Record<Format, [number, number]> = { youtube: [832, 448], short: [448, 832], carre: [640, 640], portrait: [576, 704] };

/** Le format demandé, sinon celui dont les proportions sont les plus proches du projet. */
export function formatDe(nom: string, demande?: string): Format {
  if (demande !== undefined) {
    if (!Object.hasOwn(TAILLES_IMAGE, demande)) throw new ErreurRude(`Format inconnu : ${demande}`, `Formats : ${Object.keys(TAILLES_IMAGE).join(', ')}`);
    return demande as Format;
  }
  const { largeur, hauteur } = lireProjet(nom).format;
  const ecart = ([l, h]: [number, number]) => Math.abs(Math.log((largeur / hauteur) / (l / h)));
  return (Object.keys(TAILLES_IMAGE) as Format[]).sort((a, b) => ecart(TAILLES_IMAGE[a]) - ecart(TAILLES_IMAGE[b]))[0]!;
}

function exigerPrompt(prompt: string): void {
  if (typeof prompt !== 'string' || !prompt.trim()) throw new ErreurRude('Prompt vide');
}

function lireSource(nom: string, source: string): Buffer {
  const chemin = cheminMedia(nom, source);
  if (!existsSync(chemin)) throw new ErreurRude(`Image introuvable : ${source}`);
  return readFileSync(chemin);
}

/** Prend le verrou, ouvre la connexion à Draw Things et la referme. */
function avecAtelier<T>(tache: string, action: (a: Atelier) => Promise<T>): Promise<T> {
  return avecVerrou(tache, async () => {
    const atelier = await chargerAtelier();
    try { return await action(atelier); } finally { atelier.client.close(); }
  });
}

interface Calcul {
  preset: Preset; prompt: string; largeur: number; hauteur: number; libelle: string;
  graine?: number; images?: number; force?: number; depart?: Uint8Array; indices?: Indice[];
}

async function calculer(a: Atelier, c: Calcul): Promise<{ images: ImageRgb[]; graine: number; secondes: number }> {
  const debut = Date.now();
  const config = a.configurer({ preset: c.preset, width: c.largeur, height: c.hauteur, seed: c.graine, frames: c.images, strength: c.force ?? 1 });
  const etapes: Record<string, string> = { textEncoded: 'lecture du prompt', imageEncoded: 'préparation', imageDecoded: 'décodage', download: 'téléchargement du modèle' };
  let dernier = '';
  dire(`${c.libelle} : ${c.preset.label}, ${c.largeur}x${c.hauteur}`);
  let resultat: { images: Uint8Array[] };
  try {
    resultat = await a.client.generate(
      { prompt: c.prompt, negativePrompt: c.preset.negativePrompt, configuration: config.bytes, image: c.depart, hints: c.indices },
      (p) => {
        const message = p.stage === 'sampling' ? `étape ${p.step ?? 0}/${c.preset.steps}` : (etapes[p.stage] ?? p.stage);
        if (message !== dernier) dire(`${c.libelle} : ${(dernier = message)}`);
      },
      AbortSignal.timeout(45 * 60_000),
    );
  } catch (e) {
    throw new ErreurRude(`Draw Things : ${messageDe(e)}`, `Vérifiez que le serveur répond sur ${lireConfig().drawThings}.`);
  }
  return { images: resultat.images.flatMap((t) => a.tensorToRgb(t)), graine: config.seed, secondes: (Date.now() - debut) / 1000 };
}

async function enregistrerImage(a: Atelier, nom: string, fichier: string, outil: string, r: { images: ImageRgb[]; graine: number; secondes: number }, demande: Record<string, unknown>): Promise<Media> {
  const image = r.images[0];
  if (!image) throw new ErreurRude('Draw Things n’a renvoyé aucune image');
  const png = await a.encodePng(image);
  const { chemin, relatif } = nouveauMedia(nom, fichier, 'png');
  writeFileSync(chemin, png);
  const taille = { largeur: image.width, hauteur: image.height };
  ecrireFiche(chemin, { fichier: relatif, outil, cree: new Date().toISOString(), ...taille, graine: r.graine, demande: { ...demande, secondesDeCalcul: Math.round(r.secondes) } });
  return { source: relatif, chemin, ...taille };
}

export async function genererImage(nom: string, d: { prompt: string; fichier: string; format?: string; qualite?: 'standard' | 'photo-rapide' | 'photo'; graine?: number }): Promise<Media> {
  exigerPrompt(d.prompt);
  const qualite = d.qualite ?? 'standard';
  const cle = ({ standard: 'image', 'photo-rapide': 'photoFast', photo: 'photo' } as const)[qualite];
  if (!cle) throw new ErreurRude(`Qualité inconnue : ${qualite}`, 'Qualités : standard, photo-rapide, photo');
  const format = formatDe(nom, d.format);
  return avecAtelier(`image ${d.fichier}`, async (a) => {
    const preset = a.presets[cle];
    if (!preset) throw new ErreurRude(`Préréglage « ${cle} » absent d'Atelier`);
    const [largeur, hauteur] = TAILLES_IMAGE[format];
    const r = await calculer(a, { preset, prompt: d.prompt, largeur, hauteur, graine: d.graine, libelle: 'image' });
    return enregistrerImage(a, nom, d.fichier, preset.label, r, { prompt: d.prompt, format, qualite });
  });
}

/** La première image sert de canevas, les suivantes de références. */
export async function retoucherImage(nom: string, d: { prompt: string; images: string[]; fichier: string; graine?: number }): Promise<Media> {
  exigerPrompt(d.prompt);
  if (!d.images?.length) throw new ErreurRude('Aucune image à retoucher');
  const fichiers = d.images.map((i) => lireSource(nom, i));
  return avecAtelier(`retouche ${d.fichier}`, async (a) => {
    const preset = a.presets.edit!;
    const maximum = preset.maxReferences ?? 10;
    if (fichiers.length > maximum) throw new ErreurRude(`Trop d'images : ${fichiers.length}, au plus ${maximum}`);
    const origine = await a.probeSize(fichiers[0]!);
    const [largeur, hauteur] = a.sizeForAspect(origine.width, origine.height);
    const tenseurs = await Promise.all(fichiers.map(async (f) => a.rgbToTensor(await a.decodeImage(f, largeur, hauteur))));
    const [depart, ...autres] = tenseurs;
    const indices = autres.length ? [{ type: 'shuffle', tensors: autres.map((tensor) => ({ tensor, weight: 1 })) }] : undefined;
    const r = await calculer(a, { preset, prompt: d.prompt, largeur, hauteur, graine: d.graine, depart, indices, libelle: 'retouche' });
    return enregistrerImage(a, nom, d.fichier, preset.label, r, { prompt: d.prompt, images: d.images });
  });
}

export const DUREE_CLIP = { min: 1, defaut: 2 };

/** Avec une image de départ : préréglage « animate » (environ 6 min pour 2 s) ; sinon « video » (environ 4 min). */
export async function genererClip(nom: string, d: { prompt: string; image?: string; secondes?: number; fichier: string; graine?: number; format?: string }): Promise<Media> {
  exigerPrompt(d.prompt);
  const secondes = d.secondes ?? DUREE_CLIP.defaut;
  if (!Number.isFinite(secondes) || secondes < DUREE_CLIP.min) throw new ErreurRude(`Durée de clip invalide : ${secondes} s`, `Au moins ${DUREE_CLIP.min} s.`);
  const source = d.image === undefined ? undefined : lireSource(nom, d.image);
  const format = formatDe(nom, d.format);
  return avecAtelier(`clip ${d.fichier}`, async (a) => {
    const preset = source ? (a.presets.animate ?? a.presets.video!) : a.presets.video!;
    const ips = preset.fps ?? 24;
    const maximum = (preset.maxFrames ?? 121) / ips;
    if (secondes > maximum) dire(`clip limité à ${maximum.toFixed(1)} s par le préréglage`);
    const [largeur, hauteur] = TAILLES_CLIP[format];
    const depart = source ? a.rgbToTensor(await a.decodeImage(source, largeur, hauteur)) : undefined;
    const r = await calculer(a, {
      preset, prompt: d.prompt, largeur, hauteur, graine: d.graine, depart,
      images: a.framesFor(secondes, preset), force: depart ? (preset.imageStrength ?? 0.8) : 1, libelle: 'clip',
    });
    const premiere = r.images[0];
    if (!premiere) throw new ErreurRude('Draw Things n’a renvoyé aucune image');
    const { chemin, relatif } = nouveauMedia(nom, d.fichier, 'mp4');
    await a.encodeMp4(r.images, ips, chemin);
    const mesures = { duree: r.images.length / ips, largeur: premiere.width, hauteur: premiere.height };
    ecrireFiche(chemin, {
      fichier: relatif, outil: preset.label, cree: new Date().toISOString(), ...mesures, graine: r.graine,
      demande: { prompt: d.prompt, image: d.image, secondes, format, secondesDeCalcul: Math.round(r.secondes) },
    });
    return { source: relatif, chemin, ...mesures };
  });
}

const DETOUREUR = join(RACINE, 'outils/detourer');

async function preparerDetoureur(): Promise<void> {
  if (existsSync(DETOUREUR)) return;
  dire('compilation de l’outil de détourage');
  mkdirSync(join(RACINE, 'outils'), { recursive: true });
  await lancer('swiftc', ['-O', join(RACINE, 'natif/detourer.swift'), '-o', DETOUREUR], { delaiMs: 5 * 60_000 });
}

/** Retire le fond (Apple Vision) : rend un PNG transparent aux dimensions de l'image. */
export async function detourer(nom: string, d: { image: string; fichier?: string }): Promise<Media> {
  const entree = cheminMedia(nom, d.image);
  if (!existsSync(entree)) throw new ErreurRude(`Image introuvable : ${d.image}`);
  await preparerDetoureur();
  const base = d.fichier ?? `${d.image.split('/').pop()!.replace(/\.[^.]+$/, '')}-detoure`;
  const { chemin, relatif } = nouveauMedia(nom, base, 'png');
  await lancer(DETOUREUR, [entree, chemin], { delaiMs: 2 * 60_000 });
  const video = (await sonder(chemin)).video;
  const taille = { largeur: video?.largeur, hauteur: video?.hauteur };
  ecrireFiche(chemin, { fichier: relatif, outil: 'Apple Vision', cree: new Date().toISOString(), ...taille, demande: { image: d.image } });
  return { source: relatif, chemin, ...taille };
}

export async function etatAtelier(): Promise<{ ok: boolean; detail: string }> {
  let atelier: Atelier | undefined;
  try {
    atelier = await chargerAtelier();
    const presents = new Set(await atelier.client.listFiles());
    const manquants = (Object.entries(atelier.presets) as [string, Preset][])
      .filter(([, p]) => typeof p?.model === 'string')
      .map(([nom, p]) => [nom, (p.requires ?? [p.model]).filter((f) => !presents.has(f))] as const)
      .filter(([, absents]) => absents.length);
    if (manquants.length) return { ok: false, detail: `Fichiers manquants dans Draw Things : ${manquants.map(([n, f]) => `${n} (${f.join(', ')})`).join(' ; ')}` };
    return { ok: true, detail: `Draw Things répond sur ${lireConfig().drawThings}, modèles présents` };
  } catch (e) {
    return { ok: false, detail: `Draw Things injoignable (${lireConfig().drawThings}) : ${messageDe(e)}` };
  } finally {
    atelier?.client.close();
  }
}

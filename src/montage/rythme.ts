// Rythme d'un son (librosa, python/rythme) : analyses/<média>.rythme.json, lu par les calques `code`.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { RACINE } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, lancer, sonder } from '../noyau/processus.ts';
import { aideMedia, cheminMedia, dossierDe, ecrireJson, lireProjet } from '../noyau/projet.ts';
import type { PisteSon, Rythme } from '../noyau/types.ts';
import { avecDossier, extraireWav, nomSimple, sousDossier } from './commun.ts';

/** À augmenter quand le calcul change : les anciennes analyses sont alors refaites. */
const VERSION = 1;
/** 60 valeurs d'enveloppe par seconde tombent sur un nombre entier d'échantillons (400). */
const HZ = 24000;
const DOSSIER = join(RACINE, 'python/rythme');

interface Trouve { fichier: string; rythme: Rythme | null; /** Pourquoi il faut (re)faire l'analyse. */ manque: string }

const BLOC = 64 * 1024, BLOCS = 16;

/**
 * Empreinte du contenu, en quelques millisecondes quelle que soit la taille : tout un petit fichier, sinon 16 tranches
 * de 64 Ko réparties du début à la fin. Le rendu la recalcule à chaque commande.
 */
function empreinte(chemin: string, taille: number): string {
  const hache = createHash('sha1'), f = openSync(chemin, 'r');
  try {
    const bloc = Buffer.alloc(BLOC);
    const n = Math.min(BLOCS, Math.ceil(taille / BLOC));
    for (let i = 0; i < n; i++) {
      const position = taille <= BLOC * BLOCS ? i * BLOC : Math.floor((i * (taille - BLOC)) / (BLOCS - 1));
      hache.update(bloc.subarray(0, readSync(f, bloc, 0, BLOC, position)));
    }
  } finally {
    closeSync(f);
  }
  return hache.digest('hex');
}

/** Cherche l'analyse d'une source et vérifie qu'elle correspond toujours au fichier. */
function chercher(nom: string, source: string): Trouve {
  const chemin = cheminMedia(nom, source);
  const fichier = join(dossierDe(nom), 'analyses', `${nomSimple(chemin)}.rythme.json`);
  if (!existsSync(fichier)) return { fichier, rythme: null, manque: 'absente' };
  let lu: Rythme;
  try { lu = JSON.parse(readFileSync(fichier, 'utf8')) as Rythme; } catch { return { fichier, rythme: null, manque: 'illisible' }; }
  const { size, mtimeMs } = statSync(chemin);
  // Les dates se perdent à la moindre copie : le contenu fait foi. Une analyse d'avant l'empreinte garde la règle des dates.
  const aJour = lu.version === VERSION && lu.source === relative(dossierDe(nom), chemin) && lu.taille === size
    && (lu.empreinte ? lu.empreinte === empreinte(chemin, size) : lu.modifie === mtimeMs);
  return aJour ? { fichier, rythme: lu, manque: '' } : { fichier, rythme: null, manque: 'périmée' };
}

/** L'analyse à jour d'une source, pour le rendu : jamais calculée ici. */
export function lireRythme(nom: string, source: string): Rythme {
  const { rythme, manque } = chercher(nom, source);
  if (rythme) return rythme;
  throw new ErreurRude(`Analyse du rythme ${manque} pour « ${source} » : lancez « rude rythme ${nom} --son ${source} »`);
}

export interface Ecoute { rythme: Rythme; piste: PisteSon; /** Seconde du montage où commence ce qui écoute. */ debut: number }

/** La piste qu'un effet ou des gestes écoutent (`--son`, `--debut`), avec son analyse. */
export function ecouter(nom: string, son: string | undefined, debut: number | undefined): Ecoute | undefined {
  if (debut !== undefined && (!Number.isFinite(debut) || debut < 0)) throw new ErreurRude(`Début invalide : ${debut}`, 'Secondes du montage, 0 ou plus.');
  if (son === undefined) {
    if (debut !== undefined) throw new ErreurRude('--debut ne sert qu’avec --son');
    return undefined;
  }
  const { sons } = lireProjet(nom);
  const piste = sons.find((s) => s.id === son);
  if (!piste) throw new ErreurRude(`Aucune piste « ${son} » dans les sons du projet`, `Pistes : ${sons.map((s) => s.id).join(', ') || 'aucune, ajoutez-la d’abord à projet.json'}`);
  return { rythme: lireRythme(nom, piste.source), piste, debut: debut ?? 0 };
}

export async function analyserRythme(nom: string, source: string) {
  lireProjet(nom);
  const chemin = cheminMedia(nom, source);
  if (!existsSync(chemin)) throw new ErreurRude(`Média introuvable : ${source}`, aideMedia(chemin, 'Chemin relatif au projet, par exemple medias/musique.wav'));
  const trouve = chercher(nom, source);
  let rythme = trouve.rythme;
  const reutilise = !!rythme;
  if (!rythme) {
    const infos = await sonder(chemin).catch((e) => { throw new ErreurRude(`Média illisible : ${source} : ${messageDe(e)}`); });
    if (!infos.audio) throw new ErreurRude(`Aucune piste audio dans « ${source} »`, 'Donnez un son, ou une vidéo qui en a un.');
    const python = join(DOSSIER, '.venv/bin/python');
    if (!existsSync(python)) throw new ErreurRude('Environnement rythme absent', `cd ${DOSSIER} && uv sync`);
    // Lu avant l'analyse : un fichier modifié pendant le calcul sera réanalysé.
    const { size, mtimeMs } = statSync(chemin);
    const contenu = empreinte(chemin, size);
    dire(`analyse du rythme de ${source}`);
    const calcule = await avecDossier(async (dossier) => {
      const wav = await extraireWav(chemin, join(dossier, 'son.wav'), HZ);
      const { sortie } = await lancer(python, [join(DOSSIER, 'analyser.py')], { entree: JSON.stringify({ wav: wav.fichier }) });
      return JSON.parse(sortie.toString()) as Omit<Rythme, 'version' | 'source' | 'taille' | 'modifie' | 'empreinte'>;
    });
    rythme = { version: VERSION, source: relative(dossierDe(nom), chemin), taille: size, modifie: mtimeMs, empreinte: contenu, ...calcule };
    sousDossier(nom, 'analyses');
    ecrireJson(trouve.fichier, rythme);
  } else if (!rythme.empreinte) {
    // Analyse d'avant l'empreinte, encore juste d'après sa date : on la lui ajoute, sans rien recalculer.
    ecrireJson(trouve.fichier, { ...rythme, empreinte: empreinte(chemin, rythme.taille) });
  }
  return { fichier: trouve.fichier, tempo: rythme.tempo, temps: rythme.temps.length, duree: rythme.duree, reutilise, ...(rythme.variable ? { variable: rythme.variable } : {}) };
}

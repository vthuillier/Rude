// Voix, musique et bruitages : python/audio/generer.py, un processus par tâche pour rendre la mémoire.
import { randomInt } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DOSSIER_HF, RACINE, lireConfig } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, lancer } from '../noyau/processus.ts';
import { ecrireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import type { Fiche, Mot } from '../noyau/types.ts';
import { avecVerrou } from '../noyau/verrou.ts';

/** Les neuf voix de Qwen3-TTS CustomVoice. Aucune n'est française de naissance ; toutes parlent français. */
export const VOIX: Record<string, string> = {
  aiden: 'homme, clair et posé (natif anglais) : voix masculine par défaut',
  serena: 'femme, douce et chaleureuse (native chinoise) : voix féminine par défaut',
  ryan: 'homme, dynamique et rythmé, débit rapide (natif anglais)',
  dylan: 'homme jeune (natif pékinois)',
  eric: 'homme vif, débit lent (natif sichuanais)',
  uncle_fu: 'homme mûr, grave et moelleux (natif chinois)',
  vivian: 'femme jeune, vive (native chinoise), plus variable d’une graine à l’autre',
  ono_anna: 'femme enjouée, aiguë (native japonaise)',
  sohee: 'femme chaleureuse (native coréenne)',
};
export const VOIX_PAR_DEFAUT = 'aiden';
/** Limite de Stable Audio 3 small, en secondes. */
export const DUREE_MAX = 120;

const PYTHON = join(RACINE, 'python/audio/.venv/bin/python');
const SCRIPT = join(RACINE, 'python/audio/generer.py');

interface Resultat { duree: number; mots?: Mot[]; erreur?: string; aide?: string | null }

async function executer(demande: Record<string, unknown>): Promise<Resultat> {
  const { sortie } = await lancer(PYTHON, [SCRIPT], {
    entree: JSON.stringify(demande),
    env: { HF_HOME: DOSSIER_HF, HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1' },
    surLigne: (l) => { if (/^(voix \d|durée anormale)/.test(l)) dire(l); },
    delaiMs: 30 * 60_000,
  });
  let r: Resultat;
  try { r = JSON.parse(sortie.toString()) as Resultat; } catch (e) { throw new ErreurRude(`Réponse illisible du module audio : ${messageDe(e)}`); }
  if (r.erreur) throw new ErreurRude(r.erreur, r.aide ?? undefined);
  return r;
}

/** Génère sous le verrou, puis écrit la fiche. Un échec ne laisse pas de son à moitié écrit. */
async function produire(
  nom: string, tache: string, fichier: string, demande: Record<string, unknown>,
  fiche: Pick<Fiche, 'graine' | 'demande' | 'texte' | 'langue'>,
): Promise<Media> {
  lireProjet(nom);
  return avecVerrou(`${tache} (${nom})`, async () => {
    // Le nom est choisi sous le verrou : deux générations ne visent jamais le même fichier.
    const { chemin, relatif } = nouveauMedia(nom, fichier.replace(/\.wav$/i, ''), 'wav');
    dire(`${tache} : ${relatif}`);
    let r: Resultat;
    try { r = await executer({ ...demande, tache, sortie: chemin }); } catch (e) { rmSync(chemin, { force: true }); throw e; }
    ecrireFiche(chemin, { fichier: relatif, outil: tache, cree: new Date().toISOString(), duree: r.duree, ...fiche, ...(r.mots ? { mots: r.mots } : {}) });
    return { source: relatif, chemin, duree: r.duree };
  });
}

const nouvelleGraine = () => randomInt(1, 2 ** 31);

export async function genererVoix(
  nom: string,
  { texte, voix = VOIX_PAR_DEFAUT, langue, style, fichier, graine = nouvelleGraine() }:
    { texte: string; voix?: string; langue?: string; style?: string; fichier: string; graine?: number },
): Promise<Media> {
  if (!/[\p{L}\p{N}]/u.test(texte)) throw new ErreurRude('Texte vide : rien à dire');
  const speaker = voix.toLowerCase();
  if (!Object.hasOwn(VOIX, speaker)) throw new ErreurRude(`Voix inconnue : ${voix}`, `Voix : ${Object.keys(VOIX).join(', ')}`);
  const dite = langue ?? lireProjet(nom).langue;
  const { voix: modele, calage: modeleCalage } = lireConfig().modeles;
  const demande = { texte, voix: speaker, langue: dite, ...(style ? { style } : {}), graine };
  return produire(nom, 'voix', fichier, { ...demande, modele, modeleCalage }, { graine, demande: { ...demande, modele }, texte, langue: dite });
}

async function genererSon(
  nom: string, tache: 'musique' | 'bruitage',
  { prompt, duree, fichier, graine = nouvelleGraine() }: { prompt: string; duree: number; fichier: string; graine?: number },
): Promise<Media> {
  if (!prompt.trim()) throw new ErreurRude('Prompt vide', 'Décrire le son en anglais.');
  if (!(duree > 0 && duree <= DUREE_MAX)) {
    throw new ErreurRude(`Durée demandée : ${duree} s ; Stable Audio 3 small va jusqu'à ${DUREE_MAX} s au maximum`,
      'Pour plus long : poser le son avec "boucle": true dans projet.json.');
  }
  const modele = lireConfig().modeles[tache];
  const demande = { prompt, duree, graine, modele };
  return produire(nom, tache, fichier, demande, { graine, demande });
}

/** Les modèles de musique et de bruitages comprennent l'anglais : rédiger `prompt` en anglais. */
export const genererMusique = (nom: string, options: { prompt: string; duree: number; fichier: string; graine?: number }) =>
  genererSon(nom, 'musique', options);
export const genererBruitage = (nom: string, options: { prompt: string; duree: number; fichier: string; graine?: number }) =>
  genererSon(nom, 'bruitage', options);

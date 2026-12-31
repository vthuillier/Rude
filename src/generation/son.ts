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

export const VOIX_PAR_DEFAUT = { fr: 'antoine', autres: 'aiden' } as const;
const DOSSIER_REFERENCES = join(RACINE, 'python/audio/voix');

/**
 * Voix françaises de naissance : le modèle Qwen3-TTS Base reprend le timbre et l'accent d'un extrait de corpus public
 * (python/audio/voix/<nom>.wav, et ce qui y est dit). Origine et licence : docs/LICENCES.md.
 */
const NATIVES: Record<string, { description: string; texte: string }> = {
  antoine: {
    description: 'homme, français natif, vif et expressif : voix par défaut en français',
    texte: 'Je vous le répète, dans les conditions où vous êtes, je crains que ce ne soit difficile.',
  },
  claire: {
    description: 'femme, française native, nette et posée (voix professionnelle) : voix féminine en français',
    texte: 'Ces choix ont un objectif, une priorité : assurer les conditions de notre indépendance.',
  },
  louis: {
    description: 'homme, français natif, grave et calme, ton documentaire',
    texte: 'Tout le monde sait que les poissons forment la quatrième et dernière classe de l’embranchement des vertébrés.',
  },
};

/** Les neuf voix de Qwen3-TTS CustomVoice : aucune n'est née française, à garder pour les autres langues. */
const ETRANGERES: Record<string, string> = {
  aiden: 'homme, clair et posé (natif anglais) : voix par défaut hors français',
  serena: 'femme, douce et chaleureuse (native chinoise) : voix féminine hors français',
  ryan: 'homme, dynamique et rythmé, débit rapide (natif anglais)',
  dylan: 'homme jeune (natif pékinois)',
  eric: 'homme vif, débit lent (natif sichuanais)',
  uncle_fu: 'homme mûr, grave et moelleux (natif chinois)',
  vivian: 'femme jeune, vive (native chinoise), plus variable d’une graine à l’autre',
  ono_anna: 'femme enjouée, aiguë (native japonaise)',
  sohee: 'femme chaleureuse (native coréenne)',
};

export const VOIX: Record<string, string> = {
  ...Object.fromEntries(Object.entries(NATIVES).map(([nom, v]) => [nom, v.description])),
  ...ETRANGERES,
};

export interface ChoixVoix {
  voix: string;
  modele: string;
  /** Présente pour les voix françaises : l'extrait à imiter et son texte. */
  reference?: { audio: string; texte: string };
}

/** Le moteur découle de la voix, et la voix par défaut de la langue. Aucun modèle n'est chargé ici. */
export function choisirVoix({ voix, langue, style }: { voix?: string; langue: string; style?: string }): ChoixVoix {
  const nom = (voix ?? (langue === 'fr' ? VOIX_PAR_DEFAUT.fr : VOIX_PAR_DEFAUT.autres)).toLowerCase();
  if (!Object.hasOwn(VOIX, nom)) throw new ErreurRude(`Voix inconnue : ${voix}`, `Voix : ${Object.keys(VOIX).join(', ')}`);
  const { modeles } = lireConfig();
  const native = Object.hasOwn(NATIVES, nom) ? NATIVES[nom] : undefined;
  if (!native) return { voix: nom, modele: modeles.voix };
  if (langue !== 'fr') {
    throw new ErreurRude(`La voix ${nom} ne parle que français (langue demandée : ${langue})`,
      `Pour cette langue : ${Object.keys(ETRANGERES).join(', ')}`);
  }
  if (style) {
    throw new ErreurRude(`La voix ${nom} ne suit pas de consigne de style : son ton est celui de son enregistrement d'origine`,
      'Retirer --style, ou choisir une voix Qwen (aiden, serena…), qui parle français avec un accent.');
  }
  return { voix: nom, modele: modeles.voixFr, reference: { audio: join(DOSSIER_REFERENCES, `${nom}.wav`), texte: native.texte } };
}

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

/**
 * Un modèle peut rendre du silence, ou se taire bien avant la durée demandée, sans le dire. `finUtile` : fin de la
 * dernière demi-seconde à moins de 10 dB du niveau médian (les queues et les éclats isolés n'en sont pas).
 */
export async function controlerSon(chemin: string, tache: 'musique' | 'bruitage', demandee: number): Promise<{ finUtile?: number; avertissements?: string[] }> {
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', chemin, '-ac', '1', '-ar', '8000', '-f', 'f32le', 'pipe:1']);
  const x = new Float32Array(sortie.buffer.slice(sortie.byteOffset, sortie.byteOffset + sortie.length));
  if (!x.some((v) => Math.abs(v) > 0.001)) {
    throw new ErreurRude(`${tache === 'musique' ? 'La musique générée' : 'Le bruitage généré'} est entièrement muet : rien à poser`, 'Relancer avec un autre prompt ou une autre --graine.');
  }
  if (tache !== 'musique') return {};
  // Puissance par dixième de seconde.
  const p = Array.from({ length: Math.ceil(x.length / 800) }, (_, i) => x.subarray(i * 800, (i + 1) * 800).reduce((s, v) => s + v * v, 0) / 800);
  const seuil = [...p].sort((a, b) => a - b)[p.length >> 1]! / 10;
  let fin = p.length;
  while (fin > 5 && p.slice(fin - 5, fin).reduce((s, v) => s + v, 0) / 5 < seuil) fin--;
  const finUtile = Math.round(Math.min(fin / 10, x.length / 8000) * 10) / 10;
  if (finUtile >= demandee - 1) return { finUtile };
  return {
    finUtile,
    avertissements: [`la musique se tait vers ${finUtile} s pour ${demandee} s demandées : en demander une plus longue puis couper la piste par "duree" avec un "fonduSortie", ou la mettre en "boucle" avec "duree"`],
  };
}

/** Génère sous le verrou, puis écrit la fiche. Un échec ne laisse pas de son à moitié écrit. */
async function produire(
  nom: string, tache: string, fichier: string, demande: Record<string, unknown>,
  fiche: Pick<Fiche, 'graine' | 'demande' | 'texte' | 'langue'>,
): Promise<Media & { finUtile?: number; avertissements?: string[] }> {
  lireProjet(nom);
  return avecVerrou(`${tache} (${nom})`, async () => {
    // Le nom est choisi sous le verrou : deux générations ne visent jamais le même fichier.
    const { chemin, relatif } = nouveauMedia(nom, fichier.replace(/\.wav$/i, ''), 'wav');
    dire(`${tache} : ${relatif}`);
    let r: Resultat, controle: Awaited<ReturnType<typeof controlerSon>> = {};
    try {
      r = await executer({ ...demande, tache, sortie: chemin });
      if (tache === 'musique' || tache === 'bruitage') controle = await controlerSon(chemin, tache, Number(demande.duree));
    } catch (e) { rmSync(chemin, { force: true }); throw e; }
    for (const a of controle.avertissements ?? []) dire(a);
    ecrireFiche(chemin, { fichier: relatif, outil: tache, cree: new Date().toISOString(), duree: r.duree, ...controle, ...fiche, ...(r.mots ? { mots: r.mots } : {}) });
    return { source: relatif, chemin, duree: r.duree, ...controle };
  });
}

const nouvelleGraine = () => randomInt(1, 2 ** 31);

export async function genererVoix(
  nom: string,
  { texte, voix, langue, style, fichier, graine = nouvelleGraine() }:
    { texte: string; voix?: string; langue?: string; style?: string; fichier: string; graine?: number },
): Promise<Media> {
  if (!/[\p{L}\p{N}]/u.test(texte)) throw new ErreurRude('Texte vide : rien à dire');
  const dite = langue ?? lireProjet(nom).langue;
  const choix = choisirVoix({ voix, langue: dite, style });
  const modeleCalage = lireConfig().modeles.calage;
  const demande = { texte, voix: choix.voix, langue: dite, ...(style ? { style } : {}), graine };
  return produire(
    nom, 'voix', fichier,
    { ...demande, modele: choix.modele, modeleCalage, ...(choix.reference ? { reference: choix.reference } : {}) },
    { graine, demande: { ...demande, modele: choix.modele }, texte, langue: dite },
  );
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

// Voix, musique et bruitages : python/audio/generer.py, un processus par tâche pour rendre la mémoire.
import { randomInt } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ecouter } from '../langue/whisper.ts';
import { avecDossier, Wav } from '../montage/commun.ts';
import { DOSSIER_HF, RACINE, lireConfig } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer } from '../noyau/processus.ts';
import { cheminMedia, ecrireFiche, lireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import type { Fiche, Mot } from '../noyau/types.ts';
import { avecVerrou } from '../noyau/verrou.ts';
import {
  assembler, cleDe, DEBIT_MAX, DEBIT_MIN, decouperTexte, diction, eclater, ecrireWavMono, ENCHAINEMENT_S, lireDialogue, lireLexique, lirePauses,
  motsPerdus, sansPauses, type Bout, type Paire, type Replique,
} from './voix.ts';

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

interface Resultat { duree: number }

async function executer<R = Resultat>(demande: Record<string, unknown>): Promise<R> {
  const { sortie } = await lancer(PYTHON, [SCRIPT], {
    entree: JSON.stringify(demande),
    env: { HF_HOME: DOSSIER_HF, HF_HUB_OFFLINE: '1', HF_HUB_DISABLE_TELEMETRY: '1' },
    surLigne: (l) => { if (/^(voix \d|durée anormale)/.test(l)) dire(l); },
    delaiMs: 30 * 60_000,
  });
  let r: R & { erreur?: string; aide?: string | null };
  try { r = JSON.parse(sortie.toString()) as typeof r; } catch (e) { throw new ErreurRude(`Réponse illisible du module audio : ${messageDe(e)}`); }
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
  fiche: Pick<Fiche, 'graine' | 'demande'>,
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
    ecrireFiche(chemin, { fichier: relatif, outil: tache, cree: new Date().toISOString(), duree: r.duree, ...controle, ...fiche });
    return { source: relatif, chemin, duree: r.duree, ...controle };
  });
}

const nouvelleGraine = () => randomInt(1, 2 ** 31);

/** Ce qui coûte des modèles : remplacé dans les tests. */
export interface Moteur {
  verrou: <T>(tache: string, action: () => Promise<T>) => Promise<T>;
  /** Écrit un WAV mono par morceau, à sa `sortie`, et rend les mots calés de chacun. */
  synthetiser: (demande: DemandeVoix) => Promise<{ frequence: number; morceaux: { mots: Mot[] }[] }>;
  entendre: (chemin: string, langue: string) => Promise<string>;
}

export interface DemandeVoix {
  langue: string;
  modeleCalage: string;
  morceaux: (ChoixVoix & { texte: string; paires: Paire[]; graine: number; style?: string; sortie: string })[];
}

const MOTEUR: Moteur = {
  verrou: avecVerrou,
  synthetiser: (demande) => executer({ ...demande, tache: 'voix' }),
  // Le verrou est déjà pris par la génération qui se contrôle.
  entendre: async (chemin, langue) => (await ecouter(chemin, langue, { sansVerrou: true })).mots.map((m) => m.texte).join(' '),
};

export interface OptionsVoix {
  fichier: string;
  langue?: string;
  graine?: number;
  /** 0.75 à 1.3, sans changer la hauteur. */
  debit?: number;
  /** Une prise précédente : ses morceaux inchangés sont repris tels quels. */
  reprendre?: string;
  /** Retranscrit et redit les morceaux où un mot manque. Oui par défaut. */
  controle?: boolean;
}

interface Prevu {
  texte: string; paires: Paire[]; cle: string; graine: number; choix: ChoixVoix; style?: string; locuteur?: string; replique: number;
  pause: number; exact: boolean;
}
interface Prise { audio: Float32Array; mots: Mot[]; graine: number }

export interface VoixDite extends Media {
  avertissements?: string[];
  reprise?: { repris: number; redits: number };
  repliques?: { locuteur: string; debut: number; fin: number }[];
}

/** La fiche de la prise à reprendre. */
function priseAvant(nom: string, source: string) {
  const chemin = cheminMedia(nom, source);
  const fiche = existsSync(chemin) ? lireFiche(chemin) : null;
  if (!fiche?.morceaux || !fiche.mots) throw new ErreurRude(`Rien à reprendre dans ${source}`, '--reprendre attend le son d’une voix faite par « rude voix » ou « rude dialogue ».');
  return { chemin, fiche, morceaux: fiche.morceaux, mots: fiche.mots };
}

async function etirer(audio: Float32Array, hz: number, debit: number, dossier: string): Promise<Float32Array> {
  if (debit === 1) return audio;
  const de = join(dossier, 'avant.wav'), a = join(dossier, 'apres.wav');
  ecrireWavMono(de, audio, hz);
  await ffmpeg(['-y', '-i', de, '-af', `atempo=${debit}`, '-c:a', 'pcm_s16le', a]);
  const son = new Wav(a);
  return son.lire(0, son.echantillons);
}

/** Répliques en un seul son : découpe, synthèse des morceaux neufs, assemblage, contrôle à l'écoute. */
async function prononcer(
  nom: string, repliques: Replique[],
  { fichier, langue, graine, debit, reprendre, controle = true, enchainement = ENCHAINEMENT_S, dialogue = false }: OptionsVoix & { enchainement?: number; dialogue?: boolean },
  moteur: Moteur,
): Promise<VoixDite> {
  const projet = lireProjet(nom);
  const avant = reprendre ? priseAvant(nom, reprendre) : null;
  const dite = langue ?? (avant?.fiche.langue || projet.langue);
  const vitesse = debit ?? Number(avant?.fiche.demande.debit ?? 1);
  if (!(vitesse >= DEBIT_MIN && vitesse <= DEBIT_MAX)) {
    throw new ErreurRude(`--debit ${vitesse} : de ${DEBIT_MIN} à ${DEBIT_MAX}`, 'Au-delà l’étirement s’entend ; raccourcir ou rallonger le texte.');
  }
  if (!(enchainement >= 0 && enchainement <= 10)) throw new ErreurRude('--enchainement : de 0 à 10 secondes');
  const base = graine ?? avant?.fiche.graine ?? nouvelleGraine();
  const lexique = lireLexique(nom);
  const anciens = new Set(avant?.morceaux.map((m) => m.texte));

  // Tout est vérifié et découpé avant le premier modèle.
  const prevus: Prevu[] = [];
  let silenceAvant = 0;
  repliques.forEach((r, k) => {
    const choix = choisirVoix({ voix: r.voix, langue: dite, style: r.style });
    for (const segment of lirePauses(r.texte)) {
      for (const m of decouperTexte(segment.texte, anciens)) {
        const paires = diction(m.texte, lexique, dite);
        prevus.push({
          texte: m.texte, paires, choix, ...(r.style ? { style: r.style } : {}), ...(dialogue ? { locuteur: r.locuteur ?? choix.voix } : {}), replique: k,
          cle: cleDe(paires, choix.voix, choix.modele, r.style ?? '', dite, vitesse), graine: base + prevus.length, pause: m.pause, exact: false,
        });
      }
      if (segment.pause !== null) {
        const dernier = prevus.at(-1);
        if (!dernier) silenceAvant += segment.pause;
        else Object.assign(dernier, { pause: dernier.exact ? dernier.pause + segment.pause : segment.pause, exact: true });
      }
    }
    const dernier = prevus.at(-1);
    if (dernier && !dernier.exact && k + 1 < repliques.length) Object.assign(dernier, { pause: r.pause ?? enchainement, exact: true });
  });
  if (!prevus.length) throw new ErreurRude('Texte vide : rien à dire');

  return moteur.verrou(`voix (${nom})`, () => avecDossier(async (dossier) => {
    // Le nom est choisi sous le verrou : deux générations ne visent jamais le même fichier.
    const { chemin, relatif } = nouveauMedia(nom, fichier.replace(/\.wav$/i, ''), 'wav');
    dire(`voix : ${relatif}`);
    let hz = 0;
    const prises: Prise[] = [], aDire: number[] = [];
    const ancien = avant ? new Wav(avant.chemin) : null;
    prevus.forEach((p, i) => {
      let rang = 0;
      const trouve = avant?.morceaux.find((m) => { if (m.cle === p.cle) return true; rang += m.n; return false; });
      if (!trouve || !ancien) { aDire.push(i); return; }
      hz = ancien.hz;
      prises[i] = {
        audio: ancien.secondes(trouve.de, trouve.a), graine: trouve.graine,
        mots: avant!.mots.slice(rang, rang + trouve.n).map((m) => ({ texte: m.texte, debut: m.debut - trouve.de, fin: m.fin - trouve.de })),
      };
    });
    const repris = prevus.length - aDire.length;

    const generer = async (lesquels: number[], essai: number): Promise<Prise[]> => {
      if (!lesquels.length) return [];
      const morceaux = lesquels.map((i) => {
        const p = prevus[i]!;
        return { ...p.choix, ...(p.style ? { style: p.style } : {}), texte: p.paires.map((x) => x[1]).join(' '), paires: p.paires, graine: p.graine + essai * 10_000, sortie: join(dossier, `${i}-${essai}.wav`) };
      });
      const r = await moteur.synthetiser({ langue: dite, modeleCalage: lireConfig().modeles.calage, morceaux });
      hz = r.frequence;
      const rendues: Prise[] = [];
      for (const [k, m] of morceaux.entries()) {
        const son = new Wav(m.sortie);
        const audio = await etirer(son.lire(0, son.echantillons), r.frequence, vitesse, dossier);
        const mots = eclater(r.morceaux[k]!.mots).map((x) => ({ texte: x.texte, debut: x.debut / vitesse, fin: x.fin / vitesse }));
        rendues.push({ audio, mots, graine: m.graine });
      }
      return rendues;
    };

    const monter = () => {
      const bouts: Bout[] = prevus.map((p, i) => ({
        audio: prises[i]!.audio, pause: p.pause, exact: p.exact,
        mots: prises[i]!.mots.map((m) => ({ ...m, ...(p.locuteur ? { locuteur: p.locuteur } : {}) })),
      }));
      const monte = assembler(bouts, hz, silenceAvant);
      ecrireWavMono(chemin, monte.audio, hz);
      return monte;
    };

    const avertissements: string[] = [];
    try {
      (await generer(aDire, 0)).forEach((prise, k) => { prises[aDire[k]!] = prise; });
      let monte = monter();
      if (controle) {
        const ecouterPerdus = async () => {
          const entendu = await moteur.entendre(chemin, dite);
          // La transcription écrit tantôt comme le texte (« GitHub »), tantôt comme on l'a dit : à chaque morceau sa
          // lecture la plus favorable. Le « https:// » d'une adresse ne se dit pas.
          const [a, b] = [prevus.map((p) => p.texte.replace(/https?:\/\//g, '')), prevus.map((p) => p.paires.map((x) => x[1]).join(' '))].map((v) => motsPerdus(v, entendu)) as [ReturnType<typeof motsPerdus>, ReturnType<typeof motsPerdus>];
          return prevus.flatMap((_, i) => {
            const [x, y] = [a, b].map((l) => l.filter((p) => p.morceau === i)) as [typeof a, typeof b];
            return y.length < x.length ? y : x;
          });
        };
        try {
          let perdus = await ecouterPerdus();
          for (let essai = 1; essai <= 2 && perdus.length; essai++) {
            const rates = [...new Set(perdus.map((p) => p.morceau))];
            dire(`mots non entendus (${perdus.map((p) => p.mot).join(', ')}) : nouvel essai ${essai}/2`);
            const gardees = rates.map((i) => prises[i]!);
            (await generer(rates, essai)).forEach((prise, k) => { prises[rates[k]!] = prise; });
            monte = monter();
            const apres = await ecouterPerdus();
            // Un essai qui n'arrange rien est défait, morceau par morceau.
            const pires = rates.filter((i) => apres.filter((p) => p.morceau === i).length >= perdus.filter((p) => p.morceau === i).length);
            pires.forEach((i) => { prises[i] = gardees[rates.indexOf(i)]!; });
            if (pires.length) monte = monter();
            perdus = [...apres.filter((p) => !pires.includes(p.morceau)), ...perdus.filter((p) => pires.includes(p.morceau))];
          }
          for (const i of new Set(perdus.map((p) => p.morceau))) {
            avertissements.push(`mots non entendus à la retranscription vers ${monte.places[i]!.de.toFixed(1)} s : ${perdus.filter((p) => p.morceau === i).map((p) => p.mot).join(', ')}. À écouter : faute de la transcription, ou mot avalé`);
          }
        } catch (e) {
          avertissements.push(`contrôle à l'écoute impossible : ${messageDe(e)}`);
        }
      }

      const duree = Math.round((monte.audio.length / hz) * 1000) / 1000;
      const texte = repliques.map((r) => sansPauses(r.texte)).join(' ');
      const saisi = repliques.map((r) => r.texte).join(' ');
      const unes = [...new Set(prevus.map((p) => p.choix.voix))], modeles = [...new Set(prevus.map((p) => p.choix.modele))];
      ecrireFiche(chemin, {
        fichier: relatif, outil: 'voix', cree: new Date().toISOString(), duree, graine: base, texte, langue: dite, mots: monte.mots,
        demande: {
          texte, voix: unes.join('+'), langue: dite, ...(!dialogue && repliques[0]!.style ? { style: repliques[0]!.style } : {}), graine: base, modele: modeles.join('+'),
          ...(vitesse !== 1 ? { debit: vitesse } : {}), ...(saisi !== texte ? { saisi } : {}), ...(dialogue ? { repliques } : {}),
        },
        morceaux: prevus.map((p, i) => ({ cle: p.cle, texte: p.texte, de: monte.places[i]!.de, a: monte.places[i]!.a, n: monte.places[i]!.n, graine: prises[i]!.graine })),
        ...(avertissements.length ? { avertissements } : {}),
      });
      for (const a of avertissements) dire(a);
      const tours = dialogue ? repliques.map((r, k) => {
        const siens = prevus.flatMap((p, i) => (p.replique === k ? [monte.places[i]!] : []));
        return { locuteur: r.locuteur ?? r.voix.toLowerCase(), debut: Math.round((siens[0]?.de ?? 0) * 1000) / 1000, fin: Math.round((siens.at(-1)?.a ?? 0) * 1000) / 1000 };
      }) : null;
      return {
        source: relatif, chemin, duree, ...(avertissements.length ? { avertissements } : {}),
        ...(reprendre ? { reprise: { repris, redits: aDire.length } } : {}), ...(tours ? { repliques: tours } : {}),
      };
    } catch (e) { rmSync(chemin, { force: true }); throw e; }
  }));
}

export async function genererVoix(
  nom: string,
  { texte, voix, style, ...options }: OptionsVoix & { texte: string; voix?: string; style?: string },
  moteur: Moteur = MOTEUR,
): Promise<VoixDite> {
  if (!/[\p{L}\p{N}]/u.test(sansPauses(texte))) throw new ErreurRude('Texte vide : rien à dire');
  // Une reprise garde la voix et la consigne de la prise, sauf demande contraire.
  const avant = options.reprendre ? priseAvant(nom, options.reprendre).fiche.demande : null;
  const langue = options.langue ?? (typeof avant?.langue === 'string' ? avant.langue : lireProjet(nom).langue);
  const garde = (cle: string) => (typeof avant?.[cle] === 'string' ? (avant[cle] as string) : undefined);
  const choisie = voix ?? garde('voix') ?? choisirVoix({ langue }).voix;
  const consigne = style ?? garde('style');
  return prononcer(nom, [{ voix: choisie, texte, ...(consigne ? { style: consigne } : {}) }], { ...options, langue }, moteur);
}

export async function genererDialogue(
  nom: string,
  { texte, ...options }: OptionsVoix & { /** Fichier .json ou .txt des répliques. */ texte: string; enchainement?: number },
  moteur: Moteur = MOTEUR,
): Promise<VoixDite> {
  const chemin = resolve(texte);
  if (!existsSync(chemin)) throw new ErreurRude(`Dialogue introuvable : ${texte}`, '--texte attend un fichier : « claire: Bonjour. » une réplique par ligne, ou du JSON.');
  return prononcer(nom, lireDialogue(readFileSync(chemin, 'utf8')), { ...options, dialogue: true }, moteur);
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

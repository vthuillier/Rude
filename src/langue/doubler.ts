// Doublage : une copie du projet où les voix sont redites dans une autre langue, chacune recalée dans son créneau.
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { choisirVoix, genererVoix } from '../generation/son.ts';
import { avecDossier, enveloppe, extraireWav, PAS } from '../montage/commun.ts';
import { dupliquer } from '../noyau/chronologie.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire } from '../noyau/processus.ts';
import { cheminMedia, dossierDe, dureeProjet, ecrireJson, ecrireProjet, lireFiche, lireProjet, lireSousTitres } from '../noyau/projet.ts';
import type { Mot, PisteSon, Projet, Segment } from '../noyau/types.ts';
import { placer } from './index.ts';
import { traduireParOllama } from './ollama.ts';
import { avecMots, ranger, repartir } from './segments.ts';

/** Au-delà, l'accélération s'entend : mieux vaut un texte plus court. */
export const VITESSE_MAX = 1.15;
/** Une voix traduite peut finir un peu après l'originale, s'il y a la place. */
const RALLONGE = 1.5;
const MARGE = 0.08;

const ms = (t: number) => Math.round(t * 1000) / 1000;

/** Segments d'une même phrase : dits d'un seul souffle, sinon l'intonation retombe au milieu. */
export function repliques(segments: Segment[]): number[][] {
  const groupes: number[][] = [];
  segments.forEach((s, i) => {
    const avant = segments[i - 1], groupe = groupes.at(-1);
    if (avant && groupe && !/[.!?…]["»”')\]]*$/.test(avant.texte) && s.debut - avant.fin <= 0.3 && s.fin - segments[groupe[0]!]!.debut <= 15) groupe.push(i);
    else groupes.push([i]);
  });
  return groupes;
}

/** Début et fin de la parole dans un fichier : le silence autour ne doit pas manger le créneau. */
async function bornes(chemin: string): Promise<{ de: number; a: number }> {
  return avecDossier(async (dossier) => {
    const env = enveloppe(await extraireWav(chemin, join(dossier, 'voix.wav'), 16000));
    const seuil = Math.max(-55, env.reduce((m, v) => Math.max(m, v), -100) - 35);
    const premier = env.findIndex((v) => v > seuil), dernier = env.findLastIndex((v) => v > seuil);
    if (premier < 0) throw new ErreurRude(`Voix muette : ${chemin}`, 'Supprimez ce fichier et relancez.');
    return { de: ms(Math.max(0, premier * PAS - 0.03)), a: ms(Math.min(env.length, dernier + 1) * PAS + 0.08) };
  });
}

export async function doubler(
  nom: string,
  { vers, textes, voix, projet: cible = `${nom}-${vers.toLowerCase()}` }: { vers: string; textes?: string[]; voix?: string; projet?: string },
  generer: typeof genererVoix = genererVoix,
) {
  if (!/^[a-z]{2,3}$/.test(vers)) throw new ErreurRude(`Code de langue invalide : ${vers}`, 'Exemples : en, es, de.');
  const origine = lireProjet(nom);
  if (vers === origine.langue) throw new ErreurRude(`Le projet est déjà en « ${vers} »`);
  const choisie = choisirVoix({ ...(voix ? { voix } : {}), langue: vers }).voix;
  const fichierSt = cheminMedia(nom, origine.sousTitres?.fichier ?? `soustitres/${origine.langue}.json`);
  if (!existsSync(fichierSt)) throw new ErreurRude('Pas de sous-titres : ils donnent les répliques à doubler et leurs créneaux', `rude soustitrer ${nom}`);
  const { segments } = lireSousTitres(fichierSt);
  if (!segments.length) throw new ErreurRude('Les sous-titres sont vides : rien à doubler');
  if (textes && (textes.length !== segments.length || textes.some((t) => typeof t !== 'string' || !/[\p{L}\p{N}]/u.test(t)))) {
    throw new ErreurRude(`Il faut ${segments.length} textes non vides, un par segment (reçus : ${textes.length})`, `Segments : ${JSON.stringify(segments.map((s) => s.texte))}`);
  }
  const traduits = textes ?? (await traduireParOllama(segments.map((s) => s.texte), origine.langue, vers));

  // La copie d'un doublage précédent est reprise : seules les répliques changées sont redites, et ce qu'on y a
  // retouché (textes traduits à la main) reste.
  const dossier = dossierDe(cible), marque = join(dossier, 'doublage.json');
  const reprise = existsSync(dossier);
  if (reprise) {
    const lu = existsSync(marque) ? (JSON.parse(readFileSync(marque, 'utf8')) as { source: string; langue: string }) : null;
    if (lu?.source !== nom || lu.langue !== vers) throw new ErreurRude(`Le projet « ${cible} » existe déjà et n'est pas un doublage de « ${nom} » en ${vers}`, 'Choisissez un autre nom avec --nom.');
    for (const d of ['medias', 'analyses']) {
      if (existsSync(join(dossierDe(nom), d))) cpSync(join(dossierDe(nom), d), join(dossier, d), { recursive: true, force: false, preserveTimestamps: true });
    }
  } else {
    dupliquer(nom, { vers: cible });
    ecrireJson(marque, { source: nom, langue: vers });
  }

  // Ce qui parle dans l'original : ses réglages passent à la voix qui le remplace.
  const anciennes = origine.sons.filter((s) => s.role === 'voix');
  const parlants = origine.calques.filter((c) => c.type === 'video' && c.parle && c.gain !== undefined);
  const reglages = (t: number): Partial<PisteSon> => {
    const p = anciennes.findLast((s) => s.debut <= t + 0.05) ?? anciennes[0];
    return { ...(p?.gain !== undefined ? { gain: p.gain } : {}), ...(p?.panoramique !== undefined ? { panoramique: p.panoramique } : {}), ...(p?.filtre ? { filtre: p.filtre } : {}) };
  };

  const groupes = repliques(segments);
  const fin = dureeProjet(origine);
  const pistes: PisteSon[] = [], nouveaux: Segment[] = [], lignes = [];
  for (const [k, groupe] of groupes.entries()) {
    const premier = segments[groupe[0]!]!, dernier = segments[groupe.at(-1)!]!;
    const suivant = groupes[k + 1] ? segments[groupes[k + 1]![0]!]!.debut - MARGE : fin;
    const creneau = ms(Math.max(0.3, Math.min(suivant, dernier.fin + RALLONGE, fin) - premier.debut));
    const texte = groupe.map((i) => traduits[i]!.trim()).join(' ');

    const numero = String(k + 1).padStart(2, '0'), base = `doublage-${vers}-${numero}`;
    let source = '';
    for (let n = 1, f = `medias/${base}.wav`; existsSync(join(dossier, f)); f = `medias/${base}-${++n}.wav`) {
      const fiche = lireFiche(join(dossier, f));
      if (fiche?.texte === texte && fiche.demande.voix === choisie && fiche.langue === vers) { source = f; break; }
    }
    if (!source) {
      dire(`réplique ${k + 1}/${groupes.length}`);
      source = (await generer(cible, { texte, voix: choisie, langue: vers, fichier: base })).source;
    }
    const chemin = cheminMedia(cible, source);
    const { de, a } = await bornes(chemin);
    const dit = ms(a - de);
    const besoin = dit / creneau;
    const vitesse = Math.ceil(Math.min(VITESSE_MAX, Math.max(1, besoin)) * 1000) / 1000;
    const piste: PisteSon = {
      id: `voix-${vers}-${numero}`, role: 'voix', source, debut: premier.debut, ...(de ? { depart: de } : {}),
      duree: ms(dit / vitesse), ...(vitesse > 1 ? { vitesse } : {}), ...reglages(premier.debut),
    };
    pistes.push(piste);

    // Sous-titres : les instants des mots de la voix, répartis entre les segments selon leur nombre de mots.
    const mots = placer((lireFiche(chemin)?.mots ?? []) as Mot[], { debut: piste.debut, depart: de, duree: piste.duree!, vitesse });
    const comptes = groupe.map((i) => repartir(traduits[i]!, 0, 1).mots.map((m) => m.texte));
    if (mots.length === comptes.flat().length) {
      let p = 0;
      for (const c of comptes) {
        const siens = c.map((ecrit, i) => ({ ...mots[p + i]!, texte: ecrit }));
        p += c.length;
        nouveaux.push({ texte: siens.map((m) => m.texte).join(' '), debut: siens[0]!.debut, fin: siens.at(-1)!.fin, mots: siens });
      }
    } else {
      const total = groupe.reduce((s, i) => s + traduits[i]!.length, 0);
      let t = piste.debut;
      for (const i of groupe) {
        const d = (piste.duree! * traduits[i]!.length) / total;
        nouveaux.push(repartir(traduits[i]!, ms(t), ms(t + d)));
        t += d;
      }
    }

    const rang = groupe.length > 1 ? `${groupe[0]! + 1}-${groupe.at(-1)! + 1}` : `${groupe[0]! + 1}`;
    const tient = besoin <= VITESSE_MAX + 1e-6;
    const vise = Math.floor((texte.length * creneau * VITESSE_MAX) / dit);
    lignes.push({
      segments: rang, t: ms(premier.debut), texte, source, creneau, dit, vitesse, ok: tient,
      ...(tient ? {} : { conseil: `trop long pour son créneau de ${creneau} s : raccourcir le texte à ${vise} caractères au plus (${texte.length} actuellement), puis relancer` }),
    });
  }

  const avertissements: string[] = [];
  const longues = lignes.filter((l) => !l.ok);
  if (longues.length) avertissements.push(`${longues.length} réplique(s) débordent (segments ${longues.map((l) => l.segments).join(', ')}) : des voix peuvent se chevaucher, raccourcissez ces textes et relancez`);

  const base = reprise ? lireProjet(cible) : origine;
  const retirees = new Set(base.sons.filter((s) => s.role === 'voix').map((s) => s.id));
  let ecouteursChanges = false;
  const muets = new Set(parlants.map((c) => c.id));
  const calques = base.calques.map((c) => {
    if (c.type === 'video' && muets.has(c.id)) {
      const { gain: _g, parle: _p, sonCles: _c, sonFiltre: _f, ...muet } = c;
      return muet;
    }
    if (c.type === 'code' && c.son && retirees.has(c.son)) { ecouteursChanges = true; return { ...c, son: pistes[0]!.id }; }
    return c;
  });
  if (parlants.length) avertissements.push('le son des vidéos où l’on parle est coupé en entier (ambiance comprise), et les lèvres ne suivent pas la nouvelle langue');
  if (ecouteursChanges) avertissements.push(`des calques « code » écoutaient une voix retirée : ils écoutent ${pistes[0]!.id}, lancez rude rythme sur sa source`);
  const dits = new Set(origine.calques.flatMap((c) => (c.type === 'texte' ? [`${c.id} ${c.texte}`] : [])));
  const textuels = calques.filter((c) => c.type === 'texte' && dits.has(`${c.id} ${c.texte}`)).map((c) => c.id);
  if (textuels.length) avertissements.push(`textes à l'écran restés en ${origine.langue}, à traduire dans ${cible}/projet.json : ${textuels.join(', ')}`);
  if (calques.some((c) => c.type === 'code')) avertissements.push(`les calques « code » gardent leurs textes et leurs quand('mot') en ${origine.langue} : à adapter`);

  const sousTitres = `soustitres/${vers}.json`;
  mkdirSync(join(dossier, 'soustitres'), { recursive: true });
  ecrireJson(join(dossier, sousTitres), { langue: vers, segments: ranger(avecMots(nouveaux)) });
  const copie: Projet = {
    ...base, nom: cible, langue: vers, calques,
    sons: [...base.sons.filter((s) => !retirees.has(s.id)), ...pistes],
    sousTitres: { ...base.sousTitres, fichier: sousTitres },
  };
  ecrireProjet(copie);
  for (const a of avertissements) dire(a);
  return {
    projet: cible, dossier: resolve(dossier), langue: vers, voix: choisie, ok: !longues.length, sousTitres, repliques: lignes,
    ...(avertissements.length ? { avertissements } : {}),
    aVerifier: `rude analyser ${cible} --source <source de chaque réplique> (ecartsTexte), puis écouter`,
  };
}

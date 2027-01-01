// Tout ce qu'on peut savoir d'un rush avant de le monter : analyses/<média>.json et .txt.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer } from '../noyau/processus.ts';
import { cheminMedia, dossierDe, ecrireFiche, ecrireJson, lireFiche, lireProjet } from '../noyau/projet.ts';
import type { Analyse, Etalonnage, Fiche, Mot } from '../noyau/types.ts';
import { decouper, ranger } from '../langue/segments.ts';
import { avecDossier, enveloppe, extraireWav, ms, nomSimple, ouvrirMedia, PAS, sousDossier, Wav } from './commun.ts';
import { ausculter } from './importer.ts';
import { blocs, ecouterRush, type Intervalle } from './paroles.ts';
import { niveaux, silences, voyellesTenues, type Niveaux } from './signal.ts';
import { formeEntendue, lireLexique } from '../generation/voix.ts';
import { ecartsTexte, estTic, hesitationsDuTexte, phrases, type EcartsTexte, type Hesitation } from './texte.ts';

/** Volume perçu (LUFS) et crête vraie (dBTP) de la source. */
async function mesurerVolume(source: string) {
  const { erreurs } = await lancer('ffmpeg', ['-hide_banner', '-nostdin', '-i', source, '-map', '0:a:0', '-vn', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']);
  const resume = erreurs.slice(erreurs.lastIndexOf('Summary:'));
  const lire = (motif: RegExp) => { const v = Number(motif.exec(resume)?.[1]); return Number.isFinite(v) ? v : -100; };
  return { volume: lire(/I:\s+(-?[\d.]+) LUFS/), crete: lire(/Peak:\s+(-?[\d.]+) dBFS/) };
}

/** Une image par seconde pour les couleurs, toutes pour les changements de plan. */
async function mesurerImage(source: string, travail: string) {
  const plans = join(travail, 'plans.txt'), stats = join(travail, 'stats.txt');
  await ffmpeg([
    '-hwaccel', 'videotoolbox', '-i', source, '-an',
    '-filter_complex', `[0:v]scale=320:-2,format=yuv420p,split[a][b];[a]scdet=threshold=12,metadata=mode=print:key=lavfi.scd.time:file=${plans}[c];[b]fps=1,signalstats,metadata=mode=print:file=${stats}[d]`,
    '-map', '[c]', '-f', 'null', '-', '-map', '[d]', '-f', 'null', '-',
  ]);
  const lus = readFileSync(stats, 'utf8');
  const moyenne = (cle: string) => {
    const v = [...lus.matchAll(new RegExp(`signalstats\\.${cle}=([\\d.]+)`, 'g'))].map((m) => Number(m[1]));
    return v.reduce((s, x) => s + x, 0) / Math.max(1, v.length);
  };
  const luminosite = ms(Math.max(0, Math.min(1, (moyenne('YAVG') - 16) / 219)));
  const contraste = ms(Math.min(1, (moyenne('YHIGH') - moyenne('YLOW')) / 219));
  const saturation = ms(Math.min(1, moyenne('SATAVG') / 112));
  return {
    plans: [...readFileSync(plans, 'utf8').matchAll(/lavfi\.scd\.time=([\d.]+)/g)].map((m) => ms(Number(m[1]))),
    image: { luminosite, contraste, saturation, etalonnageConseille: etalonnage(luminosite, contraste, saturation) },
  };
}

/** Corrections prudentes : au plus 0,2, et seulement quand l'image s'écarte franchement de la normale. */
function etalonnage(luminosite: number, contraste: number, saturation: number): Etalonnage {
  const e: Etalonnage = {};
  const borne = (v: number) => Math.round(Math.max(-0.2, Math.min(0.2, v)) * 100) / 100;
  if (luminosite < 0.32) e.exposition = borne((0.38 - luminosite) * 0.8);
  if (luminosite > 0.68) e.exposition = borne((0.62 - luminosite) * 0.8);
  if (contraste < 0.45 && contraste > 0.02) e.contraste = borne((0.5 - contraste) * 0.5);
  if (saturation < 0.1 && saturation > 0.02) e.saturation = borne((0.15 - saturation) * 1.5);
  if (saturation > 0.45) e.saturation = borne((0.4 - saturation) * 0.5);
  return e;
}

async function chercherVisages(chemin: string): Promise<Analyse['visages']> {
  // Module écrit à part : son absence ou son échec ne doit pas empêcher l'analyse.
  const module = './visages.ts';
  try {
    const { visages } = (await import(module)) as { visages: (c: string) => Promise<Analyse['visages']> };
    return await visages(chemin);
  } catch (e) {
    dire(`recherche des visages impossible : ${messageDe(e).slice(0, 200)}`);
    return [];
  }
}

/** « euh » que whisper a effacés : voyelle tenue hors des mots, ou collée au bord d'un mot trop long. */
export function euhCaches(wav: Wav, env: Float32Array, n: Niveaux, mots: Mot[]): { trouves: Hesitation[]; mots: Mot[] } {
  const trouves: Hesitation[] = [];
  const euh = (i: Intervalle, colle: boolean) => trouves.push({ debut: i.debut, fin: i.fin, texte: colle ? 'euh ? (collé à un mot)' : 'euh ?', genre: 'tic' });
  const rendus = mots.map((m) => ({ ...m }));
  const bords = [{ fin: 0 }, ...rendus, { debut: wav.duree }] as { debut: number; fin: number }[];
  for (let i = 0; i < bords.length - 1; i++) {
    const de = bords[i]!.fin, a = bords[i + 1]!.debut;
    if (a - de >= 0.2) for (const v of voyellesTenues(wav, env, n, de + 0.02, a - 0.02, 0.2)) euh(v, false);
  }
  for (const m of rendus) {
    const attendu = 0.22 + 0.075 * m.texte.replace(/[^\p{L}\p{N}]/gu, '').length;
    if (estTic(m.texte) || m.fin - m.debut < attendu + 0.25) continue;
    // Le calage a gonflé ce mot : on cherche une voyelle tenue séparée du reste par un creux.
    for (const v of voyellesTenues(wav, env, n, m.debut, m.fin, 0.25)) {
      const creux = (t: number) => {
        let min = 0;
        for (let k = Math.round((t - 0.06) / PAS); k <= Math.round((t + 0.06) / PAS); k++) min = Math.min(min || 0, env[k] ?? -100);
        return min;
      };
      const niveau = env.subarray(Math.round(v.debut / PAS), Math.round(v.fin / PAS)).reduce((s, x, _i, t) => s + x / t.length, 0);
      if (v.debut - m.debut < 0.08 && m.fin - v.fin > 0.15 && creux(v.fin) < niveau - 9) { euh(v, false); m.debut = v.fin; }
      else if (m.fin - v.fin < 0.08 && v.debut - m.debut > 0.15 && creux(v.debut) < niveau - 9) { euh(v, false); m.fin = v.debut; }
      else if (v.fin - v.debut > 0.4) euh(v, true);
      break;
    }
  }
  return { trouves, mots: rendus };
}

/** Temps d'un mot qui déborde dans un silence : ramené au son. */
function resserrer(mots: Mot[], muets: Intervalle[]): Mot[] {
  return mots.map((m) => {
    let { debut, fin } = m;
    for (const s of muets) {
      if (s.debut <= debut && s.fin > debut && s.fin < fin - 0.05) debut = s.fin;
      if (s.debut > debut + 0.05 && s.debut < fin && s.fin >= fin) fin = s.debut;
    }
    return { texte: m.texte, debut: ms(debut), fin: ms(fin) };
  });
}

export const horodatage = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;

const GENRES: Record<Hesitation['genre'], string> = { tic: 'tic', 'faux-depart': 'faux départ', reprise: 'redite', 'a-verifier': 'répétition à vérifier' };

/** Ce que Claude lit : les passages numérotés, les silences, les hésitations, les conseils. */
function lisible(a: Analyse, mots: Mot[]): string {
  const l = [`Analyse de ${a.source} — ${horodatage(a.duree)}${a.langue ? `, langue : ${a.langue}` : ''}`];
  if (a.son) l.push(`Son : volume ${a.son.volume} LUFS, crête ${a.son.crete} dBTP, bruit de fond ${a.son.bruit} dBFS`);
  if (a.image) l.push(`Image : luminosité ${a.image.luminosite}, contraste ${a.image.contraste}, saturation ${a.image.saturation} ; étalonnage conseillé ${JSON.stringify(a.image.etalonnageConseille)}`);
  const groupes = phrases(mots);
  l.push('', `PASSAGES (${groupes.length})`);
  let avant = 0;
  groupes.forEach((g, i) => {
    const debut = g[0]!.debut, fin = g.at(-1)!.fin;
    if (debut - avant >= 0.8) l.push(`      … silence ${(debut - avant).toFixed(1)} s`);
    const notes = a.hesitations.filter((h) => h.debut < fin + 0.05 && h.fin > debut - 0.05).map((h) => `${GENRES[h.genre]} « ${h.texte} » ${horodatage(h.debut)}`);
    l.push(`[${i + 1}] ${horodatage(debut)} → ${horodatage(fin)}  ${g.map((m) => m.texte).join(' ')}${notes.length ? `\n      ! ${notes.join(' ; ')}` : ''}`);
    avant = fin;
  });
  if (!groupes.length) l.push('(aucune parole détectée)');
  const longs = a.silences.filter((s) => s.fin - s.debut >= 0.8);
  if (longs.length) l.push('', `SILENCES DE PLUS DE 0,8 s : ${longs.map((s) => `${horodatage(s.debut)} (${(s.fin - s.debut).toFixed(1)} s)`).join(', ')}`);
  if (a.hesitations.length) {
    l.push('', `HÉSITATIONS (${a.hesitations.length}) — « euh » écrit : sûr ; « euh ? » : deviné au son, à vérifier`);
    for (const h of a.hesitations) l.push(`  ${horodatage(h.debut)} → ${horodatage(h.fin)}  ${GENRES[h.genre]} : ${h.texte}`);
  }
  if (a.plans.length) l.push('', `CHANGEMENTS DE PLAN : ${a.plans.map(horodatage).join(', ')}`);
  l.push('', 'CONSEILS', ...a.conseils.map((c) => `- ${c}`));
  return l.join('\n') + '\n';
}

/** La fiche de la voix générée d'où vient ce son, débruitée ou non. */
function voixGeneree(nom: string, fiche: Fiche | null): Fiche | null {
  if (fiche?.outil !== 'nettoyer' || typeof fiche.demande.source !== 'string') return fiche?.outil === 'voix' ? fiche : null;
  return voixGeneree(nom, lireFiche(cheminMedia(nom, fiche.demande.source)));
}

export async function analyser(nom: string, { source, langue, contexte }: { source: string; langue?: string; contexte?: string }): Promise<{ analyse: string; texte: string; resume: Record<string, unknown>; ecartsTexte?: EcartsTexte }> {
  const depart = performance.now();
  const projet = lireProjet(nom);
  const media = ouvrirMedia(nom, source);
  // Sa fiche a le texte exact et le calage qui va avec : on la vérifie, on ne la réécrit jamais.
  const voix = voixGeneree(nom, media.fiche);
  const voulu = voix ? String(voix.demande.texte ?? voix.texte ?? '') : '';
  const sonde = await ausculter(media.chemin);
  const image = !!sonde.video && !sonde.video.codec_name?.match(/png|mjpeg/);
  if (!image && !sonde.audio) throw new ErreurRude(`Rien à analyser dans ${source} : ni son ni vidéo`);

  const analyse: Analyse = { source: media.relatif, duree: ms(sonde.duree), segments: [], silences: [], hesitations: [], plans: [], visages: [], conseils: [] };
  let mots: Mot[] = [];
  await avecDossier(async (travail) => {
    if (sonde.audio) {
      dire('analyse du son');
      const wav = await extraireWav(media.chemin, join(travail, 'son16.wav'), 16000, ['highpass=f=60']);
      const env = enveloppe(wav);
      const n = niveaux(env);
      analyse.silences = silences(env, n);
      analyse.son = { ...(await mesurerVolume(media.chemin)), bruit: ms(n.bruit) };
      const passages = blocs(silences(env, n, 0.3), env, wav.duree);
      // Un son quasi muet ne s'envoie pas à whisper : il y inventerait des phrases.
      if (passages.length && n.parole > -60) {
        const entendu = await ecouterRush(wav, passages, travail, { langue: langue ?? voix?.langue, contexte });
        const caches = euhCaches(wav, env, n, resserrer(entendu.mots, analyse.silences));
        mots = caches.mots;
        if (mots.length) analyse.langue = entendu.langue;
        analyse.hesitations = [...hesitationsDuTexte(mots), ...(mots.length ? caches.trouves : [])].sort((a, b) => a.debut - b.debut);
      }
    }
    if (image) {
      dire('analyse de l’image');
      Object.assign(analyse, await mesurerImage(media.chemin, travail));
      dire('recherche des visages');
      analyse.visages = await chercherVisages(media.chemin);
    }
  });
  analyse.segments = ranger(decouper(mots));

  const entendu = mots.map((m) => m.texte).join(' ');
  const ecarts = voix ? ecartsTexte(formeEntendue(voulu, entendu, lireLexique(nom), analyse.langue ?? projet.langue), entendu) : undefined;
  const c = analyse.conseils;
  const nb = (g: Hesitation['genre']) => analyse.hesitations.filter((h) => h.genre === g).length;
  if (!sonde.audio) c.push('Aucun son : prévoir une voix off ou de la musique.');
  else if (!mots.length) c.push('Aucune parole reconnue : monter à l’image.');
  if (ecarts) {
    const liste = [
      ...ecarts.changes.map((e) => `« ${e.voulu} » entendu « ${e.entendu} »`),
      ...ecarts.manquants.map((m) => `« ${m} » manque`), ...ecarts.ajoutes.map((m) => `« ${m} » en trop`),
    ];
    c.push(liste.length
      ? `Voix générée, écarts avec le texte voulu : ${liste.join(', ')}. Souvent une faute de la transcription ; écouter, et régénérer si la voix dit vraiment autre chose.`
      : 'Voix générée : les paroles entendues sont celles du texte.');
  }
  if (!voix && nb('reprise') + nb('faux-depart')) c.push(`${nb('reprise') + nb('faux-depart')} prise(s) ratée(s) ou redite(s) : garder la dernière prise (vérifier qu’elle est complète).`);
  if (!voix && nb('a-verifier')) c.push(`${nb('a-verifier')} répétition(s) peut-être voulue(s) : laissée(s) par derusher, à relire.`);
  if (nb('tic')) c.push(`${nb('tic')} hésitation(s) : les couper sauf si elles donnent du naturel.`);
  if (analyse.son && sonde.audio) {
    if (analyse.son.volume < -28) c.push(`Son faible (${analyse.son.volume} LUFS) : le rendu remonte le niveau, mais le bruit avec ; nettoyer d’abord.`);
    if (analyse.son.crete > -0.5) c.push('Son saturé par endroits : la distorsion restera audible.');
    if (mots.length && analyse.son.bruit > -55) c.push(`Bruit de fond audible (${Math.round(analyse.son.bruit)} dBFS) : rude nettoyer <projet> --source ${media.relatif}`);
  }
  if (analyse.image && analyse.image.luminosite < 0.25) c.push('Image sombre : appliquer l’étalonnage conseillé et regarder un aperçu.');
  if (image && sonde.video) {
    const couche = sonde.video.width! >= sonde.video.height!, veut = projet.format.largeur >= projet.format.hauteur;
    if (couche !== veut) c.push(`Image ${couche ? 'horizontale' : 'verticale'} pour un projet ${veut ? 'horizontal' : 'vertical'} : assembler avec suivi du visage et vérifier le recadrage.`);
  }
  if (voix) c.push(`Ensuite : la poser dans « sons » (role « voix »), caler les plans sur les mots de ${media.relatif}.json, puis rude soustitrer ${nom}. Rien à dérusher.`);
  else if (mots.length) c.push(`Ensuite : rude derusher <projet> --source ${media.relatif}`);

  const dossier = sousDossier(nom, 'analyses');
  const base = join(dossier, nomSimple(media.chemin));
  ecrireJson(`${base}.json`, analyse);
  writeFileSync(`${base}.txt`, lisible(analyse, mots));
  // `rude soustitrer` se sert du calage posé dans la fiche.
  if (media.fiche && !voix) ecrireFiche(media.chemin, { ...media.fiche, mots, texte: mots.map((m) => m.texte).join(' '), ...(analyse.langue ? { langue: analyse.langue } : {}) });
  return {
    analyse: relative(dossierDe(nom), `${base}.json`),
    ...(ecarts ? { ecartsTexte: ecarts } : {}),
    texte: relative(dossierDe(nom), `${base}.txt`),
    resume: {
      duree: analyse.duree, langue: analyse.langue, mots: mots.length, passages: phrases(mots).length, silences: analyse.silences.length,
      tics: nb('tic'), fauxDeparts: nb('faux-depart'), reprises: nb('reprise'), plans: analyse.plans.length, visages: analyse.visages.length,
      secondesDeCalcul: Math.round((performance.now() - depart) / 100) / 10,
    },
  };
}

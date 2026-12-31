// Voir et mesurer un son avant de le monter : forme d'onde graduée, volume, bruit, silences.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { ErreurRude } from '../noyau/erreurs.ts';
import { lancer } from '../noyau/processus.ts';
import { dossierDe, lireFiche } from '../noyau/projet.ts';
import type { Analyse, Mot, Rythme } from '../noyau/types.ts';
import { chargerPolices, fonte } from '../rendu/polices.ts';
import { ausculter } from './importer.ts';
import { avecDossier, enveloppe, extraireWav, ms, nomSimple, ouvrirMedia, sousDossier } from './commun.ts';
import { lireRythme } from './rythme.ts';
import { niveaux, silences } from './signal.ts';

async function ouvrirSon(nom: string, source: string) {
  const media = ouvrirMedia(nom, source);
  if (!(await ausculter(media.chemin)).audio) throw new ErreurRude(`Aucune piste audio dans « ${source} »`, 'Donnez un son, ou une vidéo qui en a un.');
  return media;
}

/** Les mots connus : la fiche (voix, rush analysé), sinon l'analyse. */
function motsDe(nom: string, chemin: string): Mot[] {
  const fiche = lireFiche(chemin)?.mots;
  if (fiche?.length) return fiche;
  const analyse = join(dossierDe(nom), 'analyses', `${nomSimple(chemin)}.json`);
  return existsSync(analyse) ? (JSON.parse(readFileSync(analyse, 'utf8')) as Analyse).segments.flatMap((s) => s.mots) : [];
}

function tempsDe(nom: string, source: string): Rythme['temps'] {
  try { return lireRythme(nom, source).temps; } catch (e) {
    if (e instanceof ErreurRude) return [];
    throw e;
  }
}

const LARGEUR = 1800, MARGE = 20, ONDE = 300, HAUT = 70, RANGEE = 30, RANGEES = 4;

export async function ondes(nom: string, { source, de = 0, a }: { source: string; de?: number; a?: number }) {
  const media = await ouvrirSon(nom, source);
  return avecDossier(async (dossier) => {
    const wav = await extraireWav(media.chemin, join(dossier, 'son.wav'), 16000);
    const fin = Math.min(a ?? wav.duree, wav.duree);
    if (!(de >= 0 && fin - de >= 0.05)) throw new ErreurRude(`Extrait vide : de ${de} s à ${fin.toFixed(2)} s`, `Le son dure ${wav.duree.toFixed(2)} s.`);
    const mots = motsDe(nom, media.chemin).filter((m) => m.fin > de && m.debut < fin);
    const temps = tempsDe(nom, media.relatif).filter((t) => t >= de && t <= fin);
    chargerPolices();
    const bas = HAUT + ONDE;
    const toile = createCanvas(LARGEUR, bas + (mots.length ? RANGEES * RANGEE : 0) + MARGE);
    const c = toile.getContext('2d');
    c.fillStyle = '#16161c';
    c.fillRect(0, 0, toile.width, toile.height);
    const utile = LARGEUR - 2 * MARGE;
    const x = (t: number) => MARGE + ((t - de) / (fin - de)) * utile;

    // Graduation : le plus petit pas « rond » qui laisse de la place aux chiffres.
    const pas = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((p) => (p / (fin - de)) * utile >= 80) ?? 1200;
    const decimales = pas < 0.1 ? 2 : pas < 1 ? 1 : 0;
    c.font = fonte(500, 18);
    c.textAlign = 'center';
    for (let k = Math.ceil(de / pas - 1e-9); k * pas <= fin + 1e-9; k++) {
      const px = x(k * pas);
      c.fillStyle = '#3a3a46';
      c.fillRect(px, HAUT - 22, 1, ONDE + 22);
      c.fillStyle = '#c8c8d2';
      c.fillText(`${(k * pas).toFixed(decimales)} s`, Math.min(Math.max(px, 34), LARGEUR - 34), HAUT - 28);
    }
    c.textAlign = 'left';
    c.fillStyle = '#8b8b99';
    c.fillText(`${media.relatif}  ·  ${wav.duree.toFixed(2)} s${temps.length ? '  ·  traits orange : temps du rythme' : ''}`, MARGE, 22);

    // Une colonne par pixel : crêtes en clair, niveau moyen en plein.
    const milieu = HAUT + ONDE / 2, demi = ONDE / 2 - 4;
    c.fillStyle = '#2c2c36';
    c.fillRect(MARGE, milieu, utile, 1);
    let crete = 0;
    for (let i = 0; i < utile; i++) {
      const s = wav.secondes(de + (i / utile) * (fin - de), de + ((i + 1) / utile) * (fin - de) + 1 / wav.hz);
      let max = 0, somme = 0;
      for (const v of s) { max = Math.max(max, Math.abs(v)); somme += v * v; }
      crete = Math.max(crete, max);
      const eff = Math.sqrt(somme / Math.max(1, s.length));
      c.fillStyle = max > 0.985 ? '#ff4d4d' : '#3f7fa6';
      c.fillRect(MARGE + i, milieu - max * demi, 1, Math.max(1, 2 * max * demi));
      c.fillStyle = '#8fd3ff';
      c.fillRect(MARGE + i, milieu - eff * demi, 1, Math.max(1, 2 * eff * demi));
    }

    c.fillStyle = '#ffa63d';
    for (const t of temps) {
      c.globalAlpha = 0.75;
      c.fillRect(x(t) - 1, HAUT, 2, ONDE);
      c.globalAlpha = 1;
    }

    // Les mots, chacun sous son passage, sur la première rangée libre.
    const libre = Array.from({ length: RANGEES }, () => 0);
    let caches = 0;
    c.font = fonte(500, 17);
    for (const m of mots) {
      const debut = Math.max(x(m.debut), MARGE), large = c.measureText(m.texte).width;
      const gauche = Math.min(debut, LARGEUR - MARGE - large);
      const r = libre.findIndex((bord) => bord <= gauche);
      c.fillStyle = '#e8e06a';
      c.fillRect(debut, bas + 2, Math.max(2, Math.min(x(m.fin), LARGEUR - MARGE) - debut - 1), 5);
      c.fillRect(debut, HAUT + ONDE - 8, 1, 10);
      if (r < 0) { caches++; continue; }
      libre[r] = gauche + large + 8;
      c.fillStyle = '#ffffff';
      c.fillText(m.texte, gauche, bas + 30 + r * RANGEE);
    }

    const suffixe = de > 0 || fin < wav.duree ? `-${ms(de)}-${ms(fin)}` : '';
    sousDossier(nom, 'rendus');
    const fichier = join(dossierDe(nom), 'rendus', `${nomSimple(media.chemin)}-ondes${suffixe}.png`);
    writeFileSync(fichier, await toile.encode('png'));
    return {
      fichier, de: ms(de), a: ms(fin), duree: ms(wav.duree), mots: mots.length, temps: temps.length,
      crete: ms(20 * Math.log10(crete || 1e-5)),
      ...(caches ? { motsCaches: caches, conseil: `${caches} mots sans place : resserrer avec --de et --a` } : {}),
    };
  });
}

export async function mesurer(nom: string, { source }: { source: string }) {
  const media = await ouvrirSon(nom, source);
  const { erreurs } = await lancer('ffmpeg', ['-hide_banner', '-nostdin', '-i', media.chemin, '-map', '0:a:0', '-vn', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']);
  const resume = erreurs.slice(erreurs.lastIndexOf('Summary:'));
  const lire = (motif: RegExp) => { const v = Number(motif.exec(resume)?.[1]); return Number.isFinite(v) ? v : null; };
  // ebur128 annonce -70 LUFS quand rien ne dépasse sa porte : le son est muet (ou dure moins de 0,4 s).
  const lu = lire(/I:\s+(-?[\d.]+) LUFS/);
  const volume = lu !== null && lu > -69.9 ? lu : null;
  const crete = lire(/Peak:\s+(-?[\d.]+) dBFS/), plage = lire(/LRA:\s+(-?[\d.]+) LU/);
  return avecDossier(async (dossier) => {
    const wav = await extraireWav(media.chemin, join(dossier, 'son.wav'), 16000);
    const env = enveloppe(wav), n = niveaux(env);
    // Sans écart entre passages calmes et forts, le « fond » mesuré serait le son lui-même.
    const ecart = n.parole - n.bruit;
    // Au-dessus de -30 dBFS ce n'est plus un fond mais le contenu (musique dense).
    const bruit = n.bruit > -99 && ecart >= 8 && n.bruit < -30 ? ms(n.bruit) : null;
    const duree = ms(wav.duree);
    // Plafonné à -40 dBFS : un passage seulement calme d'une musique n'est pas un silence.
    const muets = silences(env, { ...n, seuil: n.seuil.map((v) => Math.min(v, -40)) }, 0.5).map((s) => ({ debut: s.debut, fin: Math.min(s.fin, duree) }));

    const c: string[] = [];
    if (crete === null || crete < -60) c.push('Son muet : vérifier la source (micro coupé, mauvaise piste).');
    else {
      if (volume !== null && volume < -28) c.push(`Son faible (${volume} LUFS) : monter "gain" d’environ ${Math.round(-16 - volume)} dB.`);
      if (volume !== null && volume > -9) c.push(`Son très fort (${volume} LUFS) : baisser "gain" d’environ ${Math.round(volume + 14)} dB.`);
      if (crete > -0.1) c.push(`Crête à ${crete} dBTP : saturé par endroits, la distorsion restera ; repartir d’une autre prise si elle s’entend.`);
      // Sur quelques secondes la plage ne veut rien dire.
      if (plage !== null && plage > 15 && duree >= 20) c.push(`Plage de ${plage} LU : passages faibles perdus sous la musique ; rude nettoyer <projet> --source ${media.relatif}, ou des "cles" de volume.`);
      // Seulement pour des paroles : dans une musique, les creux ne sont pas un bruit à nettoyer.
      const parle = lireFiche(media.chemin)?.outil === 'voix' || motsDe(nom, media.chemin).length > 0;
      if (parle && bruit !== null && bruit > -55) c.push(`Bruit de fond audible (${Math.round(bruit)} dBFS) : rude nettoyer <projet> --source ${media.relatif}`);
      const tete = muets.find((s) => s.debut < 0.05), queue = muets.find((s) => s.fin > duree - 0.05);
      if (tete && tete.fin < duree - 0.05) c.push(`${tete.fin.toFixed(2)} s de silence au début : "depart": ${tete.fin} dans la piste.`);
      if (queue && queue.debut > 0.05) c.push(`Silence à partir de ${queue.debut.toFixed(2)} s : "duree" peut s’arrêter là (compter depuis "depart").`);
      const trous = muets.filter((s) => s !== tete && s !== queue && s.fin - s.debut >= 1.5);
      if (trous.length) c.push(`${trous.length} silence(s) de plus de 1,5 s à l’intérieur : les couper, ou les couvrir de musique.`);
    }
    return { source: media.relatif, duree, volume, crete, plage, bruit, silences: muets, conseils: c };
  });
}

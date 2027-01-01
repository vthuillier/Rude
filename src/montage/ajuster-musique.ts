// Une musique à la durée exacte de la vidéo : sauts d'un temps à un autre qui lui ressemble, raccords en fondu croisé
// juste avant le temps, vraie fin gardée.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RACINE } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer } from '../noyau/processus.ts';
import { ecrireFiche, nouveauMedia } from '../noyau/projet.ts';
import { avecDossier, extraireWav, ms, nomSimple, ouvrirMedia } from './commun.ts';
import { analyserRythme, lireRythme } from './rythme.ts';

const HZ = 48000;
/** Fondu croisé qui finit un peu avant le temps : l'attaque arrive entière, du côté d'arrivée. */
const FONDU = 0.03, AVANT = 0.01;
/** Temps joués au moins après un saut, pour ne pas bégayer. */
const SEGMENT = 8;

interface Tranches { chroma: number[][]; timbre: number[][]; niveau: number[] }

/** Distance entre deux temps : harmonie, timbre et niveau. 0 = identiques, vers 1 = franchement différents. */
function distances({ chroma, timbre, niveau }: Tranches): (a: number, b: number) => number {
  // Le plancher de 5 évite qu'un coefficient presque constant transforme son bruit en différence.
  const ecarts = timbre[0]!.map((_, k) => {
    const v = timbre.map((t) => t[k]!), m = v.reduce((s, x) => s + x, 0) / v.length;
    return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length) + 5;
  });
  const cos = (a: number[], b: number[]) => {
    let ab = 0, aa = 0, bb = 0;
    for (let i = 0; i < a.length; i++) { ab += a[i]! * b[i]!; aa += a[i]! ** 2; bb += b[i]! ** 2; }
    return ab / Math.sqrt(aa * bb + 1e-12);
  };
  return (a, b) => {
    const t = Math.sqrt(timbre[a]!.reduce((s, x, k) => s + ((x - timbre[b]![k]!) / ecarts[k]!) ** 2, 0) / ecarts.length);
    return 1.5 * Math.max(0, 1 - cos(chroma[a]!, chroma[b]!)) + 0.4 * t + Math.abs(niveau[a]! - niveau[b]!) / 12;
  };
}

/**
 * Suite de sauts (de → vers, en rangs de temps) dont la durée atteint `duree` au plus près, au moindre coût.
 * `temps` : les temps de la source ; `tete` et `queue` sont toujours jouées.
 */
export function chercherSauts(temps: number[], queue: number, duree: number, cout: (i: number, j: number) => number) {
  const n = temps.length, tete = temps[0]!;
  const intervalle = (temps[n - 1]! - tete) / (n - 1);
  const segment = Math.max(4, Math.min(SEGMENT, Math.floor(n / 4)));
  const sauts = Array.from({ length: n }, (_, i) => (i === 0 ? [] : Array.from({ length: n - 1 - segment }, (_, k) => k + 1)
    .filter((j) => Math.abs(j - i) >= 2)
    .map((j) => ({ j, c: cout(i, j) }))
    .sort((a, b) => a.c - b.c)
    .slice(0, 12)));
  const M = Math.ceil(Math.max(duree, temps[n - 1]! + queue) / intervalle) + 2 * segment;
  // État : (temps atteint p, nombre d'intervalles joués m). On garde pour chacun le chemin le moins cher.
  const couts = new Float64Array((M + 1) * n).fill(Infinity), joue = new Float64Array((M + 1) * n);
  const avant = new Int32Array((M + 1) * n).fill(-1), saut = new Int32Array((M + 1) * n).fill(-1);
  const poser = (de: number, m: number, p: number, c: number, t: number, depuis: number) => {
    const k = m * n + p;
    if (m > M || c >= couts[k]!) return;
    couts[k] = c; joue[k] = t; avant[k] = de; saut[k] = depuis;
  };
  couts[0] = 0;
  for (let m = 0; m < M; m++) for (let p = 0; p < n; p++) {
    const k = m * n + p, c = couts[k]!;
    if (c === Infinity) continue;
    if (p < n - 1) poser(k, m + 1, p + 1, c, joue[k]! + temps[p + 1]! - temps[p]!, -1);
    for (const s of sauts[p]!) poser(k, m + segment, s.j + segment, c + s.c, joue[k]! + temps[s.j + segment]! - temps[s.j]!, p);
  }
  let meilleur = -1, note = Infinity;
  for (let m = 0; m <= M; m++) {
    const k = m * n + n - 1;
    if (couts[k] === Infinity) continue;
    const trop = tete + joue[k]! + queue - duree;
    // Ce qui dépasse est retiré au début : un peu, jamais beaucoup sans bonne raison. Un manque ne se comble pas.
    if (trop < -0.1) continue;
    const c = couts[k]! + (0.15 * Math.max(0, trop)) / intervalle;
    if (c < note) { note = c; meilleur = k; }
  }
  if (meilleur < 0) return null;
  const trouves: { de: number; vers: number }[] = [];
  for (let k = meilleur; avant[k]! >= 0; k = avant[k]!) if (saut[k]! >= 0) trouves.unshift({ de: saut[k]!, vers: (k % n) - segment });
  return trouves;
}

const energie = (x: Float32Array, de: number, a: number) => {
  let s = 0;
  for (let i = Math.max(0, de); i < Math.min(x.length, a); i++) s += x[i]! * x[i]!;
  return s / Math.max(1, a - de);
};
const db = (p: number) => 10 * Math.log10(p + 1e-10);

/** Décalage (échantillons) de l'arrivée qui la superpose le mieux à la suite normale du départ, et leur corrélation. */
function caler(x: Float32Array, a: number, b: number): { decalage: number; correlation: number } {
  const de = -Math.round((FONDU + AVANT) * HZ), jusque = Math.round(0.12 * HZ), marge = Math.round(0.025 * HZ);
  const ressemble = (d: number, pas: number) => {
    let xy = 0, xx = 0, yy = 0;
    for (let i = de; i < jusque; i += pas) {
      const u = x[a + i] ?? 0, v = x[b + d + i] ?? 0;
      xy += u * v; xx += u * u; yy += v * v;
    }
    return xy / Math.sqrt(xx * yy + 1e-12);
  };
  let decalage = 0, mieux = ressemble(0, 2);
  for (let d = -marge; d <= marge; d += 4) { const r = ressemble(d, 2); if (r > mieux + 1e-3) { mieux = r; decalage = d; } }
  for (let d = decalage - 3; d <= decalage + 3; d++) { const r = ressemble(d, 1); if (r > mieux) { mieux = r; decalage = d; } }
  // Deux passages sans rien de commun : le meilleur décalage n'y veut rien dire.
  return mieux > 0.2 ? { decalage, correlation: mieux } : { decalage: 0, correlation: Math.max(0, ressemble(0, 1)) };
}

/** Plus forte cassure de la courbe (dérivée seconde) sur [de, a[ : un clic en est une. */
function cassure(x: Float32Array, de: number, a: number): number {
  let m = 0;
  for (let i = Math.max(1, de); i < Math.min(x.length - 1, a); i++) m = Math.max(m, Math.abs(x[i + 1]! - 2 * x[i]! + x[i - 1]!));
  return m;
}

export async function ajusterMusique(nom: string, { source, duree, fichier }: { source: string; duree: number; fichier?: string }) {
  if (!(duree >= 3 && duree <= 900)) throw new ErreurRude(`Durée demandée : ${duree} s`, 'Entre 3 et 900 secondes.');
  const media = ouvrirMedia(nom, source);
  await analyserRythme(nom, media.relatif);
  const rythme = lireRythme(nom, media.relatif);
  const boucle = 'Poser plutôt la musique avec "boucle": true, "duree" et "fonduSortie" dans projet.json.';

  return avecDossier(async (travail) => {
    const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-nostdin', '-i', media.chemin, '-map', '0:a:0', '-af', `aresample=${HZ}:async=1:first_pts=0`, '-ac', '2', '-ar', String(HZ), '-f', 'f32le', 'pipe:1']);
    const stereo = new Float32Array(sortie.buffer.slice(sortie.byteOffset, sortie.byteOffset + sortie.length));
    const mono = new Float32Array(stereo.length / 2);
    for (let i = 0; i < mono.length; i++) mono[i] = (stereo[2 * i]! + stereo[2 * i + 1]!) / 2;

    // La fin utile : le silence qui traîne après la dernière note ne compte pas.
    const pas = HZ / 100;
    const niveaux = Array.from({ length: Math.ceil(mono.length / pas) }, (_, i) => db(energie(mono, i * pas, Math.min(mono.length, (i + 1) * pas))));
    const tries = [...niveaux].sort((a, b) => a - b);
    const fort = tries[Math.floor(0.95 * (tries.length - 1))]!;
    let dernier = niveaux.length;
    while (dernier > 0 && niveaux[dernier - 1]! < fort - 45) dernier--;
    const fin = Math.min(mono.length, dernier * pas + Math.round(0.05 * HZ)) / HZ;
    // Une vraie fin meurt d'elle-même ; un son coupé en plein élan demandera un fondu.
    const vraieFin = db(energie(mono, Math.round((fin - 0.2) * HZ), Math.round(fin * HZ))) < tries[tries.length >> 1]! - 12;

    const temps = rythme.temps.filter((t) => t < fin - 0.1);
    if (temps.length < 3 * SEGMENT / 2) throw new ErreurRude(`Pas assez de temps repérés dans « ${source} » (${temps.length}) pour la recouper`, boucle);
    const n = temps.length;
    const intervalles = temps.slice(1).map((t, i) => t - temps[i]!);
    const median = [...intervalles].sort((a, b) => a - b)[intervalles.length >> 1]!;

    const wav = await extraireWav(media.chemin, join(travail, 'son.wav'), 24000);
    const bornes = [...temps, Math.min(fin, temps[n - 1]! + median)];
    const python = join(RACINE, 'python/rythme/.venv/bin/python');
    const lu = await lancer(python, [join(RACINE, 'python/rythme/analyser.py')], { entree: JSON.stringify({ wav: wav.fichier, bornes }) });
    const distance = distances(JSON.parse(lu.sortie.toString()) as Tranches);

    const intervalle = (i: number) => intervalles[Math.min(Math.max(i, 0), n - 2)]!;
    const autour = (i: number) => Math.min(Math.max(i, 0), n - 1);
    const cout = (i: number, j: number) =>
      // Ce qui arrive doit ressembler à ce qui aurait suivi, et ce qu'on quitte à ce qui précédait l'arrivée.
      0.3 + distance(i, j) + 0.6 * distance(autour(i - 1), autour(j - 1)) + 0.4 * distance(autour(i + 1), autour(j + 1))
      + (10 * Math.abs(intervalle(i) - intervalle(j))) / median
      // Même place dans la mesure à quatre temps.
      + ((j - i) % 4 === 0 ? 0 : 2);
    const sauts = chercherSauts(temps, fin - temps[n - 1]!, duree, cout);
    if (!sauts) throw new ErreurRude(`Impossible d'amener « ${source} » (${ms(fin)} s) à ${duree} s en gardant son début et sa fin`, boucle);

    // Passages de la source, en échantillons ; chaque arrivée est recalée sur la forme d'onde.
    const passages: { de: number; a: number; correlation: number }[] = [{ de: 0, a: 0, correlation: 1 }];
    for (const s of sauts) {
      const a = Math.round(temps[s.de]! * HZ), b = Math.round(temps[s.vers]! * HZ);
      const { decalage, correlation } = caler(mono, a, b);
      passages.at(-1)!.a = a;
      passages.push({ de: b + decalage, a: 0, correlation });
    }
    passages.at(-1)!.a = Math.round(fin * HZ);
    const voulu = Math.round(duree * HZ);
    // Positif : à retirer au début ; négatif (moins de 0,1 s) : silence à mettre devant.
    const trop = passages.reduce((s, p) => s + p.a - p.de, 0) - voulu;
    if (trop >= passages[0]!.a) throw new ErreurRude(`${duree} s : trop court pour le début et la fin de « ${source} »`, boucle);

    const rendu = new Float32Array(voulu * 2);
    const long = Math.round(FONDU * HZ), recul = Math.round((FONDU + AVANT) * HZ);
    const joncs: number[] = [];
    let position = -trop;
    passages.forEach((p, k) => {
      const suivant = passages[k + 1];
      // Le passage déborde sur le suivant le temps du fondu, et commence d'autant plus tôt.
      for (let i = k ? -recul : 0; i < p.a - p.de - (suivant ? recul - long : 0); i++) {
        const o = position + i, s = p.de + i;
        if (o < 0 || o >= voulu || s < 0 || 2 * s >= stereo.length) continue;
        let g = 1;
        const entrant = k && i < -recul + long ? (i + recul + 0.5) / long : null;
        const sortant = suivant && i >= p.a - p.de - recul ? (i - (p.a - p.de - recul) + 0.5) / long : null;
        const u = entrant ?? sortant;
        if (u !== null) {
          // Puissance constante pour la corrélation mesurée : ni creux ni bosse.
          const r = Math.min(1, Math.max(0, (entrant !== null ? p : suivant!).correlation));
          g = (entrant !== null ? u : 1 - u) / Math.sqrt(u * u + (1 - u) * (1 - u) + 2 * u * (1 - u) * r);
        }
        rendu[2 * o] = rendu[2 * o]! + g * stereo[2 * s]!;
        rendu[2 * o + 1] = rendu[2 * o + 1]! + g * stereo[2 * s + 1]!;
      }
      position += p.a - p.de;
      if (suivant) joncs.push(position);
    });
    const fondre = (de: number, longueur: number, gain: (u: number) => number) => {
      for (let i = 0; i < longueur; i++) for (const c of [0, 1]) rendu[2 * (de + i) + c] = rendu[2 * (de + i) + c]! * gain((i + 0.5) / longueur);
    };
    if (trop > 0) fondre(0, Math.round(0.03 * HZ), (u) => u);
    const sortie2 = Math.round(Math.min(2, duree / 4) * HZ);
    if (!vraieFin) fondre(voulu - sortie2, sortie2, (u) => Math.cos((u * Math.PI) / 2));

    const { chemin, relatif } = nouveauMedia(nom, fichier ?? `${nomSimple(media.chemin)}-${Math.round(duree)}s`, 'wav');
    const brut = join(travail, 'rendu.f32');
    writeFileSync(brut, new Uint8Array(rendu.buffer));
    try {
      await ffmpeg(['-f', 'f32le', '-ar', String(HZ), '-ac', '2', '-i', brut, '-c:a', 'pcm_s24le', chemin]);
    } catch (e) { rmSync(chemin, { force: true }); throw e; }

    // Mesures sur le fichier obtenu : tempo réécouté, niveau et cassures à chaque raccord.
    await analyserRythme(nom, relatif);
    const obtenu = lireRythme(nom, relatif);
    const sorti = new Float32Array(voulu);
    for (let i = 0; i < voulu; i++) sorti[i] = (rendu[2 * i]! + rendu[2 * i + 1]!) / 2;
    const avertissements: string[] = [];
    const raccords = joncs.map((o, k) => {
      const s = sauts[k]!, p = passages[k]!, q = passages[k + 1]!;
      const t = ms(o / HZ);
      // Du fondu au temps : les mêmes instants dans la sortie et dans les deux passages de la source.
      const mesure = (x: Float32Array, c: number) => db(energie(x, c - recul, c + Math.round(0.02 * HZ)));
      const attendu = (mesure(mono, p.a) + mesure(mono, q.de)) / 2;
      const creux = Math.round((mesure(sorti, o) - attendu) * 10) / 10;
      const de = Math.round(0.005 * HZ);
      const reference = Math.max(cassure(mono, p.a - recul - de, p.a + de), cassure(mono, q.de - recul - de, q.de + de));
      const clic = Math.round((100 * cassure(sorti, o - recul - de, o + de)) / Math.max(reference, 1e-6)) / 100;
      // Temps réellement réentendus autour du raccord, rapportés au tempo d'alentour.
      const rang = obtenu.temps.findIndex((x) => x > o / HZ + 0.03);
      const voisins = rang < 0 ? [] : obtenu.temps.slice(Math.max(0, rang - 3), rang + 2);
      const local = intervalle(s.de - 1);
      const ecartTempo = voisins.length > 1 ? Math.round(1000 * Math.max(...voisins.slice(1).map((x, i) => Math.abs(x - voisins[i]! - local) / local))) / 10 : null;
      const ressemblance = Math.round(100 * Math.exp(-distance(s.de, s.vers))) / 100;
      const ecartNiveau = Math.round(10 * (db(energie(sorti, o, o + Math.round(median * HZ))) - db(energie(sorti, o - Math.round(median * HZ), o)))) / 10;
      if (ressemblance < 0.4) avertissements.push(`raccord à ${t} s entre deux temps peu ressemblants (${ressemblance}) : à écouter`);
      if (creux < -3) avertissements.push(`raccord à ${t} s : creux de ${-creux} dB`);
      if (clic > 1.3) avertissements.push(`raccord à ${t} s : cassure ${clic} fois plus forte que dans la source, clic possible`);
      if (ecartTempo !== null && ecartTempo > 8) avertissements.push(`raccord à ${t} s : intervalle entre temps décalé de ${ecartTempo} %`);
      return { t, de: ms(p.a / HZ), vers: ms(q.de / HZ), ressemblance, correlation: Math.round(q.correlation * 100) / 100, creux, clic, ecartNiveau, ecartTempo };
    });
    if (!vraieFin) avertissements.push('la source s’arrête en plein élan : fin en fondu');
    if (trop > 3 * HZ) avertissements.push(`début raccourci de ${ms(trop / HZ)} s`);
    ecrireFiche(chemin, { fichier: relatif, outil: 'ajuster-musique', cree: new Date().toISOString(), duree, demande: { source: media.relatif, duree, raccords: raccords.map(({ t, de, vers }) => ({ t, de, vers })) } });
    for (const a of avertissements) dire(a);
    return {
      source: relatif, chemin, duree, fin: vraieFin ? 'vraie' : 'fondu', coupeAuDebut: ms(trop / HZ), tempo: obtenu.tempo, raccords,
      ...(avertissements.length ? { avertissements } : {}),
      note: 'Vérifié par la mesure seulement : écouter chaque raccord avant de livrer.',
    };
  });
}

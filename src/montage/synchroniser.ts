// Recale un son pris à part (micro) sur la vidéo, par ressemblance avec le son de la caméra.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, ffmpeg } from '../noyau/processus.ts';
import { ecrireFiche, nouveauMedia, type Media } from '../noyau/projet.ts';
import type { Mot } from '../noyau/types.ts';
import { avecDossier, enveloppe, extraireWav, HZ, ms, nomSimple, ouvrirMedia, PAS, Wav } from './commun.ts';
import { ausculter } from './importer.ts';

/** Transformée de Fourier rapide, en place ; la taille est une puissance de 2. */
function fft(re: Float64Array, im: Float64Array, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j]!, re[i]!]; [im[i], im[j]] = [im[j]!, im[i]!]; }
  }
  for (let l = 2; l <= n; l <<= 1) {
    const a = ((inverse ? 2 : -2) * Math.PI) / l, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += l) {
      let cr = 1, ci = 0;
      for (let k = i; k < i + l / 2; k++) {
        const j = k + l / 2;
        const xr = re[j]! * cr - im[j]! * ci, xi = re[j]! * ci + im[j]! * cr;
        re[j] = re[k]! - xr; im[j] = im[k]! - xi;
        re[k] = re[k]! + xr; im[k] = im[k]! + xi;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

/** c[d] = somme des a[i + d] × b[i], pour d de -(b.length - 1) à a.length - 1 (les négatifs en fin de tableau). */
export function correler(a: ArrayLike<number>, b: ArrayLike<number>, blanchir = false): Float64Array {
  let n = 1;
  while (n < a.length + b.length) n <<= 1;
  const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
  ar.set(a); br.set(b);
  fft(ar, ai); fft(br, bi);
  for (let i = 0; i < n; i++) {
    let r = ar[i]! * br[i]! + ai[i]! * bi[i]!, m = ai[i]! * br[i]! - ar[i]! * bi[i]!;
    // Blanchiment partiel : le pic reste net même avec deux micros qui ne sonnent pas pareil.
    if (blanchir) { const g = (Math.hypot(r, m) + 1e-9) ** 0.8; r /= g; m /= g; }
    ar[i] = r; ai[i] = m;
  }
  fft(ar, ai, true);
  for (let i = 0; i < n; i++) ar[i] = ar[i]! / n;
  return ar;
}

/** Variations de niveau : l'enveloppe moins sa moyenne sur une seconde, insensible au gain de chaque micro. */
function relief(env: Float32Array): Float64Array {
  const plancher = Array.from(env).sort((a, b) => a - b)[Math.floor(env.length * 0.1)] ?? -80;
  const x = Float64Array.from(env, (v) => Math.max(v, plancher + 3));
  const cumul = new Float64Array(x.length + 1);
  x.forEach((v, i) => { cumul[i + 1] = cumul[i]! + v; });
  return x.map((v, i) => { const a = Math.max(0, i - 50), b = Math.min(x.length, i + 51); return v - (cumul[b]! - cumul[a]!) / (b - a); });
}

/** Meilleur décalage (en tranches) entre deux enveloppes : b[0] tombe à la tranche d de a. */
export function chercherDecalage(a: Float64Array, b: Float64Array): { d: number; score: number; second: number } {
  const c = correler(a, b);
  const carres = (x: Float64Array) => { const s = new Float64Array(x.length + 1); x.forEach((v, i) => { s[i + 1] = s[i]! + v * v; }); return s; };
  const sa = carres(a), sb = carres(b);
  const mini = Math.min(Math.round(8 / PAS), Math.floor(Math.min(a.length, b.length) * 0.6));
  const scores: [number, number, number][] = [];
  for (let d = -(b.length - mini); d <= a.length - mini; d++) {
    const de = Math.max(0, d), jusque = Math.min(a.length, d + b.length);
    const n = Math.sqrt((sa[jusque]! - sa[de]!) * (sb[jusque - d]! - sb[de - d]!));
    // Un recouvrement court ressemble facilement par hasard : on le pénalise.
    if (jusque - de >= mini && n > 0) scores.push([d, (c[(d + c.length) % c.length]! / n) * Math.min(1, (jusque - de) / (2 * mini)) ** 0.25, jusque - de]);
  }
  if (!scores.length) return { d: 0, score: 0, second: 0 };
  const meilleur = scores.reduce((m, s) => (s[1] > m[1] ? s : m))[1];
  // À ressemblance quasi égale (un refrain, une boucle), le plus long recouvrement est le plus probable.
  const [d, score] = scores.filter((s) => s[1] >= meilleur - 0.03).reduce((m, s) => (s[2] > m[2] ? s : m));
  const second = scores.reduce((m, [e, s]) => (Math.abs(e - d) > 1 / PAS && s > m ? s : m), 0);
  return { d, score, second };
}

/**
 * Affinage sur la forme d'onde autour de `t` (temps du son à recaler) : décalage exact et netteté du pic.
 */
function affiner(camera: Wav, micro: Wav, decalage: number, t: number, fenetre: number): { decalage: number; nettete: number } {
  const hz = camera.hz, plage = Math.round(0.06 * hz), n = Math.round(fenetre * hz);
  const b = micro.lire(Math.round(t * hz), Math.round(t * hz) + n);
  const debut = Math.round((t + decalage) * hz) - plage;
  const a = camera.lire(debut, debut + n + 2 * plage);
  const c = correler(a, b, true);
  let meilleur = 0, pic = -Infinity, somme = 0;
  for (let d = 0; d <= 2 * plage; d++) {
    somme += c[d]! ** 2;
    if (c[d]! > pic) { pic = c[d]!; meilleur = d; }
  }
  return { decalage: (debut + meilleur) / hz - t, nettete: pic / Math.sqrt(somme / (2 * plage + 1) + 1e-20) };
}

export interface Calage { /** Instant de la vidéo où commence le son. */ decalage: number; confiance: number; /** Écart d'horloge, en millionièmes. */ derive: number }

export async function mesurerDecalage(video: string, audio: string, travail: string): Promise<Calage> {
  const camera = await extraireWav(video, join(travail, 'camera.wav'), 16000, ['highpass=f=100']);
  const micro = await extraireWav(audio, join(travail, 'micro.wav'), 16000, ['highpass=f=100']);
  if (camera.duree < 2 || micro.duree < 2) throw new ErreurRude('Sons trop courts pour être recalés (2 s au moins)');
  const { d, score, second } = chercherDecalage(relief(enveloppe(camera)), relief(enveloppe(micro)));
  const gros = d * PAS;

  // Plusieurs fenêtres le long du recouvrement : le décalage, et sa variation si les horloges divergent.
  const de = Math.max(0, -gros), jusque = Math.min(micro.duree, camera.duree - gros);
  // Fenêtres courtes : avec une horloge qui dérive, le pic d'une longue fenêtre s'étale.
  const fenetre = Math.min(3, (jusque - de) * 0.8);
  const nombre = Math.max(1, Math.min(15, Math.floor((jusque - de) / fenetre)));
  const mesures = Array.from({ length: nombre }, (_, i) => {
    const t = de + (nombre === 1 ? (jusque - de - fenetre) / 2 : (i * (jusque - de - fenetre)) / (nombre - 1));
    return { t: t + fenetre / 2, ...affiner(camera, micro, gros, t, fenetre) };
  });
  const nettes = mesures.filter((m) => m.nettete > 5);
  const confiance = ms(Math.max(0, Math.min(1, (score - 0.25) / 0.45)) * 0.5 + 0.3 * Math.max(0, Math.min(1, (score - second) / 0.2)) + 0.2 * (nettes.length / mesures.length));
  if (score < 0.25 || (!nettes.length && (score < 0.55 || score - second < 0.1))) {
    throw new ErreurRude(`Ces deux sons ne semblent pas être la même prise (ressemblance ${score.toFixed(2)})`, 'Vérifiez les fichiers ; il faut que la caméra ait aussi enregistré le son.');
  }

  const bonnes = nettes.length ? nettes : [{ t: 0, decalage: gros, nettete: 0 }];
  const valeurs = bonnes.map((m) => m.decalage).sort((a, b) => a - b);
  let decalage = valeurs[Math.floor(valeurs.length / 2)]!, derive = 0;
  if (bonnes.length >= 3 && bonnes.at(-1)!.t - bonnes[0]!.t > 30) {
    // Droite de Theil-Sen : une fenêtre aberrante ne la tord pas.
    const pentes = bonnes.flatMap((a, i) => bonnes.slice(i + 1).map((b) => (b.decalage - a.decalage) / (b.t - a.t))).sort((a, b) => a - b);
    const pente = pentes[Math.floor(pentes.length / 2)]!;
    if (Math.abs(pente) < 0.002) {
      const origines = bonnes.map((m) => m.decalage - pente * m.t).sort((a, b) => a - b);
      decalage = origines[Math.floor(origines.length / 2)]!;
      derive = pente * 1e6;
    }
  }
  return { decalage, confiance, derive: Math.round(derive * 10) / 10 };
}

export async function synchroniser(nom: string, { video, audio, fichier }: { video: string; audio: string; fichier?: string }): Promise<Media & { decalage: number; confiance: number; derive: number; couverture: number; corrigee: boolean }> {
  const v = ouvrirMedia(nom, video), a = ouvrirMedia(nom, audio);
  const sv = await ausculter(v.chemin), sa = await ausculter(a.chemin);
  if (!sv.video) throw new ErreurRude(`Pas d’image dans ${video}`);
  if (!sv.audio) throw new ErreurRude(`La vidéo ${video} n’a pas de son : rien à comparer`, 'Posez le son à la main dans projet.sons.');
  if (!sa.audio) throw new ErreurRude(`Pas de son dans ${audio}`);

  return avecDossier(async (travail) => {
    dire('recherche du décalage');
    const calage = await mesurerDecalage(v.chemin, a.chemin, travail);
    // La dérive n'est corrigée que si elle se voit : plus de 20 ms d'un bout à l'autre.
    const corrigee = Math.abs(calage.derive * 1e-6 * sa.duree) > 0.02;
    const f = 1 + (corrigee ? calage.derive * 1e-6 : 0);
    const total = Math.round(sv.duree * HZ);
    const filtres = [`aresample=${HZ}:async=1:first_pts=0`];
    // Un son dont l'horloge traîne est rejoué à la vitesse de la caméra (précision de 3 millionièmes).
    if (corrigee) filtres.push(`aresample=192000`, `asetrate=${Math.round(192000 / f)}`, `aresample=${HZ}`);
    // decalage(t) = d0 + pente × t : le début du son tombe en d0.
    const debut = Math.round(calage.decalage * HZ);
    if (debut >= 0) filtres.push(`adelay=${debut}S:all=1`);
    else filtres.push(`atrim=start_sample=${-debut}`, 'asetpts=PTS-STARTPTS');
    filtres.push(`apad=whole_len=${total}`, `atrim=end_sample=${total}`);

    const { chemin, relatif } = nouveauMedia(nom, fichier ?? `${nomSimple(v.chemin)}-synchro`, 'mov');
    try {
      await ffmpeg(['-i', v.chemin, '-i', a.chemin, '-filter_complex', `[1:a:0]${filtres.join(',')}[s]`, '-map', '0:v:0', '-map', '[s]', '-c:v', 'copy', '-c:a', 'pcm_s24le', '-movflags', '+faststart', '-f', 'mov', chemin]);
    } catch (e) { rmSync(chemin, { force: true }); throw e; }

    const taille = { largeur: sv.video!.width!, hauteur: sv.video!.height! };
    const duree = ms(sv.duree), decalage = ms(calage.decalage);
    const couverture = ms(Math.max(0, Math.min(duree, decalage + sa.duree * f) - Math.max(0, decalage)));
    const mots: Mot[] | undefined = a.fiche?.mots?.map((m) => ({ texte: m.texte, debut: ms(m.debut * f + calage.decalage), fin: ms(m.fin * f + calage.decalage) })).filter((m) => m.debut >= 0 && m.fin <= duree);
    ecrireFiche(chemin, {
      ...(mots ? { mots, texte: mots.map((m) => m.texte).join(' '), langue: a.fiche!.langue ?? 'fr' } : {}),
      fichier: relatif, outil: 'synchroniser', cree: new Date().toISOString(), duree, ...taille,
      demande: { video: v.relatif, audio: a.relatif, decalage, confiance: calage.confiance, derive: calage.derive, genre: 'video', racine: nomSimple(chemin) },
    });
    if (couverture < duree - 0.5) dire(`attention : le son séparé ne couvre que ${couverture.toFixed(1)} s sur ${duree.toFixed(1)} s ; le reste est muet`);
    return { source: relatif, chemin, duree, ...taille, decalage, confiance: calage.confiance, derive: calage.derive, couverture, corrigee };
  });
}

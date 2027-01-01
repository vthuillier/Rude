// Visage d'un modèle 3D : paupières qui clignent et bouche calée sur une voix, peintes sur la surface au rendu (blender/scene.py).
import { existsSync, readFileSync } from 'node:fs';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { ffmpeg } from '../noyau/processus.ts';
import { cheminMedia, lireFiche, lireProjet } from '../noyau/projet.ts';
import type { Mot } from '../noyau/types.ts';

/** Ellipse vue de face, lue sur l'image de `rude articuler` : centre (x, z) et demi-axes. */
export interface Ellipse { x: number; z: number; rx: number; rz: number }
export interface Visage {
  yeux?: Ellipse[];
  bouche?: Ellipse;
  /** Couleur des paupières, #rrggbb ; par défaut, celle relevée autour des yeux. */
  peau?: string;
}
export interface VisageAnime extends Visage { /** Par image, de 0 (yeux ouverts, bouche fermée) à 1. */ clignement: number[]; ouverture: number[]; largeur: number[] }

export function verifierVisage(brut: unknown): Visage {
  const v = brut as Visage;
  const refuser = (m: string): never => { throw new ErreurRude(`Visage invalide : ${m}`, 'Forme : {"yeux":[{"x":0.1,"z":1.6,"rx":0.05,"rz":0.05}],"bouche":{…}}, coordonnées de l’image de rude articuler.'); };
  if (typeof v !== 'object' || v === null) return refuser('objet attendu');
  if (!v.yeux?.length && !v.bouche) refuser('ni « yeux » ni « bouche »');
  for (const e of [...(v.yeux ?? []), ...(v.bouche ? [v.bouche] : [])]) {
    if (![e?.x, e?.z, e?.rx, e?.rz].every(Number.isFinite) || !(e.rx > 0 && e.rz > 0)) refuser('chaque ellipse a « x », « z », « rx » et « rz » positifs');
  }
  if (v.peau !== undefined && !/^#[0-9a-fA-F]{6}$/.test(v.peau)) refuser('« peau » au format #rrggbb');
  return v;
}

/** Un clignement toutes les 3 s environ, à intervalle irrégulier, parfois double. Ne dépend que de l'instant. */
export function clignement(t: number): number {
  let f = 0;
  for (let k = Math.max(0, Math.floor(t / 3.2) - 1); k <= t / 3.2 + 1; k++) {
    const hasard = (n: number) => { const s = Math.sin((k + 1) * n) * 43758.5453; return s - Math.floor(s); };
    const debut = 0.8 + k * 3.2 + 1.3 * hasard(12.9898);
    for (const d of hasard(78.233) > 0.75 ? [debut, debut + 0.3] : [debut]) {
      // Fermeture vive, réouverture plus lente.
      const u = t - d;
      if (u > 0 && u < 0.24) f = Math.max(f, u < 0.08 ? u / 0.07 : (0.24 - u) / 0.14);
    }
  }
  return Math.min(1, f);
}

/** Ouverture et largeur de la bouche à chaque image, d'après le volume de la voix et ses mots. */
export function articulationBouche(son: Float32Array, frequence: number, mots: Mot[] | undefined, depart: number, images: number, ips: number): { ouverture: number[]; largeur: number[] } {
  const fenetre = Math.round(frequence / ips);
  const volumes = Array.from({ length: images }, (_, i) => {
    const a = Math.round((depart + i / ips) * frequence);
    let somme = 0, n = 0;
    for (let k = Math.max(0, a); k < Math.min(son.length, a + fenetre); k++, n++) somme += son[k]! ** 2;
    return n ? Math.sqrt(somme / n) : 0;
  });
  const tries = volumes.filter((v) => v > 0.005).sort((a, b) => a - b);
  const fort = tries[Math.floor(tries.length * 0.9)] ?? 1;
  const ouverture: number[] = [], largeur: number[] = [];
  let avant = 0;
  for (let i = 0; i < images; i++) {
    const t = depart + i / ips;
    const mot = mots?.find((m) => t >= m.debut - 0.03 && t <= m.fin + 0.03);
    let v = mots && !mot ? 0 : Math.min(1, Math.max(0, (volumes[i]! - fort * 0.08) / (fort * 0.85)));
    // La bouche s'ouvre vite et se ferme en douceur : sans cela elle tremble.
    v = v > avant ? avant + (v - avant) * 0.8 : avant + (v - avant) * 0.55;
    avant = v;
    ouverture.push(v < 0.04 ? 0 : v);
    // Les voyelles rondes (o, u) resserrent les lèvres.
    let rond = false;
    if (mot) {
      const lettres = mot.texte.toLowerCase().replace(/[^a-zàâéèêëîïôöûùü]/g, '');
      const lettre = lettres[Math.min(lettres.length - 1, Math.max(0, Math.floor(((t - mot.debut) / Math.max(0.01, mot.fin - mot.debut)) * lettres.length)))];
      rond = /[oôöuûùü]/.test(lettre ?? '');
    }
    const cible = rond ? 0.65 : 1;
    largeur.push(i ? largeur[i - 1]! * 0.5 + cible * 0.5 : cible);
  }
  return { ouverture, largeur };
}

export async function calculerVisage(nom: string, d: { visage: string; voix?: string; debut?: number }, images: number, ips: number): Promise<VisageAnime> {
  const chemin = cheminMedia(nom, d.visage);
  if (!existsSync(chemin)) throw new ErreurRude(`Visage introuvable : ${d.visage}`, 'Fichier JSON du projet.');
  let brut: unknown;
  try { brut = JSON.parse(readFileSync(chemin, 'utf8')); } catch (e) { throw new ErreurRude(`Visage illisible : ${messageDe(e)}`); }
  const visage = verifierVisage(brut);
  const calme = Array<number>(images).fill(0);
  let bouche = { ouverture: calme, largeur: Array<number>(images).fill(1) };
  if (d.voix !== undefined) {
    if (!visage.bouche) throw new ErreurRude('--voix demande une « bouche » dans le visage');
    const piste = lireProjet(nom).sons.find((s) => s.id === d.voix);
    const source = piste?.source ?? d.voix;
    const voix = cheminMedia(nom, source);
    if (!existsSync(voix)) throw new ErreurRude(`Voix introuvable : ${d.voix}`, 'Chemin relatif au projet, ou « id » d’une piste de sons.');
    const { sortie } = await ffmpeg(['-i', voix, '-ac', '1', '-ar', '8000', '-f', 'f32le', 'pipe:1']);
    const son = new Float32Array(sortie.buffer.slice(sortie.byteOffset, sortie.byteOffset + sortie.byteLength - (sortie.byteLength % 4)));
    // Une piste place la voix dans le montage (--debut : seconde du montage) ; un fichier se lit depuis --debut.
    const depart = (d.debut ?? 0) - (piste?.debut ?? 0) + (piste?.depart ?? 0);
    bouche = articulationBouche(son, 8000, (lireFiche(voix) as { mots?: Mot[] } | null)?.mots, depart, images, ips);
  }
  return { ...visage, clignement: calme.map((_, i) => clignement(i / ips)), ...bouche };
}

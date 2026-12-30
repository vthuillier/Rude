// Silences selon le bruit de fond réel, et « euh » que la transcription a effacés.
import { ms, PAS, type Wav } from './commun.ts';
import type { Intervalle } from './paroles.ts';

const rang = (x: number) => Math.round(x / PAS);

export function centile(valeurs: ArrayLike<number>, p: number): number {
  const t = Array.from(valeurs).filter((v) => v > -99).sort((a, b) => a - b);
  return t.length ? t[Math.min(t.length - 1, Math.floor(p * t.length))]! : -100;
}

export interface Niveaux { bruit: number; parole: number; /** Seuil de silence pour chaque tranche de 10 ms. */ seuil: Float32Array }

/** Le bruit de fond se mesure par fenêtres de 30 s : un ventilateur qui démarre ne fausse pas tout le rush. */
export function niveaux(env: Float32Array): Niveaux {
  const bruit = centile(env, 0.1), parole = centile(env, 0.92);
  const seuil = new Float32Array(env.length);
  const bloc = rang(10);
  for (let a = 0; a < env.length; a += bloc) {
    const local = Math.min(bruit + 8, Math.max(bruit - 8, centile(env.subarray(Math.max(0, a - bloc), a + 2 * bloc), 0.1)));
    const ecart = Math.max(0, parole - local);
    seuil.fill(Math.min(parole - 10, Math.max(-75, local + Math.max(6, 0.3 * ecart))), a, a + bloc);
  }
  return { bruit, parole, seuil };
}

/** Tranches restées sous le seuil au moins `mini` secondes ; un claquement de 40 ms ne les interrompt pas. */
export function silences(env: Float32Array, n: Niveaux, mini = 0.3): Intervalle[] {
  const fort = Array.from(env, (v, i) => v > n.seuil[i]!);
  for (let i = 0; i < fort.length; i++) {
    if (!fort[i]) continue;
    let j = i;
    while (fort[j]) j++;
    if (j - i < 5) fort.fill(false, i, j);
    i = j;
  }
  const rendus: Intervalle[] = [];
  for (let i = 0; i < fort.length; i++) {
    if (fort[i]) continue;
    let j = i;
    while (j < fort.length && !fort[j]) j++;
    if ((j - i) * PAS >= mini) rendus.push({ debut: ms(i * PAS), fin: ms(j * PAS) });
    i = j;
  }
  return rendus;
}

/** Voisement (autocorrélation, 60 à 400 Hz) et changement de spectre d'une tranche de 32 ms d'un son 16 kHz. */
function trame(x: Float32Array): { voise: number; bandes: number[] } {
  let moyenne = 0;
  for (const v of x) moyenne += v / x.length;
  const c = x.map((v) => v - moyenne);
  let voise = 0;
  for (let l = 40; l <= 266; l += 1) {
    let xy = 0, xx = 0, yy = 0;
    for (let i = 0; i + l < c.length; i++) { xy += c[i]! * c[i + l]!; xx += c[i]! * c[i]!; yy += c[i + l]! * c[i + l]!; }
    const r = xy / Math.sqrt(xx * yy + 1e-12);
    if (r > voise) voise = r;
  }
  // Énergie par bande (Goertzel), de 150 Hz à 3,6 kHz.
  const bandes = [150, 300, 450, 650, 850, 1100, 1400, 1750, 2200, 2800, 3600].map((f) => {
    const k = 2 * Math.cos((2 * Math.PI * f) / 16000);
    let s1 = 0, s2 = 0;
    c.forEach((v, i) => { const s = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (c.length - 1))) + k * s1 - s2; s2 = s1; s1 = s; });
    return Math.log(s1 * s1 + s2 * s2 - k * s1 * s2 + 1e-9);
  });
  return { voise, bandes };
}

/** Portions de [de, a] qui ressemblent à une voyelle tenue : fortes, voisées, au spectre stable sur 30 ms. */
export function voyellesTenues(wav: Wav, env: Float32Array, n: Niveaux, de: number, a: number, mini = 0.2): Intervalle[] {
  const premiere = rang(de), derniere = rang(a);
  const trames = Array.from({ length: Math.max(0, derniere - premiere) }, (_, k) => {
    const i = premiere + k;
    if ((env[i] ?? -100) <= n.seuil[i]! + 3) return null;
    const centre = Math.round((i + 0.5) * PAS * wav.hz);
    const t = trame(wav.lire(centre - 256, centre + 256));
    // Les bandes très faibles ne portent que du bruit : elles ne comptent pas comme un changement.
    const plancher = Math.max(...t.bandes) - 6;
    return { voise: t.voise, bandes: t.bandes.map((v) => Math.max(v, plancher)) };
  });
  const tenue = trames.map((t, k) => {
    if (!t || t.voise < 0.85) return false;
    const autre = trames[k - 3] ?? trames[k + 3];
    return !autre || t.bandes.reduce((s, v, j) => s + Math.abs(v - autre.bandes[j]!), 0) / t.bandes.length < 1.2;
  });
  const rendus: Intervalle[] = [];
  for (let i = 0; i < tenue.length; i++) {
    if (!tenue[i]) continue;
    let j = i;
    // Un accroc de 20 ms n'interrompt pas la voyelle.
    while (j < tenue.length && (tenue[j] || tenue[j + 1] || tenue[j + 2])) j++;
    if ((j - i) * PAS >= mini) rendus.push({ debut: ms((premiere + i) * PAS), fin: ms((premiere + j) * PAS) });
    i = j;
  }
  return rendus;
}

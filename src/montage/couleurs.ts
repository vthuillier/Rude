// HDR (HLG, PQ) et BT.2020 vers SDR BT.709. Le ffmpeg installé n'a ni zscale ni libplacebo :
// la conversion, courbe de rendu des hautes lumières comprise, est calculée ici dans une table .cube.
import { writeFileSync } from 'node:fs';

export type Source = 'hlg' | 'pq' | 'sdr2020' | 'applelog';

/** Blanc de référence d'une image HDR, en cd/m² (BT.2408). */
const BLANC = 203;
/** Au-dessous de ce niveau (1 = blanc de référence) rien ne change ; au-dessus, les hautes lumières se tassent. */
const GENOU = 0.7;
const CRETE = 1000 / BLANC;

/** Signal HLG ou PQ (0 à 1) vers la lumière affichée, en cd/m². */
function lumiere(genre: 'hlg' | 'pq', r: number, g: number, b: number): [number, number, number] {
  if (genre === 'pq') {
    const m1 = 2610 / 16384, m2 = (2523 / 4096) * 128, c1 = 3424 / 4096, c2 = (2413 / 4096) * 32, c3 = (2392 / 4096) * 32;
    const eotf = (v: number) => { const p = v ** (1 / m2); return 10000 * (Math.max(p - c1, 0) / (c2 - c3 * p)) ** (1 / m1); };
    return [eotf(r), eotf(g), eotf(b)];
  }
  const a = 0.17883277, bb = 1 - 4 * a, c = 0.5 - a * Math.log(4 * a);
  const scene = (v: number) => (v <= 0.5 ? (v * v) / 3 : (Math.exp((v - c) / a) + bb) / 12);
  const [x, y, z] = [scene(r), scene(g), scene(b)];
  const gain = 1000 * (0.2627 * x + 0.678 * y + 0.0593 * z) ** 0.2; // gamma système 1,2 à 1000 cd/m²
  return [x * gain, y * gain, z * gain];
}

/** Apple Log (livre blanc « Apple Log Profile ») : signal vers réflectance de la scène, BT.2020 ; 0,18 = gris moyen. */
export function appleLog(p: number): number {
  const R0 = -0.05641088, Rt = 0.01, c = 47.28711236, beta = 0.00964052, gamma = 0.08550479, delta = 0.69336945;
  if (p >= c * (Rt - R0) ** 2) return 2 ** ((p - delta) / gamma) - beta;
  return p > 0 ? Math.sqrt(p / c) + R0 : R0;
}

/** Courbe des hautes lumières : identité jusqu'au genou, puis montée douce qui atteint 1 à la crête. */
function tasser(x: number, crete = CRETE): number {
  if (x <= GENOU) return x;
  const u = (x - GENOU) / (1 - GENOU), max = (crete - GENOU) / (1 - GENOU);
  return GENOU + (1 - GENOU) * Math.min(1, (u * (1 + u / (max * max))) / (1 + u));
}

export function convertir(genre: Source, r: number, g: number, b: number): [number, number, number] {
  // Apple Log : la réflectance 1 (blanc diffus) tient le rôle du blanc de référence HDR.
  let v: [number, number, number] = genre === 'sdr2020' ? [r ** 2.4, g ** 2.4, b ** 2.4]
    : genre === 'applelog' ? [r, g, b].map((n) => Math.max(0, appleLog(n))) as [number, number, number]
    : (lumiere(genre, r, g, b).map((n) => n / BLANC) as [number, number, number]);
  if (genre !== 'sdr2020') {
    // Appliquée à la composante la plus forte : la teinte ne vire pas.
    const fort = Math.max(...v);
    if (fort > 0) { const f = tasser(fort, genre === 'applelog' ? appleLog(1) : CRETE) / fort; v = [v[0] * f, v[1] * f, v[2] * f]; }
  }
  const [x, y, z] = v;
  const lineaire = [
    1.660491 * x - 0.587641 * y - 0.07285 * z,
    -0.12455 * x + 1.1329 * y - 0.008349 * z,
    -0.018151 * x - 0.100579 * y + 1.11873 * z,
  ];
  // Couleur hors du BT.709 : ramenée vers son gris plutôt qu'écrêtée brutalement.
  const gris = Math.min(1, Math.max(0, 0.2126 * lineaire[0]! + 0.7152 * lineaire[1]! + 0.0722 * lineaire[2]!));
  const bas = Math.min(...lineaire);
  const k = bas < 0 ? gris / (gris - bas) : 1;
  return lineaire.map((n) => Math.min(1, Math.max(0, gris + (n - gris) * k)) ** (1 / 2.4)) as [number, number, number];
}

export function ecrireCube(fichier: string, genre: Source, n = 65): void {
  const lignes = [`LUT_3D_SIZE ${n}`];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    lignes.push(convertir(genre, r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(6)).join(' '));
  }
  writeFileSync(fichier, lignes.join('\n') + '\n');
}

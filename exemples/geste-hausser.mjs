// Le personnage hausse les épaules : « je ne sais pas ». Paumes ouvertes, tête penchée.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-hausser.mjs --duree 2.5 --t 0,0.4,1,2.3
// parametres : debut (0.3), fin (seconde où tout est retombé ; debut + 1.8).
export const ancres = ['pied.G', 'pied.D'];

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };

export function pose({ t, corps, parametres }) {
  const { debut = 0.3, fin = debut + 1.8 } = parametres;
  const elan = doux(debut - 0.25, debut, t) * (1 - doux(debut, debut + 0.18, t));
  const monte = doux(debut, debut + 0.35, t) * (1 - doux(fin - 0.5, fin, t));
  const u = t - debut - 0.35;
  const rebond = u > 0 ? Math.exp(-u * 7) * Math.sin(u * 17) * monte : 0;
  const epaule = 0.07 * corps.bras * (monte + 0.35 * rebond - 0.4 * elan);
  const souffle = 0.004 * Math.sin(2 * Math.PI * t / 2.8);
  return {
    bassin: { dz: souffle - 0.006 - 0.01 * elan },
    torse: { x: -3 * monte + 3 * elan },
    tete: { y: 11 * monte, x: -4 * monte + 3 * elan, z: -5 * monte },
    'bras.G': { dz: epaule, y: -24 * monte + 3 * elan, x: -8 * monte },
    'bras.D': { dz: epaule, y: 24 * monte - 3 * elan, x: -8 * monte },
    // Les avant-bras s'ouvrent devant et sur les côtés.
    'avantbras.G': { x: -62 * monte, z: 38 * monte, y: -10 * rebond },
    'avantbras.D': { x: -62 * monte, z: -38 * monte, y: 10 * rebond },
    'main.G': { y: -18 * monte, z: 20 * monte },
    'main.D': { y: 18 * monte, z: -20 * monte },
  };
}

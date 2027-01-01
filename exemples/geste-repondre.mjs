// Le personnage dit oui ou non de la tête, le reste du corps accompagne.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-repondre.mjs --duree 2 --parametres '{"reponse":"non"}' --t 0,0.5,0.75,1
// parametres : reponse ('oui' ou 'non'), debut (0.3), fois (allers-retours, 3).
export const ancres = ['pied.G', 'pied.D'];

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };

export function pose({ t, parametres }) {
  const { reponse = 'oui', debut = 0.3, fois = 3 } = parametres;
  const T = 0.5, u = t - debut, long = fois * T;
  // De moins en moins fort, comme une vraie tête.
  const force = doux(0, 0.15, u) * (1 - doux(long - 0.3, long + 0.1, u)) * Math.exp(-Math.max(0, u) * 0.45);
  const onde = Math.sin(2 * Math.PI * u / T) * force;
  const retard = Math.sin(2 * Math.PI * (u - 0.09) / T) * force;
  const elan = doux(-0.25, -0.05, u) * (1 - doux(-0.05, 0.15, u));
  const tenue = doux(-0.1, 0.2, u) * (1 - doux(long, long + 0.4, u));
  const souffle = 0.004 * Math.sin(2 * Math.PI * t / 2.8);
  const bassin = { dz: souffle - 0.006 };
  if (reponse === 'non') {
    return {
      bassin: { ...bassin, z: -2 * retard },
      torse: { z: -5 * retard, x: -2 * tenue },
      tete: { z: 26 * onde - 6 * elan, y: -4 * retard, x: 3 * tenue },
      'bras.G': { y: -10 * tenue, x: 4 * retard }, 'bras.D': { y: 10 * tenue, x: -4 * retard },
      'avantbras.G': { x: -10 * tenue }, 'avantbras.D': { x: -10 * tenue },
    };
  }
  const hoche = Math.max(0, onde) - 0.3 * Math.max(0, -onde);
  return {
    bassin: { ...bassin, dz: bassin.dz - 0.012 * Math.max(0, retard) },
    torse: { x: 4 * Math.max(0, retard) },
    tete: { x: 20 * hoche - 7 * elan },
    'bras.G': { y: -6 * tenue, x: -3 * retard }, 'bras.D': { y: 6 * tenue, x: -3 * retard },
    'avantbras.G': { x: -12 * tenue }, 'avantbras.D': { x: -12 * tenue },
  };
}

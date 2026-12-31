// Le personnage marche sur place : genoux qui montent, bras qui balancent à l'opposé, poids d'un pied sur l'autre.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-marcher.mjs --duree 4 [--son musique] --t 0,0.25,0.5,0.75
// Os attendus : bassin, torse, tete, bras, avantbras et pieds (.G et .D). Avec --son, un pas par temps.
// parametres : cadence (pas par seconde sans musique, 2), hauteur (du pied levé, dans l'unité du modèle, 0.14), elan (balancement des bras, 1).
export const ancres = ['pied.G', 'pied.D'];

export function pose({ t, son, parametres }) {
  const { cadence = 2, hauteur = 0.14, elan = 1 } = parametres;
  const T = son?.tempo ? 60 / son.tempo : 1 / cadence;
  const depuis = son && Number.isFinite(son.depuisTemps) ? son.depuisTemps : t % T;
  // Position en pas : la partie entière dit quel pied, la fraction où il en est.
  const pas = Math.round((t - depuis) / T) + Math.min(1, depuis / T);
  const phase = Math.sin(Math.PI * pas); // +1 : pied gauche en l'air ; -1 : pied droit
  const g = Math.max(0, phase) ** 1.4, d = Math.max(0, -phase) ** 1.4;
  return {
    bassin: { dz: -0.035 + 0.035 * Math.abs(phase), dx: -0.035 * phase, y: -3 * phase, z: 4 * phase },
    torse: { z: -8 * phase, y: 2 * phase, x: 3 },
    tete: { z: 4 * phase, x: -2 },
    'bras.G': { x: 28 * elan * phase, y: -8 },
    'bras.D': { x: -28 * elan * phase, y: 8 },
    'avantbras.G': { x: -18 - 16 * elan * d },
    'avantbras.D': { x: -18 - 16 * elan * g },
    'pied.G': { dz: hauteur * g, x: 16 * g },
    'pied.D': { dz: hauteur * d, x: 16 * d },
  };
}

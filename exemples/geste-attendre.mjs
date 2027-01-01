// Le personnage attend : il respire, passe son poids d'une jambe sur l'autre, regarde à côté de temps en temps.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-attendre.mjs --duree 8 --t 0,2,4,6
// parametres : periode (secondes d'un transfert de poids aller-retour, 6), curieux (0 : ne regarde pas à côté, 1).
export const ancres = ['pied.G', 'pied.D'];

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };

export function pose({ t, corps, parametres }) {
  const { periode = 6, curieux = 1 } = parametres;
  const J = corps.jambe;
  const cote = Math.tanh(2.2 * Math.sin(2 * Math.PI * t / periode)); // reste d'un côté, puis passe
  const retard = Math.tanh(2.2 * Math.sin(2 * Math.PI * (t - 0.25) / periode));
  const souffle = Math.sin(2 * Math.PI * t / 3.4);
  // Deux coups d'œil par période de 9 s.
  const c = t % 9;
  const regard = (doux(2, 2.3, c) * (1 - doux(3.3, 3.7, c)) - 0.7 * doux(6, 6.3, c) * (1 - doux(7, 7.4, c))) * curieux;
  return {
    bassin: { dx: 0.09 * J * cote, dz: -0.012 - 0.008 * Math.abs(cote) + 0.004 * souffle, y: 4.5 * cote, z: 2 * cote },
    dos: { y: -2.5 * retard },
    torse: { y: -2.5 * retard, x: -1.6 * souffle },
    tete: { y: 1.5 * retard, z: 24 * regard + 3 * Math.sin(t * 0.7), x: 1.2 * souffle - 3 * Math.abs(regard) },
    'bras.G': { y: -3 - 2 * souffle + 1.5 * retard, x: 2 * Math.sin(t * 1.1) },
    'bras.D': { y: 3 + 2 * souffle + 1.5 * retard, x: -2 * Math.sin(t * 1.1 + 1) },
    'avantbras.G': { x: -6 - 3 * souffle }, 'avantbras.D': { x: -6 - 3 * souffle },
  };
}

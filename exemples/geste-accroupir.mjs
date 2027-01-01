// Le personnage s'accroupit comme pour regarder quelque chose par terre, reste, puis se relève.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-accroupir.mjs --duree 3.5 --t 0,0.5,1.2,2.5,3.2
// parametres : debut (0.4), fin (seconde où il est relevé ; la fin du plan), profondeur (en part de la jambe, 0.4).
export const ancres = ['pied.G', 'pied.D'];

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };

export function pose({ t, duree, corps, parametres }) {
  const { debut = 0.4, fin = duree, profondeur = 0.4 } = parametres;
  const J = corps.jambe;
  // Un soupçon de montée avant de descendre, et un amorti en arrivant en bas.
  const elan = doux(debut - 0.3, debut - 0.05, t) * (1 - doux(debut - 0.05, debut + 0.15, t));
  const bas = doux(debut, debut + 0.6, t) * (1 - doux(fin - 0.7, fin - 0.1, t));
  const u = t - debut - 0.55;
  const amorti = u > 0 ? Math.exp(-u * 6) * Math.sin(u * 14) * bas : 0;
  const souffle = Math.sin(2 * Math.PI * t / 3) * bas;
  return {
    bassin: { dz: J * (0.012 * elan - profondeur * bas - 0.04 * amorti), dy: 0.22 * J * bas, x: 10 * bas },
    torse: { x: 18 * bas - 3 * elan + 1.2 * souffle },
    tete: { x: -8 * bas + 3 * amorti * 4, z: 5 * doux(debut + 0.8, debut + 1.2, t) * bas },
    'bras.G': { x: -38 * bas, y: -10 * bas },
    'bras.D': { x: -38 * bas, y: 10 * bas },
    'avantbras.G': { x: -40 * bas, y: 8 * bas },
    'avantbras.D': { x: -40 * bas, y: -8 * bas },
    'pied.G': {},
    'pied.D': {},
  };
}

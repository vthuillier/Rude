// Le personnage saute de joie : il s'accroupit, bras en arrière, s'envole, jambes repliées, puis amortit la réception.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-sauter.mjs --duree 2.5 --t 0,0.5,0.85,1.2,1.6
// parametres : debut (seconde où l'élan commence, 0.3), hauteur (en part de la jambe, 0.7), fois (nombre de sauts, 1).
export const ancres = ['pied.G', 'pied.D'];

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };
const ELAN = 0.45, RECEPTION = 0.55;

export function pose({ t, corps, parametres }) {
  const { debut = 0.3, hauteur = 0.7, fois = 1 } = parametres;
  const J = corps.jambe, haut = hauteur * J;
  const vol = 0.3 + 0.25 * Math.sqrt(hauteur); // plus haut, plus longtemps
  const cycle = ELAN + vol + RECEPTION;
  const k = Math.min(fois - 1, Math.max(0, Math.floor((t - debut) / cycle)));
  const u = t - debut - k * cycle; // 0 : début de l'élan
  const v = (u - ELAN) / vol; // 0 à 1 : en l'air
  const air = v > 0 && v < 1;
  const monte = air ? 4 * v * (1 - v) * haut : 0;
  // Accroupi avant de partir ; à la réception, les genoux cèdent puis se redressent en dépassant un peu.
  const r = u - ELAN - vol;
  const plie = doux(0, ELAN * 0.75, u) * (1 - doux(ELAN * 0.75, ELAN + 0.04, u))
    + (r > 0 ? 0.85 * Math.sin(Math.min(1, r / 0.14) * Math.PI / 2) * (1 - doux(0.14, RECEPTION, r)) : 0);
  const bras = doux(ELAN * 0.7, ELAN + vol * 0.45, u) * (1 - doux(ELAN + vol * 0.6, cycle - 0.1, u));
  const recul = doux(0, ELAN * 0.7, u) * (1 - doux(ELAN * 0.7, ELAN + 0.08, u));
  const groupe = air ? Math.sin(Math.PI * v) : 0;
  const patte = { dz: monte + 0.22 * J * groupe, x: air ? 28 * (1 - doux(0.6, 1, v)) * doux(0, 0.2, v) : 0 };
  return {
    bassin: { dz: monte - 0.3 * J * plie, x: 8 * plie },
    torse: { x: 16 * plie - 7 * bras },
    tete: { x: -10 * plie - 9 * bras },
    'bras.G': { x: 45 * recul - 20 * plie * (1 - recul), y: -125 * bras - 10 * plie },
    'bras.D': { x: 45 * recul - 20 * plie * (1 - recul), y: 125 * bras + 10 * plie },
    'avantbras.G': { x: -30 * recul, y: -25 * bras },
    'avantbras.D': { x: -30 * recul, y: 25 * bras },
    'pied.G': patte,
    'pied.D': patte,
  };
}

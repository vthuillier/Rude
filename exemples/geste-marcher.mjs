// Le personnage marche vers l'avant : le pied posé ne glisse pas, le corps avance de ce que la jambe pousse.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-marcher.mjs --duree 4 --parametres '{"cap":60}' --t 0,0.25,0.5,0.75
// Os attendus : bassin, torse, tete, bras, avantbras et pieds (.G et .D). Avec --son, un pas par temps.
// parametres : cadence (pas par seconde sans musique, 2), pas (longueur, en part de la jambe, 0.55), hauteur (du pied levé, dans
// l'unité du modèle), elan (balancement des bras, 1), surPlace (true : marche sans avancer), cap (degrés ; 90 : de profil vers la droite).
export const ancres = ['pied.G', 'pied.D'];
export const avance = true;

const doux = (p) => p * p * (3 - 2 * p);
const APPUI = 0.6; // part du cycle où le pied touche le sol : au-delà de 0.5, les deux se partagent un instant

/** Où est un pied, à la phase c de son cycle (0 : le talon se pose devant). `long` : distance parcourue corps immobile. */
function pied(c, long, haut) {
  c -= Math.floor(c);
  if (c < APPUI) return { dy: long * (c / APPUI - 0.5), dz: 0, x: 0 };
  const u = (c - APPUI) / (1 - APPUI), leve = Math.sin(Math.PI * u);
  // Départ et arrivée à la vitesse du sol : le pied ne traîne ni en décollant ni en se posant.
  const v = (long * (1 - APPUI)) / APPUI;
  const a = 2 * u ** 3 - 3 * u * u + 1, b = u ** 3 - 2 * u * u + u, d = u ** 3 - u * u;
  return { dy: (long / 2) * a - (long / 2) * (1 - a) + v * (b + d), dz: haut * leve ** 1.3, x: 20 * Math.sin(2 * Math.PI * u) };
}

export function pose({ t, son, corps, parametres }) {
  const { cadence = 2, pas = 0.55, elan = 1, surPlace = false } = parametres;
  const hauteur = parametres.hauteur ?? 0.3 * corps.jambe;
  const T = son?.tempo ? 60 / son.tempo : 1 / cadence;
  const depuis = son && Number.isFinite(son.depuisTemps) ? son.depuisTemps : t % T;
  // Position en pas : la partie entière dit quel pied, la fraction où il en est.
  const n = Math.round((t - depuis) / T) + Math.min(1, depuis / T);
  const c = n / 2 - 0.25 + (1 - APPUI) / 2; // le pied gauche est au plus haut au milieu du premier pas
  const long = surPlace ? 0 : pas * corps.jambe;
  const G = pied(c + APPUI, long, hauteur), D = pied(c + APPUI + 0.5, long, hauteur);
  const phase = Math.sin(Math.PI * n); // +1 : pied gauche en l'air ; -1 : pied droit
  return {
    // Le bassin descend quand les jambes s'écartent, remonte en passant au-dessus du pied d'appui.
    bassin: { dz: -corps.jambe * (0.075 - 0.055 * doux(Math.abs(phase))), dx: -0.06 * corps.jambe * phase, y: -3 * phase, z: 5 * phase },
    torse: { z: -9 * phase, y: 2 * phase, x: 4 },
    tete: { z: 4 * phase, x: -2 - 1.5 * Math.cos(2 * Math.PI * n) },
    'bras.G': { x: 26 * elan * phase, y: -8 },
    'bras.D': { x: -26 * elan * phase, y: 8 },
    'avantbras.G': { x: -16 - 16 * elan * Math.max(0, -phase) },
    'avantbras.D': { x: -16 - 16 * elan * Math.max(0, phase) },
    'pied.G': G,
    'pied.D': D,
  };
}

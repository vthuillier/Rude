// Le personnage court : les deux pieds quittent le sol entre deux appuis, le buste penche, les bras pliés pompent.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-courir.mjs --duree 3 --parametres '{"cap":75}' --t 0,0.1,0.2,0.3
// parametres : cadence (pas par seconde, 3 ; avec --son, un pas par temps), pas (longueur d'appui, en part de la jambe, 0.6),
// surPlace (true : court sans avancer), cap (degrés ; 90 : de profil).
export const ancres = ['pied.G', 'pied.D'];
export const avance = true;

const APPUI = 0.34; // moins de 0.5 : entre deux appuis, tout est en l'air

function pied(c, long, haut) {
  c -= Math.floor(c);
  if (c < APPUI) return { dy: long * (c / APPUI - 0.5), dz: 0, x: 0 };
  const u = (c - APPUI) / (1 - APPUI);
  const v = (long * (1 - APPUI)) / APPUI;
  const a = 2 * u ** 3 - 3 * u * u + 1, b = u ** 3 - 2 * u * u + u, d = u ** 3 - u * u;
  // Le talon remonte derrière avant de repasser devant.
  return { dy: (long / 2) * (2 * a - 1) + v * 0.5 * (b + d), dz: haut * Math.sin(Math.PI * u ** 0.75), x: 45 * Math.sin(Math.PI * u) * (1 - u) };
}

export function pose({ t, son, corps, parametres }) {
  const { cadence = 3, pas = 0.6, surPlace = false } = parametres;
  const J = corps.jambe;
  const T = son?.tempo ? 60 / son.tempo : 1 / cadence;
  const depuis = son && Number.isFinite(son.depuisTemps) ? son.depuisTemps : t % T;
  const c = (Math.round((t - depuis) / T) + Math.min(1, depuis / T)) / 2; // en cycles : le gauche se pose à 0
  const long = surPlace ? 0 : pas * J;
  const phase = Math.cos(2 * Math.PI * (c - APPUI / 2)); // +1 : appui gauche ; -1 : appui droit
  // Bas au milieu de l'appui, haut au milieu du vol.
  const vol = -Math.cos(4 * Math.PI * (c - APPUI / 2));
  return {
    bassin: { dz: J * (-0.11 + 0.07 * vol), dx: 0.03 * J * phase, z: -8 * Math.sin(2 * Math.PI * c), x: 6 },
    torse: { x: 9 + 2 * vol, z: 14 * Math.sin(2 * Math.PI * c) },
    tete: { x: -11, z: -5 * Math.sin(2 * Math.PI * c) },
    'bras.G': { x: 45 * Math.cos(2 * Math.PI * (c - APPUI / 2)) - 5, y: -10 },
    'bras.D': { x: -45 * Math.cos(2 * Math.PI * (c - APPUI / 2)) - 5, y: 10 },
    'avantbras.G': { x: -72 + 12 * phase },
    'avantbras.D': { x: -72 - 12 * phase },
    'pied.G': pied(c, long, 0.45 * J),
    'pied.D': pied(c + 0.5, long, 0.45 * J),
  };
}

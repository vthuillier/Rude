// Gestes pour `rude scene3d --gestes danse.mjs` : le personnage salue, danse sur la musique, puis saute.
// Os attendus : ceux de exemples/squelette-renard.json. Demande --son (une piste passée par `rude rythme`).
// parametres : danse et saut (secondes ; saut absent = jamais).
//
// Angles en degrés, dans les axes du personnage au repos :
//   x négatif : un bras pendant va vers l'avant, la tête se relève ; y négatif : le bras gauche s'écarte, y positif : le droit ;
//   z positif : tourne vers sa gauche. dx, dy, dz : déplacement (z vers le haut).
export const ancres = ['pied.G', 'pied.D'];

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };
const onde = (x) => Math.sin(2 * Math.PI * x);

export function pose({ t, duree, son, parametres }) {
  const { danse = 2.5, saut } = parametres;
  const T = son?.tempo ? 60 / son.tempo : 0.5;
  // Position dans la musique, en temps : la partie entière dit de quel côté on danse.
  const depuis = son && Number.isFinite(son.depuisTemps) ? son.depuisTemps : t % T;
  const b = Math.round((t - depuis) / T) + Math.min(1, depuis / T);
  const coup = Math.exp(-depuis * 7);

  const salue = doux(0.2, 0.6, t) * (1 - doux(danse - 0.4, danse, t));
  const s = saut === undefined ? 0 : doux(saut - 0.5, saut - 0.15, t);
  const d = doux(danse - 0.3, danse + 0.2, t) * (1 - s);
  const cote = onde(b / 4 + 0.125); // un côté, puis l'autre, tous les deux temps
  const leve = Math.max(0, onde(b / 4)) ** 2, leveD = Math.max(0, -onde(b / 4)) ** 2;

  // Saut : élan, envol, réception amortie, puis bras en l'air.
  const u = saut === undefined ? -1 : t - saut;
  const vol = u > 0 && u < 0.5 ? 0.38 * (1 - ((u - 0.25) / 0.25) ** 2) : 0;
  const elan = 0.07 * s * (1 - doux(-0.12, 0, u)) + (u >= 0.5 ? 0.14 * Math.exp(-(u - 0.5) * 9) * Math.sin((u - 0.5) * 16) : 0);
  const bras = saut === undefined ? 0 : doux(-0.05, 0.2, u);
  const recul = s * (1 - bras);
  // Queue : lente au repos, sur le tempo en dansant. On mélange deux ondes ; changer la vitesse en route ferait un saut.
  const queue = (retard) => onde(t * 0.8 - retard) * (1 - d) + onde(t / T / 2 - retard) * d;
  const souffle = 0.004 * onde(t / 2.6);

  return {
    bassin: { dx: 0.045 * cote * d, dz: vol - elan - d * 0.035 * (0.35 + 0.65 * coup) + Math.min(0, souffle) - 0.004, y: 5 * cote * d, z: 9 * cote * d },
    dos: { y: -5 * cote * d, x: 5 * recul },
    torse: { y: -4 * cote * d + 2 * salue, z: -14 * cote * d, x: 3 * d * coup + 6 * recul - 4 * bras },
    tete: { y: 8 * salue + 9 * cote * d, z: 5 * onde(t / 3) * (1 - d) + 6 * cote * d, x: 5 * d * coup - 7 * bras + 5 * recul },
    'oreille.G': { y: 7 * salue * onde(t * 1.6) + 9 * coup * d - 12 * (vol > 0 ? onde(u * 2) : 0), x: 5 * d * coup },
    'oreille.D': { y: -5 * salue * onde(t * 1.6 + 0.3) - 9 * coup * d + 12 * (vol > 0 ? onde(u * 2) : 0), x: 5 * d * coup },
    // Le bras gauche salue ; en dansant, chacun se lève à son tour.
    'bras.G': { y: -78 * salue - (14 + 52 * leve) * d - 92 * bras, x: -30 * d * (1 - leve) * (0.5 + 0.5 * cote) + 35 * recul },
    'avantbras.G': { y: (-42 + 16 * onde(t * 1.7)) * salue - 38 * leve * d - 28 * bras, x: -40 * d * (1 - leve) },
    'main.G': { y: 14 * onde(t * 1.7 - 0.12) * salue },
    'bras.D': { y: 6 * salue + (14 + 52 * leveD) * d + 92 * bras, x: -30 * d * (1 - leveD) * (0.5 - 0.5 * cote) + 35 * recul },
    'avantbras.D': { y: 38 * leveD * d + 28 * bras, x: -40 * d * (1 - leveD) },
    queue1: { z: 14 * queue(0) },
    queue2: { z: 12 * queue(0.12) },
    queue3: { z: 12 * queue(0.24) },
    // Le talon se lève du côté opposé au poids du corps ; pendant le saut, les pieds suivent.
    'pied.G': { dz: vol + 0.05 * leveD * d, x: 14 * leveD * d + (vol > 0 ? 18 : 0) * Math.min(1, vol * 8) },
    'pied.D': { dz: vol + 0.05 * leve * d, x: 14 * leve * d + (vol > 0 ? 18 : 0) * Math.min(1, vol * 8) },
  };
}

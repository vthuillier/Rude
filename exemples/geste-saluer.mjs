// Le personnage salue de la main, pour dire bonjour ou au revoir.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-saluer.mjs --duree 3 --t 0,0.8,1.1,2.8
// Os attendus : bassin, torse, tete, bras, avantbras et main (.G et .D), pieds (exemples/squelette-renard.json).
// parametres : bras ('gauche' ou 'droit'), debut (seconde du lever, 0.2), fin (seconde où le bras redescend ; la fin du plan), cadence (2 allers-retours par seconde).
export const ancres = ['pied.G', 'pied.D'];

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };
const onde = (x) => Math.sin(2 * Math.PI * x);

export function pose({ t, duree, son, parametres }) {
  const { bras = 'gauche', debut = 0.2, fin = duree, cadence = 2 } = parametres;
  const [c, s] = bras === 'droit' ? ['D', -1] : ['G', 1]; // s : sens des angles, en miroir pour le bras droit
  const leve = doux(debut, debut + 0.45, t) * (1 - doux(fin - 0.35, fin, t));
  const main = onde((t - debut) * cadence);
  const coup = son && Number.isFinite(son.depuisTemps) ? Math.exp(-son.depuisTemps * 7) : 0;
  const souffle = 0.004 * onde(t / 2.6);
  return {
    bassin: { dz: souffle - 0.006 - 0.02 * coup, y: 2 * s * leve },
    torse: { y: 3 * s * leve, x: -2 * leve },
    tete: { y: 9 * s * leve + 1.5 * main * leve, x: -3 * leve },
    [`bras.${c}`]: { y: -s * (82 + 3 * main) * leve, x: -10 * leve },
    [`avantbras.${c}`]: { y: -s * (66 + 22 * main) * leve },
    [`main.${c}`]: { y: -s * 14 * onde((t - debut) * cadence - 0.12) * leve },
  };
}

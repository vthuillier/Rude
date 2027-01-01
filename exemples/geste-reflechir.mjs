// Le personnage réfléchit : une main au menton, l'autre bras en travers du ventre, le regard en l'air, le poids sur une jambe.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-reflechir.mjs --duree 4 --t 0,0.7,2,3.5
// parametres : debut (0.3), fin (seconde où les bras retombent ; jamais par défaut), bras ('gauche' ou 'droit'),
// menton ([x, y, z] du poignet quand la main touche le menton, repère de l'image de rude articuler : à régler si la main manque le visage).
export const ancres = ['pied.G', 'pied.D'];

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };
const mele = (g, k) => ({ x: g.x * k, y: g.y * k, z: g.z * k });

export function pose({ t, corps, parametres }) {
  const { debut = 0.3, fin = Infinity, bras = 'gauche' } = parametres;
  const [c, a, s] = bras === 'droit' ? ['D', 'G', -1] : ['G', 'D', 1];
  const reste = fin === Infinity ? 1 : 1 - doux(fin - 0.5, fin, t);
  const va = doux(debut, debut + 0.65, t) * reste;
  const croise = doux(debut + 0.1, debut + 0.7, t) * reste;
  const [ex, ey, ez] = corps.os[`bras.${c}`];
  const [, ty, tz] = corps.os.tete;
  // Le poignet sous le menton : la main finit le chemin.
  const menton = parametres.menton ?? [0.25 * ex, Math.min(ey, ty) - 0.55 * corps.bras, tz - 0.36 * corps.bras];
  const haut = corps.viser(c, [menton[0], menton[1], menton[2]], [s * 0.3, -0.2, -1], [-s * 0.45, 0, 0.9]);
  const bas = corps.viser(a, [s * 0.05 * Math.abs(ex), ey - 0.55 * corps.bras, ez - 0.7 * corps.bras], [-s, 0, -0.6]);
  const songe = doux(debut + 0.8, debut + 1.3, t) * reste;
  const tapote = Math.max(0, Math.sin((t - debut - 1.2) * 9)) * songe * (Math.sin((t - debut) * 1.7) > 0.3 ? 1 : 0);
  return {
    bassin: { dx: -0.05 * corps.jambe * s * va, y: -3 * s * va, dz: -0.008 + 0.003 * Math.sin(2 * Math.PI * t / 3.2) },
    torse: { y: 3 * s * va, x: -2 * va },
    tete: { y: -9 * s * va, x: -8 * va + 3 * Math.sin(t * 1.3) * songe, z: -s * (7 + 5 * Math.sin(t * 0.9)) * songe },
    [`bras.${c}`]: mele(haut.bras, va),
    [`avantbras.${c}`]: mele(haut.avantbras, va),
    [`main.${c}`]: { ...mele(haut.main, va), x: haut.main.x * va - 8 * tapote },
    [`bras.${a}`]: mele(bas.bras, croise),
    [`avantbras.${a}`]: mele(bas.avantbras, croise),
  };
}

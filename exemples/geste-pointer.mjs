// Le personnage tend le bras et désigne quelque chose à côté de lui (un titre, un panneau, un objet), puis le suit du regard.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-pointer.mjs --duree 3 --parametres '{"hauteur":20}' --t 0,0.6,1.5,2.8
// Os attendus : bassin, torse, tete, bras, avantbras et main (.G et .D), pieds.
// parametres : bras ('gauche' : vers la droite de l'image, ou 'droit'), hauteur (degrés au-dessus ou au-dessous de l'horizontale, 10),
// debut (0.3), fin (seconde où le bras redescend ; jamais par défaut).
export const ancres = ['pied.G', 'pied.D'];

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };

export function pose({ t, son, parametres }) {
  const { bras = 'gauche', hauteur = 10, debut = 0.3, fin = Infinity } = parametres;
  const [c, autre, s] = bras === 'droit' ? ['D', 'G', -1] : ['G', 'D', 1];
  const reste = fin === Infinity ? 1 : 1 - doux(fin - 0.35, fin, t);
  // Un petit élan en sens contraire, puis le bras part et dépasse un peu avant de se poser.
  const elan = doux(debut - 0.25, debut, t) * (1 - doux(debut, debut + 0.15, t));
  const va = doux(debut, debut + 0.4, t) * reste;
  const u = t - debut - 0.4;
  const rebond = u > 0 ? 5 * Math.exp(-u * 6) * Math.sin(u * 18) * reste : 0;
  const coup = son && Number.isFinite(son.depuisTemps) ? Math.exp(-son.depuisTemps * 7) : 0;
  return {
    bassin: { dz: -0.006 - 0.02 * coup - 0.02 * elan, y: 3 * s * va, z: 6 * s * va },
    torse: { z: 9 * s * va - 6 * s * elan, y: 4 * s * va },
    tete: { z: 18 * s * va, y: 6 * s * va, x: -hauteur * 0.25 * va },
    [`bras.${c}`]: { y: -s * ((68 + hauteur) * va - 10 * elan + rebond), x: -18 * va },
    [`avantbras.${c}`]: { y: s * (6 * va - 25 * elan) },
    [`main.${c}`]: { y: s * 4 * va },
    [`bras.${autre}`]: { y: s * 9 * va, x: 6 * va },
  };
}

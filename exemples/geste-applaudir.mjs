// Le personnage applaudit, les mains devant la poitrine.
//   rude scene3d <projet> --glb medias/x-articule.glb --gestes geste-applaudir.mjs --duree 3 --t 0,0.8,0.93,2.9
// parametres : debut (0.2), fin (seconde où les bras sont retombés ; la fin du plan), cadence (claquements par seconde, 3.2 ;
// avec --son, un par temps), ecart (entre les poignets au contact, en part de la largeur d'épaules, 0.34 : à augmenter pour de grosses mains).
export const ancres = ['pied.G', 'pied.D'];

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };
const mele = (g, k) => ({ x: g.x * k, y: g.y * k, z: g.z * k });

export function pose({ t, duree, son, corps, parametres }) {
  const { debut = 0.2, fin = duree, cadence = 3.2, ecart = 0.34 } = parametres;
  const T = son?.tempo ? 60 / son.tempo : 1 / cadence;
  const depuis = son && Number.isFinite(son.depuisTemps) ? son.depuisTemps : ((t - debut) % T + T) % T;
  const leve = doux(debut, debut + 0.45, t) * (1 - doux(fin - 0.4, fin, t));
  // Les mains s'écartent sans hâte et se referment sec.
  const u = Math.min(1, depuis / T);
  const ouvert = doux(0, 0.6, u) * (1 - doux(0.7, 1, u));
  const choc = Math.exp(-depuis * 14) * leve;
  const epaules = corps.os['bras.G'][0] * 2;
  const bras = (cote, s) => {
    const epaule = corps.os[`bras.${cote}`];
    const cible = [s * epaules * (ecart / 2 + 0.42 * ouvert), epaule[1] - 0.68 * corps.bras, epaule[2] - 0.33 * corps.bras + 0.05 * corps.bras * ouvert];
    // Les doigts montent vers l'avant : les paumes se rencontrent à plat, sans que les doigts se croisent.
    return corps.viser(cote, cible, [s * 0.5, 0.2, -1], [-s * 0.15, -0.55, 0.8]);
  };
  const g = bras('G', 1), d = bras('D', -1);
  return {
    bassin: { dz: -0.008 - 0.012 * choc },
    torse: { x: 2 * leve + 2.5 * choc },
    tete: { x: 4 * choc - 2 * leve, y: 6 * Math.sin((t - debut) * 2.3) * leve },
    'bras.G': mele(g.bras, leve),
    'avantbras.G': mele(g.avantbras, leve),
    'bras.D': mele(d.bras, leve),
    'avantbras.D': mele(d.avantbras, leve),
    'main.G': mele(g.main, leve),
    'main.D': mele(d.main, leve),
  };
}

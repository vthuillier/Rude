// Calque `code` avec anime.js : titre en cascade de lettres, barres à ressort, soulignement, puis sortie.
// À copier dans projets/<nom>/ puis : { "type": "code", "module": "cascade.mjs", "parametres": { … } }
// parametres : titre, barres [{ nom, valeur }], couleur, accent. Tout est facultatif.
import { animer, spring, stagger } from 'rude/anime';

const BARRES = [{ nom: 'Lun', valeur: 35 }, { nom: 'Mar', valeur: 55 }, { nom: 'Mer', valeur: 48 }, { nom: 'Jeu', valeur: 80 }, { nom: 'Ven', valeur: 100 }];

// Une timeline par contenu et par durée, construite à la première image puis réutilisée.
const faites = new Map();

function preparer(nLettres, nBarres, duree) {
  const cle = `${nLettres}/${nBarres}/${duree}`;
  let a = faites.get(cle);
  if (a) return a;
  // Les valeurs vont de 0 à 1 : la timeline ne dépend pas de la taille du cadre.
  const cibles = {
    lettres: Array.from({ length: nLettres }, () => ({ chute: 1, opacite: 0 })),
    barres: Array.from({ length: nBarres }, () => ({ pousse: 0, etiquette: 0 })),
    trait: { longueur: 0 },
    scene: { opacite: 1, monte: 0 },
  };
  // Positions en secondes, et non « -=0.4 » : un ressort ne s'immobilise que bien après être arrivé à l'œil.
  a = animer(cibles, (tl, { lettres, barres, trait, scene }) => {
    tl.add(lettres, { chute: 0, duration: 0.7, ease: spring({ bounce: 0.45, duration: 0.5 }), delay: stagger(0.045) }, 0.1)
      .add(lettres, { opacite: 1, duration: 0.2, ease: 'linear', delay: stagger(0.045) }, 0.1)
      .add(trait, { longueur: 1, duration: 0.5, ease: 'inOut(3)' }, 0.6)
      .add(barres, { pousse: 1, ease: spring({ bounce: 0.35, duration: 0.6 }), delay: stagger(0.12) }, 0.9)
      .add(barres, { etiquette: 1, duration: 0.3, delay: stagger(0.12) }, '<<+=0.15')
      // La sortie finit avec le calque.
      .add(scene, { opacite: 0, monte: 1, duration: 0.4, ease: 'in(3)' }, Math.max(0, duree - 0.45));
  });
  faites.set(cle, a);
  return a;
}

export function dessiner(ctx, { t, duree, largeur: L, hauteur: H, parametres }) {
  const { titre = 'Ça pousse !', barres = BARRES, couleur = '#ffffff', accent = '#ffb020' } = parametres;
  const signes = Array.from(titre);
  const a = preparer(signes.length, barres.length, duree)(t);
  const petit = Math.min(L, H);
  const paysage = L > H;

  ctx.globalAlpha = a.scene.opacite;
  ctx.translate(0, -a.scene.monte * petit * 0.08);

  // Titre, réduit s'il déborde.
  let px = petit * 0.12;
  ctx.font = `800 ${px}px Poppins`;
  px *= Math.min(1, (L * 0.86) / ctx.measureText(titre).width);
  ctx.font = `800 ${px}px Poppins`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const large = ctx.measureText(titre).width;
  const gauche = (L - large) / 2;
  const base = H * (paysage ? 0.23 : 0.27);
  ctx.fillStyle = couleur;
  signes.forEach((signe, i) => {
    const l = a.lettres[i];
    // La mesure du début du titre garde le crénage de la ligne entière.
    const x = gauche + ctx.measureText(signes.slice(0, i).join('')).width;
    ctx.globalAlpha = a.scene.opacite * l.opacite;
    ctx.fillText(signe, x, base - l.chute * px * 0.9);
  });

  ctx.globalAlpha = a.scene.opacite;
  ctx.fillStyle = accent;
  if (a.trait.longueur > 0) {
    ctx.beginPath();
    ctx.roundRect(gauche, base + px * 0.38, large * a.trait.longueur, px * 0.12, px * 0.06);
    ctx.fill();
  }

  // Barres : la plus haute valeur remplit la hauteur prévue.
  const sommet = Math.max(1e-9, ...barres.map((b) => b.valeur));
  const zone = L * (paysage ? 0.6 : 0.8);
  const pas = zone / barres.length;
  const sol = H * (paysage ? 0.86 : 0.72);
  const haut = H * (paysage ? 0.42 : 0.3);
  const taille = Math.min(petit * 0.042, pas * 0.34);
  ctx.textAlign = 'center';
  barres.forEach((b, i) => {
    const { pousse, etiquette } = a.barres[i];
    const x = (L - zone) / 2 + pas * (i + 0.5);
    const h = Math.max(0, (b.valeur / sommet) * haut * pousse);
    const epaisseur = pas * 0.64;
    ctx.globalAlpha = a.scene.opacite;
    ctx.fillStyle = accent;
    if (h > 0) {
      ctx.beginPath();
      ctx.roundRect(x - epaisseur / 2, sol - h, epaisseur, h, Math.min(epaisseur * 0.2, h / 2));
      ctx.fill();
    }
    ctx.globalAlpha = a.scene.opacite * etiquette;
    ctx.fillStyle = couleur;
    ctx.font = `700 ${taille}px Poppins`;
    ctx.fillText(String(Math.round(b.valeur * etiquette)), x, sol - h - taille * 0.5);
    ctx.font = `500 ${taille}px Poppins`;
    ctx.fillText(b.nom, x, sol + taille * 1.5);
  });
}

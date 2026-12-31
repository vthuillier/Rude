// Motion design avec `rude/infographie` : trois cartes en cascade, mise en avant, plongée de la caméra, puis
// glissade jusqu'à une fenêtre où l'on tape, avec jauge et compteur ; des tuiles en arrière et en avant-plan
// donnent la parallaxe. Huit secondes, sans aucun fichier image.
// À copier dans projets/<nom>/ puis : { "type": "code", "module": "infographie.mjs", "debut": 0, "duree": 8 }
//
// Pour caler la scène sur une voix : const mot = quand(import.meta.url, 'medias/voix.wav.json'), puis
// `debut: mot('écrire')`. Pour des icônes : { type: 'icone', source: 'medias/idee.png', tuile: true }.
// La scène est composée deux fois, en largeur et en hauteur : un seul module pour le 16:9 et le 9:16.
import { cascade, infographie } from 'rude/infographie';

/** Pictogramme au trait sur une tuile en dégradé : un `dessin` de 130 unités (`l` et `h` évitent de flouter tout le cadre). */
const picto = (points, plein = []) => (ctx) => {
  const g = ctx.createLinearGradient(-65, -65, 65, 65);
  g.addColorStop(0, '#ffb35c');
  g.addColorStop(1, '#ee560c');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(-65, -65, 130, 130, 34);
  ctx.fill();
  ctx.strokeStyle = ctx.fillStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.lineCap = ctx.lineJoin = 'round';
  for (const ligne of points) {
    ctx.beginPath();
    ligne.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  }
  for (const [x, y, r] of plein) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  }
};

const ETAPES = [
  { nom: 'Idée', detail: 'une phrase suffit', dessin: picto([[[-12, 22], [12, 22]], [[-9, 38], [9, 38]]], [[0, -12, 27]]) },
  { nom: 'Écrire', detail: 'l’IA propose', dessin: picto([[[-18, -24], [-40, 0], [-18, 24]], [[18, -24], [40, 0], [18, 24]], [[8, -32], [-8, 32]]]) },
  { nom: 'Publier', detail: 'tu valides', dessin: picto([[[0, 36], [0, -34]], [[-27, -8], [0, -35], [27, -8]]]) },
];

function scene(paysage) {
  // La fenêtre attend plus loin : à droite en paysage, plus bas en hauteur.
  const ici = paysage ? { x: 2300, y: 0 } : { x: 0, y: 2400 };
  const cartes = ETAPES.map((etape, i) => ({
    type: 'carte',
    ...(paysage ? { x: (i - 1) * 480, y: 70, l: 430, h: 440 } : { x: 0, y: -300 + i * 310, l: 840, h: 270 }),
    etats: i === 1 ? [{ t: 1.9, actif: 1, echelle: 1.06 }] : [{ t: 1.9, opacite: 0.45, echelle: 0.96 }],
    enfants: [
      { type: 'dessin', dessiner: etape.dessin, l: 130, h: 130, ...(paysage ? { x: 0, y: -75 } : { x: -200, y: 0 }) },
      { type: 'texte', texte: etape.nom, taille: 56, graisse: 700, ...(paysage ? { y: 70 } : { x: -85, y: -28, alignement: 'gauche' }) },
      { type: 'texte', texte: etape.detail, taille: 32, graisse: 500, couleur: 'texteDoux', ...(paysage ? { y: 140 } : { x: -85, y: 45, alignement: 'gauche' }) },
    ],
  }));

  const large = paysage ? 1120 : 940;
  const haut = paysage ? 580 : 700;
  // Hauteurs dans la fenêtre : la demande, les deux coches, puis l'avancement.
  const [demande, pret, tests, legende, barre] = paysage ? [-150, -55, 20, 125, 190] : [-200, -75, 15, 170, 245];
  const gauche = -large / 2 + 64;
  const coche = (texte, y, debut) => ({
    type: 'groupe', x: gauche + 22, y, debut, entree: 'glisse', sens: 'droite',
    enfants: [
      { type: 'coche', taille: 44, trace: 0, etats: [{ t: debut + 0.1, duree: 0.5, trace: 1 }] },
      { type: 'texte', texte, x: 44, taille: 34, graisse: 500, alignement: 'gauche' },
    ],
  });
  const fenetre = {
    type: 'fenetre', titre: 'assistant', ...ici, l: large, h: haut, debut: 3, entree: 'aucune',
    enfants: [
      { type: 'texte', texte: 'Ajoute la page de connexion.', x: gauche, y: demande, taille: paysage ? 52 : 46, alignement: 'gauche', debut: 3.3, frappe: 24 },
      coche('Formulaire prêt', pret, 4.9),
      coche('Tests au vert', tests, 5.5),
      { type: 'texte', texte: 'Avancement', x: gauche, y: legende, taille: 30, graisse: 500, couleur: 'texteDoux', alignement: 'gauche' },
      { type: 'compteur', x: -gauche, y: legende - 4, taille: 46, apres: ' %', alignement: 'droite', accent: true, etats: [{ t: 3.8, duree: 2.4, valeur: 100 }] },
      { type: 'jauge', y: barre, l: large - 128, h: 26, etats: [{ t: 3.8, duree: 2.4, valeur: 1 }] },
    ],
  };

  // Tuiles de décor : loin derrière (profondeur > 0) et tout près (< 0), floues. Elles glissent à d'autres vitesses.
  const tuile = (x, y, profondeur, taille, reste) => ({ type: 'carte', x, y, profondeur, l: taille, h: taille, flotte: 14, entree: 'aucune', ...reste });
  const motif = (i, taille) => [{ type: 'dessin', dessiner: ETAPES[i % ETAPES.length].dessin, l: 130, h: 130, echelle: taille / 220 }];
  const decor = (paysage
    ? [[-1500, -700, 1.1, 220], [1100, 800, 1.4, 260], [2500, -900, 1.2, 240], [4300, 500, 1.6, 300]]
    : [[-800, -1500, 1.1, 220], [850, 500, 1.4, 260], [-900, 2600, 1.2, 240], [800, 4300, 1.6, 300]]
  ).map(([x, y, p, c], i) => tuile(x, y, p, c, { flou: 3, opacite: 0.55, enfants: motif(i, c) }));
  const devant = (paysage
    ? [[-660, 330], [ici.x + 440, 230]]
    : [[-350, 640], [ici.x - 250, ici.y + 420]]
  ).map(([x, y]) => tuile(x, y, -0.35, 150, { flou: 14, opacite: 0.6, actif: 0.7 }));

  return infographie(import.meta.url, {
    derive: true,
    // Un fond un peu plus clair que celui par défaut : après encodage, le bleu nuit paraît noir.
    theme: { fond: ['#1a3563', '#0a1630'] },
    camera: [
      // Plongée sur la carte mise en avant, puis glissade vers la fenêtre et recul.
      { t: 1.9, duree: 1.3, zoom: 1.14 },
      { t: 3.1, duree: 1.2, ...ici, zoom: 1 },
      { t: 4.3, duree: 2, ...ici, y: ici.y - 30, zoom: paysage ? 1.3 : 1.1 },
      { t: 6.6, duree: 1.4, ...ici, zoom: paysage ? 1.12 : 1 },
    ],
    elements: [
      ...decor,
      { type: 'texte', texte: 'Trois étapes, c’est tout', y: paysage ? -330 : -610, taille: paysage ? 82 : 68, graisse: 700, debut: 0.1 },
      { type: 'trait', y: paysage ? -250 : -535, points: [[-130, 0], [130, 0]], epaisseur: 10, accent: true, trace: 0, etats: [{ t: 0.55, duree: 0.6, trace: 1 }] },
      ...cascade(cartes, { debut: 0.35, pas: 0.18 }),
      fenetre,
      ...devant,
    ],
  });
}

const paysage = scene(true);
const hauteur = scene(false);

export const dessiner = (ctx, infos) => (infos.largeur >= infos.hauteur ? paysage : hauteur)(ctx, infos);

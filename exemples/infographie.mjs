// Motion design avec `rude/infographie` : trois cartes en cascade, mise en avant, plongée de la caméra, puis
// glissade jusqu'à une fenêtre où l'on tape, avec jauge et compteur ; des tuiles en arrière et en avant-plan
// donnent la parallaxe. Huit secondes, sans aucun fichier image : les icônes sont dessinées (`rude icones`).
// À copier dans projets/<nom>/ puis : { "type": "code", "module": "infographie.mjs", "debut": 0, "duree": 8 }
//
// Pour caler la scène sur une voix : const mot = quand(import.meta.url, 'medias/voix.wav.json'), puis
// `debut: mot('écrire')`. La scène est composée deux fois, en largeur et en hauteur : un seul module pour le 16:9 et le 9:16.
import { cascade, infographie } from 'rude/infographie';

const ETAPES = [
  { nom: 'Idée', detail: 'une phrase suffit', icone: 'ampoule' },
  { nom: 'Écrire', detail: 'l’IA propose', icone: 'crayon' },
  { nom: 'Publier', detail: 'tu valides', icone: 'fusee' },
];
const icone = (nom, taille, reste) => ({ type: 'icone', nom, rendu: 'tuile', taille, ...reste });

function scene(paysage) {
  // La fenêtre attend plus loin : à droite en paysage, plus bas en hauteur.
  const ici = paysage ? { x: 2300, y: 0 } : { x: 0, y: 2400 };
  const cartes = ETAPES.map((etape, i) => ({
    type: 'carte',
    ...(paysage ? { x: (i - 1) * 570, y: 90, l: 530, h: 580 } : { x: 0, y: -300 + i * 365, l: 920, h: 335 }),
    etats: i === 1 ? [{ t: 1.9, actif: 1, echelle: 1.05 }] : [{ t: 1.9, opacite: 0.6, echelle: 0.95 }],
    enfants: [
      icone(etape.icone, paysage ? 250 : 230, paysage ? { y: -105 } : { x: -295 }),
      { type: 'texte', texte: etape.nom, taille: 82, graisse: 700, ...(paysage ? { y: 118 } : { x: -135, y: -30, alignement: 'gauche' }) },
      { type: 'texte', texte: etape.detail, taille: 44, graisse: 500, couleur: 'texteDoux', ...(paysage ? { y: 210 } : { x: -135, y: 60, alignement: 'gauche' }) },
    ],
  }));

  const large = paysage ? 1400 : 980;
  const haut = paysage ? 760 : 940;
  // Hauteurs dans la fenêtre : la demande, les deux coches, puis l'avancement.
  const [demande, pret, tests, legende, barre] = paysage ? [-200, -75, 40, 180, 270] : [-270, -100, 40, 240, 345];
  const gauche = -large / 2 + 64;
  const corps = paysage ? 50 : 54;
  const coche = (texte, y, debut) => ({
    type: 'groupe', x: gauche + 32, y, debut, entree: 'glisse', sens: 'droite',
    enfants: [
      { type: 'coche', taille: 64, trace: 0, etats: [{ t: debut + 0.1, duree: 0.5, trace: 1 }] },
      { type: 'texte', texte, x: 62, taille: corps, graisse: 500, alignement: 'gauche' },
    ],
  });
  const fenetre = {
    type: 'fenetre', titre: 'assistant', ...ici, l: large, h: haut, debut: 3, entree: 'aucune',
    enfants: [
      { type: 'texte', texte: 'Ajoute la page de connexion.', x: gauche, y: demande, taille: paysage ? 70 : 62, largeurMax: large - 128, alignement: 'gauche', debut: 3.3, frappe: 24 },
      coche('Formulaire prêt', pret, 4.9),
      coche('Tests au vert', tests, 5.5),
      { type: 'texte', texte: 'Avancement', x: gauche, y: legende, taille: 42, graisse: 500, couleur: 'texteDoux', alignement: 'gauche' },
      { type: 'compteur', x: -gauche, y: legende - 6, taille: 70, apres: ' %', alignement: 'droite', accent: true, etats: [{ t: 3.8, duree: 2.4, valeur: 100 }] },
      { type: 'jauge', y: barre, l: large - 128, h: 38, etats: [{ t: 3.8, duree: 2.4, valeur: 1 }] },
    ],
  };

  // Tuiles de décor : loin derrière (profondeur > 0) et tout près (< 0), floues. Elles glissent à d'autres vitesses.
  const decor = (paysage
    ? [[-1900, -760, 1.1, 320], [1900, 1150, 1.4, 360], [2900, -1100, 1.2, 340], [4600, 600, 1.6, 400]]
    : [[-800, -1600, 1.1, 320], [1150, 2000, 1.4, 360], [-900, 2600, 1.2, 340], [800, 4300, 1.6, 400]]
  ).map(([x, y, profondeur, taille], i) => icone(ETAPES[i % 3].icone, taille, { x, y, profondeur, flou: 3, opacite: 0.5, flotte: 14, entree: 'aucune', trace: 1 }));
  const devant = (paysage
    ? [[-720, 370], [ici.x + 640, 340]]
    : [[-380, 660], [ici.x - 280, ici.y + 500]]
  ).map(([x, y], i) => icone(ETAPES[i].icone, 170, { x, y, profondeur: -0.35, flou: 14, opacite: 0.55, flotte: 14, entree: 'aucune', trace: 1 }));

  return infographie(import.meta.url, {
    derive: true,
    // Un fond un peu plus clair que celui par défaut : après encodage, le bleu nuit paraît noir.
    theme: { fond: ['#1a3563', '#0a1630'], carte: '#1f3157' },
    camera: [
      // Plongée sur la carte mise en avant, puis glissade vers la fenêtre et recul.
      { t: 1.9, duree: 1.3, zoom: paysage ? 1.07 : 1.04 },
      { t: 3.1, duree: 1.2, ...ici, zoom: 1 },
      { t: 4.3, duree: 2, ...ici, y: ici.y - 30, zoom: paysage ? 1.12 : 1.05 },
      { t: 6.6, duree: 1.4, ...ici, zoom: 1 },
    ],
    elements: [
      ...decor,
      { type: 'texte', texte: 'Trois étapes, c’est tout', y: paysage ? -385 : -630, taille: paysage ? 104 : 80, graisse: 700, debut: -0.2 },
      { type: 'trait', y: paysage ? -300 : -550, points: [[-160, 0], [160, 0]], epaisseur: 12, accent: true, trace: 0, etats: [{ t: 0.4, duree: 0.6, trace: 1 }] },
      ...cascade(cartes, { debut: 0, pas: 0.2 }),
      fenetre,
      ...devant,
    ],
  });
}

const paysage = scene(true);
const hauteur = scene(false);

export const dessiner = (ctx, infos) => (infos.largeur >= infos.hauteur ? paysage : hauteur)(ctx, infos);

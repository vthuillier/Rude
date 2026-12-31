// Les blocs composés de `rude/infographie` l'un après l'autre : liste, graphique, code, conversation. 16 secondes,
// aucun fichier. À copier dans projets/<nom>/ puis : { "type": "code", "module": "habillage-blocs.mjs", "debut": 0, "duree": 16 }
// Pour caler sur la voix, remplacer les nombres par quand(...)('mot') : `debut`, `temps` (liste, tableau,
// chronologie), `t` des messages et des lignes de terminal.
import { infographie } from 'rude/infographie';

const titre = (texte, debut, fin) => ({ type: 'texte', texte, y: -400, taille: 62, graisse: 700, largeurMax: 960, debut, fin });

export const dessiner = infographie(import.meta.url, {
  derive: true,
  theme: { fond: ['#1a3563', '#0a1630'] },
  elements: [
    titre('Trois choses à savoir', 0, 4),
    { type: 'liste', numeros: true, y: 40, l: 880, fin: 4, items: ['Filme sans t’arrêter', 'Dépose le fichier', 'Relis, puis publie'] },
    titre('Temps de montage', 4, 8),
    { type: 'barres', y: 60, l: 880, h: 520, debut: 4, fin: 8, valeurs: [360, 140, 20], etiquettes: ['À la main', 'Assisté', 'Rude'], apres: ' min', enAvant: 3 },
    titre('Ce qui se passe dessous', 8, 12),
    {
      type: 'code', y: 40, l: 960, langage: 'ts', titre: 'couper.ts', debut: 8, fin: 12, frappe: 60, enAvant: [3],
      code: 'const silences = await analyser(rush);\n\nconst gardes = silences.filter(\n  (s) => s.duree > 0.6,\n);',
    },
    titre('Il suffit de demander', 12, 16),
    {
      type: 'bulles', y: 80, l: 860, taille: 44, debut: 12,
      messages: [{ texte: 'Monte ma vidéo de vacances', cote: 'droite', t: 12.2 }, { texte: 'C’est parti ! Je commence par les silences.', t: 13.8 }],
    },
  ],
});

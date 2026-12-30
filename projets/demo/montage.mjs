import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const D = '/Volumes/SSD/Documents/Projets/Rude/projets/demo/';
const p = JSON.parse(readFileSync(D + 'projet.json'));
const fiche = (n) => JSON.parse(readFileSync(D + `medias/${n}.wav.json`));
const deb = { a1: 0.3, a2: 3.2, a3: 9.1, a4: 14.1, a4c: 15.7, a4b: 18.7, a5: 21.9, a6: 25.4, a7: 30.1 };
const fin = (v) => deb[v] + fiche(v).duree;
const HD = existsSync(D + 'medias/renard-hd.mp4');
const mot = (v, m) => fiche(v).mots.find((x) => x.texte.toLowerCase().startsWith(m)).debut + deb[v];
const pop = { effet: 'rebond', duree: 0.45 }, out = { effet: 'fondu', duree: 0.2 };
const ombre = { couleur: 'rgba(0,0,0,0.6)', flou: 0.02, dy: 0.006 };
const titre = (id, texte, debut, fin, r = {}) => ({ id, type: 'texte', texte, police: 'Anton', taille: 0.12, couleur: '#ffffff', ombre, largeurMax: 0.86, interligne: 1.15, y: 0.2, debut, duree: fin - debut, entree: pop, sortie: out, ...r });
const clip = process.argv[2] === 'clip';
const langues = [['Bonjour', '#ff8a3d', -4], ['Hello', '#38d6c4', 3], ['Hola', '#ffd166', -2], ['Guten Tag', '#c792ff', 4]];
const t5 = [mot('a5', 'les'), mot('a5', 'suivent'), mot('a5', 'chaque'), mot('a5', 'se')];
p.duree = 32.6;
p.calques = [
  { id: 'p1-bureau', type: 'image', source: 'medias/atelier-nuit.png', debut: 0, duree: 3.4, camera: { de: { zoom: 1.05, x: 0.5, y: 0.5 }, a: { zoom: 1.45, x: 0.5, y: 0.58 }, courbe: 'douce' } },
  { id: 'p1-demande', type: 'texte', texte: '« Fais-moi une vidéo. »', police: 'Poppins', graisse: 600, taille: 0.062, couleur: '#0b1420', fond: { couleur: '#ffffff', marge: 0.035, arrondi: 0.045 }, largeurMax: 0.8, animation: 'machine', cadence: 0.055, y: 0.24, debut: 0, duree: 3.1, sortie: out },
  { id: 'p2-fond', type: 'forme', forme: 'rectangle', largeur: 1, hauteur: 1, degrade: { angle: 60, couleurs: ['#ff8a3d', '#d9376e'] }, debut: 3.0, duree: 6.2, entree: { effet: 'glisser-haut', duree: 0.35 } },
  { id: 'p2-renard', type: 'image', source: 'medias/renard.png', largeur: 0.84, hauteur: 0.4725, arrondi: 0.06, y: 0.48, debut: 3.2, duree: 6.0, entree: pop, camera: { de: { zoom: 1.3, x: 0.5, y: 0.35 }, a: { zoom: 1, x: 0.5, y: 0.5 }, courbe: 'sortie' }, cles: { rotation: [{ t: 0, v: -3 }, { t: 6, v: 2, courbe: 'douce' }] } },
  titre('p2-titre', 'UNE IMAGE', mot('a2', 'une'), 9.0, { y: 0.17 }),
  { id: 'p3-3d', type: 'video', source: HD ? 'medias/renard-hd.mp4' : 'medias/renard-tourne.mp4', debut: 8.8, duree: 5.6, entree: { effet: 'balayage-droite', duree: 0.35 } },
  titre('p3-titre', 'EN 3D', mot('a3', 'volume'), 14.0, { y: 0.17, couleur: HD ? '#d9376e' : '#ffffff', ombre: HD ? undefined : ombre }),
  { id: 'p4-planete', type: 'video', source: 'medias/renard-clip-fluide.mp4', vitesse: 0.84, debut: 13.95, duree: 4.5, entree: { effet: 'zoom', duree: 0.35 } },
  { id: 'p4b-planete', type: 'image', source: 'medias/renard-planete.png', debut: 18.05, duree: 3.95, entree: { effet: 'fondu', duree: 0.35 }, camera: { de: { zoom: 1.02, x: 0.5, y: 0.5 }, a: { zoom: 1.1, x: 0.5, y: 0.35 } } },
  { id: 'p4-pistes', type: 'code', module: 'onde.mjs', parametres: { pistes: [
    { nom: 'Voix 1', couleur: '#ff8a3d', debut: 0, parle: [[0, fin('a4') - 14.1], [deb.a4b - 14.1, fin('a4b') - 14.1]] },
    { nom: 'Voix 2', couleur: '#c792ff', debut: deb.a4c - 14.1, parle: [[deb.a4c - 14.1, fin('a4c') - 14.1]] },
    { nom: 'Musique', couleur: '#38d6c4', debut: mot('a4b', 'musique') - 14.1 },
    { nom: 'Ambiance', couleur: '#ffd166', debut: mot('a4b', 'ambiance') - 14.1 }] }, debut: 14.1, duree: 7.8, sortie: out },
  { id: 'p5-fond', type: 'image', source: 'medias/planete.png', debut: 21.7, duree: 3.8, flou: 0.012, entree: { effet: 'glisser-gauche', duree: 0.35 }, camera: { de: { zoom: 1.1, x: 0.4, y: 0.4 }, a: { zoom: 1.25, x: 0.6, y: 0.4 } } },
  ...langues.map(([texte, couleur, rotation], i) => titre(`p5-${i}`, texte, t5[i], 25.3, { police: 'Poppins', graisse: 800, taille: 0.085, couleur: '#0b1420', ombre: undefined, fond: { couleur, marge: 0.03, arrondi: 0.035 }, x: i % 2 ? 0.62 : 0.38, y: 0.2 + i * 0.105, rotation })),
  { id: 'p6-bureau', type: 'image', source: 'medias/atelier-nuit.png', debut: 25.1, duree: 5.0, entree: { effet: 'fondu', duree: 0.4 }, camera: { de: { zoom: 1.7, x: 0.5, y: 0.58 }, a: { zoom: 1.15, x: 0.5, y: 0.52 }, courbe: 'douce' } },
  { id: 'p6-liste', type: 'code', module: 'liste.mjs', parametres: { etapes: ['Images', 'Modèles 3D', 'Voix et musique', 'Sous-titres', 'Montage'], pas: 0.55 }, debut: 25.5, duree: 4.4, sortie: out },
  { id: 'p7-fond', type: 'forme', forme: 'rectangle', largeur: 1, hauteur: 1, degrade: { angle: 60, couleurs: ['#0f3d4a', '#0b1420'] }, debut: 29.7, duree: 2.9, entree: { effet: 'glisser-haut', duree: 0.35 } },
  { id: 'p7-halo', type: 'forme', forme: 'ellipse', largeur: 0.95, hauteur: 0.535, couleur: '#ff8a3d', y: 0.52, opacite: 0.9, debut: 29.85, duree: 2.75, entree: pop },
  { id: 'p7-renard', type: 'image', source: 'medias/renard-detoure.png', cadrage: 'contenir', largeur: 1.05, hauteur: 0.6, y: 0.52, debut: 29.95, duree: 2.65, entree: { effet: 'rebond', duree: 0.55 } },
  titre('p7-titre', 'RUDE', 30, 32.6, { taille: 0.2, y: 0.17, sortie: undefined }),
].map((c) => JSON.parse(JSON.stringify(c)));
const tm = mot('a4b', 'musique'), ta = mot('a4b', 'ambiance');
p.sons = [
  ...Object.entries(deb).map(([id, debut]) => ({ id, role: 'voix', source: `medias/${id}.wav`, debut })),
  // La musique se tait pour l'échange des deux voix et revient quand elle est annoncée.
  { id: 'musique', role: 'musique', source: 'medias/musique.wav', debut: 0, duree: 14.3, gain: -7, fonduEntree: 0.2, fonduSortie: 0.5 },
  { id: 'musique2', role: 'musique', source: 'medias/musique.wav', depart: 32 - (32.6 - tm), debut: tm, duree: 32.6 - tm, gain: -5, fonduEntree: 0.05, fonduSortie: 1.2 },
  { id: 'ambiance', role: 'ambiance', source: 'medias/vent.wav', debut: ta, duree: 3.6, gain: -3, fonduEntree: 0.15, fonduSortie: 0.9 },
  ...[2.8, 8.6, 13.7, 21.5, 29.5].map((debut, i) => ({ id: `souffle${i}`, role: 'effet', source: 'medias/souffle.wav', debut, gain: -14 })),
];
p.sousTitres = { fichier: 'soustitres/fr.json', style: { modele: 'karaoke', couleurActive: '#ffb020', y: 0.755 } };
writeFileSync(D + 'projet.json', JSON.stringify(p, null, 2) + '\n');

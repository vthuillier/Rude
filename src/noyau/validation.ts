// Vérifie projet.json et rend toutes les erreurs d'un coup, avec leur emplacement.
import { ErreurRude } from './erreurs.ts';
import type { Projet } from './types.ts';

type Objet = Record<string, unknown>;
type Test = (v: unknown) => string | null;

const nombre = (min = -Infinity, max = Infinity): Test => (v) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? null : `nombre attendu${min > -Infinity ? `, au moins ${min}` : ''}${max < Infinity ? `, au plus ${max}` : ''}`;
const texte: Test = (v) => (typeof v === 'string' && v.length > 0 ? null : 'texte non vide attendu');
const booleen: Test = (v) => (typeof v === 'boolean' ? null : 'true ou false attendu');
const parmi = (...choix: string[]): Test => (v) => (choix.includes(v as string) ? null : `valeur attendue : ${choix.join(', ')}`);
const estObjet = (v: unknown): v is Objet => typeof v === 'object' && v !== null && !Array.isArray(v);
const liste = (test: Test, min = 0): Test => (v) => {
  if (!Array.isArray(v) || v.length < min) return `liste attendue${min ? `, au moins ${min} éléments` : ''}`;
  for (const [i, e] of v.entries()) { const m = test(e); if (m) return `élément ${i} : ${m}`; }
  return null;
};
/** Champs obligatoires (« ! ») et facultatifs ; tout autre champ est une faute de frappe à signaler. */
const objet = (champs: Record<string, Test>): Test => (v) => {
  if (!estObjet(v)) return 'objet attendu';
  const connus = new Set(Object.keys(champs).map((c) => c.replace('!', '')));
  for (const c of Object.keys(v)) if (!connus.has(c)) return `champ inconnu « ${c} » (possibles : ${[...connus].join(', ')})`;
  for (const [cle, test] of Object.entries(champs)) {
    const c = cle.replace('!', '');
    if (v[c] === undefined) { if (cle.endsWith('!')) return `champ « ${c} » manquant`; continue; }
    const m = test(v[c]);
    if (m) return `${c} : ${m}`;
  }
  return null;
};

/** Fraction du petit côté : une valeur au-delà est presque toujours une erreur d'unité (des pixels). */
const fraction = nombre(0, 0.5);
const courbe = parmi('lineaire', 'douce', 'entree', 'sortie', 'rebond', 'elastique');
const effet = parmi('fondu', 'zoom', 'rebond', 'flou', 'glisser-haut', 'glisser-bas', 'glisser-gauche', 'glisser-droite', 'balayage-droite', 'balayage-gauche', 'balayage-haut', 'balayage-bas', 'iris', 'volets', 'zoom-flou', 'rotation', 'glitch', 'file-gauche', 'file-droite');
const passage = objet({ 'effet!': effet, 'duree!': nombre(0.01), courbe });
const cles = liste(objet({ 't!': nombre(0), 'v!': nombre(), courbe }), 1);
/** Une dose fixe, ou des clés qui la font changer dans le temps. */
const dose = (max: number): Test => (v) =>
  (Array.isArray(v) ? liste(objet({ 't!': nombre(0), 'v!': nombre(0, max), courbe }), 1) : nombre(0, max))(v);
const contour = objet({ 'couleur!': texte, 'epaisseur!': fraction });
const vue = objet({ 'zoom!': nombre(1), 'x!': nombre(0, 1), 'y!': nombre(0, 1) });
const ombre = objet({ 'couleur!': texte, 'flou!': fraction, dx: nombre(-0.5, 0.5), dy: nombre(-0.5, 0.5) });
const degrade = objet({ angle: nombre(), 'couleurs!': liste(texte, 2) });
const part = nombre(0, 0.95);
const rogner: Test = (v) => {
  const m = objet({ haut: part, bas: part, gauche: part, droite: part })(v);
  if (m) return m;
  const r = v as { haut?: number; bas?: number; gauche?: number; droite?: number };
  return (r.haut ?? 0) + (r.bas ?? 0) < 0.99 && (r.gauche ?? 0) + (r.droite ?? 0) < 0.99 ? null : 'il ne reste rien de la source';
};
const masque: Test = (v) => (v === 'ellipse' ? null : estObjet(v) ? objet({ 'source!': texte })(v) : "'ellipse' ou { source } attendu");

const base = {
  'id!': texte, 'type!': texte, 'debut!': nombre(0), 'duree!': nombre(0.01),
  x: nombre(), y: nombre(), echelle: nombre(0), rotation: nombre(), opacite: nombre(0, 1), flou: nombre(0),
  cles: objet({ x: cles, y: cles, echelle: cles, rotation: cles, opacite: cles, flou: cles }),
  entree: passage, sortie: passage, fusion: texte,
  secousse: objet({ 'force!': nombre(0, 0.2), frequence: nombre(0.1, 60), amorti: nombre(0) }),
};
const reglage = nombre(-1, 1);
const couleurs = { exposition: reglage, contraste: reglage, saturation: reglage, temperature: reglage, lut: texte };
const etalonnage = objet({ ...couleurs, vignette: nombre(0, 1) });
const effets = objet({
  bloom: objet({ force: dose(2), seuil: nombre(0, 1), rayon: nombre(0.005, 0.2) }), vignette: dose(1),
  secousse: objet({ 'force!': dose(0.2), frequence: nombre(0.1, 60) }),
  etalonnage: objet(couleurs), grain: dose(1), aberration: dose(1), scintillement: dose(1),
  flash: objet({ 'force!': dose(1), couleur: texte }),
  bandes: objet({ 'ratio!': nombre(0.1, 10), force: dose(1), couleur: texte }),
});
const boite = { etalonnage, largeur: nombre(0.001), hauteur: nombre(0.001), cadrage: parmi('couvrir', 'contenir'), arrondi: nombre(0), miroir: booleen, rogner, masque, contour, ombre, fondFlou: booleen };

const filtreSon = parmi('telephone', 'radio', 'etouffe', 'grotte', 'echo');
const clesVolume = liste(objet({ 't!': nombre(0), 'v!': nombre(-60, 20), courbe }), 1);

const CALQUES: Record<string, Test> = {
  image: objet({ ...base, ...boite, 'source!': texte, camera: objet({ 'de!': vue, 'a!': vue, courbe }) }),
  video: objet({ ...base, ...boite, 'source!': texte, depart: nombre(0), vitesse: nombre(0.05, 20), fin: parmi('figer', 'boucler', 'masquer'), gain: nombre(-60, 20), parle: booleen, sonFiltre: filtreSon, sonCles: clesVolume, cadre: liste(objet({ 't!': nombre(0), 'zoom!': nombre(1), 'x!': nombre(0, 1), 'y!': nombre(0, 1), courbe }), 1) }),
  texte: objet({
    ...base, 'texte!': texte, police: texte, graisse: nombre(100, 1000), taille: nombre(0.005, 2), couleur: texte, contour,
    ombre,
    degrade, lueur: objet({ 'couleur!': texte, 'rayon!': fraction }), accents: objet({ 'mots!': liste(texte, 1), 'couleur!': texte }),
    espacement: nombre(-0.05, 0.5), sortieAnimee: booleen, surligneur: texte,
    fond: objet({ 'couleur!': texte, marge: fraction, arrondi: nombre(0, 1) }),
    alignement: parmi('gauche', 'centre', 'droite'), largeurMax: nombre(0.05), interligne: nombre(0.5, 4),
    animation: parmi('aucune', 'mots', 'lettres', 'machine', 'rebond', 'flou', 'vague', 'surligne'), cadence: nombre(0.005),
  }),
  forme: objet({
    ...base, 'forme!': parmi('rectangle', 'ellipse', 'ligne', 'fleche', 'triangle', 'etoile', 'polygone'),
    cotes: (v) => (Number.isInteger(v) ? nombre(3, 60)(v) : 'nombre entier attendu'), trace: dose(1), 'largeur!': nombre(0), 'hauteur!': nombre(0), arrondi: nombre(0), couleur: texte, contour,
    degrade,
  }),
  code: objet({ ...base, son: texte, 'module!': texte, parametres: (v) => (estObjet(v) ? null : 'objet attendu') }),
};

const SON = objet({
  'id!': texte, 'role!': parmi('voix', 'musique', 'ambiance', 'effet'), 'source!': texte, 'debut!': nombre(0), duree: nombre(0.01),
  depart: nombre(0), gain: nombre(-60, 20), fonduEntree: nombre(0), fonduSortie: nombre(0), boucle: booleen,
  cles: clesVolume, vitesse: nombre(0.25, 4), hauteur: nombre(-24, 24), panoramique: nombre(-1, 1), filtre: filtreSon, attenuation: nombre(0, 1),
});

const pair: Test = (v) => nombre(16, 7680)(v) ?? (Number.isInteger(v) && (v as number) % 2 === 0 ? null : 'nombre entier pair attendu');

const PROJET = objet({
  'version!': (v) => (v === 1 ? null : 'version 1 attendue'),
  'nom!': texte, 'titre!': texte, 'langue!': texte,
  'format!': objet({ 'largeur!': pair, 'hauteur!': pair, 'ips!': nombre(1, 120) }),
  duree: nombre(0.04), fond: texte,
  'calques!': (v) => (Array.isArray(v) ? null : 'liste attendue'),
  'sons!': (v) => (Array.isArray(v) ? null : 'liste attendue'),
  effets,
  sousTitres: objet({
    'fichier!': texte,
    style: objet({
      modele: parmi('karaoke', 'classique', 'mot', 'boite', 'bandeau', 'apparition', 'remplissage', 'neon'), police: texte, graisse: nombre(100, 1000), taille: nombre(0.005, 1), couleur: texte,
      couleurActive: texte, contour: texte, y: nombre(0, 1), majuscules: booleen, motsParLigne: nombre(1, 20),
      fond: texte, accents: objet({ 'mots!': liste(texte), 'couleur!': texte }), entree: parmi('aucune', 'fondu', 'rebond', 'montee'), lignesMax: (v) => nombre(1, 10)(v) ?? (Number.isInteger(v) ? null : 'nombre entier attendu'), equilibre: booleen,
      locuteurs: (v) => (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((c) => typeof c === 'string') ? null : 'objet { locuteur: couleur } attendu'),
      positions: liste(objet({ 'de!': nombre(0), 'a!': nombre(0), 'y!': nombre(0, 1) })),
    }),
  }),
});

export function erreursDe(brut: unknown): string[] {
  const general = PROJET(brut);
  if (general) return [general];
  const p = brut as { calques: unknown[]; sons: unknown[] };
  const erreurs: string[] = [];
  const ids = new Set<string>();
  const nommer = (v: unknown, i: number, genre: string) => `${genre}[${i}]${estObjet(v) && typeof v.id === 'string' ? ` « ${v.id} »` : ''}`;
  const unique = (v: unknown, ou: string) => {
    const id = estObjet(v) ? v.id : undefined;
    if (typeof id !== 'string') return;
    if (ids.has(id)) erreurs.push(`${ou} : id déjà utilisé`);
    ids.add(id);
  };
  p.calques.forEach((c, i) => {
    const ou = nommer(c, i, 'calques');
    const test = estObjet(c) ? CALQUES[String(c.type)] : undefined;
    const m = test ? test(c) : `type inconnu (possibles : ${Object.keys(CALQUES).join(', ')})`;
    if (m) erreurs.push(`${ou} : ${m}`);
    unique(c, ou);
  });
  p.sons.forEach((s, i) => {
    const ou = nommer(s, i, 'sons');
    const m = SON(s);
    if (m) erreurs.push(`${ou} : ${m}`);
    else if ((s as Objet).attenuation !== undefined && !['musique', 'ambiance'].includes((s as Objet).role as string)) {
      erreurs.push(`${ou} : attenuation : réservé aux pistes « musique » et « ambiance », les seules à baisser sous la voix`);
    }
    unique(s, ou);
  });
  const pistes = new Set(p.sons.map((s) => (estObjet(s) ? s.id : undefined)));
  p.calques.forEach((c, i) => {
    if (estObjet(c) && c.type === 'video' && c.gain === undefined && (c.sonFiltre !== undefined || c.sonCles !== undefined)) erreurs.push(`${nommer(c, i, 'calques')} : sonFiltre et sonCles demandent « gain » : sans lui le son de la vidéo est coupé`);
    if (estObjet(c) && c.type === 'code' && typeof c.son === 'string' && !pistes.has(c.son)) erreurs.push(`${nommer(c, i, 'calques')} : son : aucune piste « ${c.son} » dans sons`);
  });
  return erreurs;
}

export function valider(brut: unknown): Projet {
  const erreurs = erreursDe(brut);
  if (erreurs.length) throw new ErreurRude(`projet.json invalide :\n- ${erreurs.join('\n- ')}`);
  return brut as Projet;
}

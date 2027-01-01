// `rude gabarit` : un `projet.json` complet et modifiable à partir d'un contenu court. Tout est en calques ordinaires
// (textes, images, formes, habillages) : Claude les retouche ensuite à la main. Guide : docs/GABARITS.md.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { verifier } from '../controle/verifier.ts';
import { decouper as segmenter, ranger } from '../langue/segments.ts';
import { ecouter } from '../langue/whisper.ts';
import { lireConfig } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, sonder } from '../noyau/processus.ts';
import { cheminMedia, creerProjet, dossierDe, ecrireJson, ecrireProjet, lireFiche, lireProjet, nouveauMedia } from '../noyau/projet.ts';
import type { Calque, CalqueImage, CalqueTexte, Cle, Mot, PisteSon, Projet, StyleSousTitres } from '../noyau/types.ts';
import { insecables } from '../rendu/blocs.ts';
import { chercherCalme } from '../rendu/exporter.ts';
import { iconeDe } from '../rendu/icones.ts';
import { nu } from '../rendu/soustitres.ts';
import { couper, largeurDe, type Style } from '../rendu/texte.ts';
import { grille } from './monter-musique.ts';
import { analyserRythme, lireRythme } from './rythme.ts';
import { THEMES, contraste, derriere, lisible, lisibleSur, surCouleur, type Theme } from './themes.ts';

type Contenu = Record<string, any>;

// ── Contenu ─────────────────────────────────────────────────────────────────

const COMMUNS = ['titre', 'theme', 'accent', 'couleurs', 'police', 'voix', 'musique', 'sousTitres'];

interface Gabarit {
  description: string;
  exemple: Contenu;
  /** Champs propres au type, en plus de `COMMUNS`. */
  champs: string[];
  /** Ce qui manque ou est mal formé, avant de toucher au disque. */
  verifier(c: Contenu, e: Exiger): void;
  construire(a: Atelier): void | Promise<void>;
}

interface Exiger {
  texte(v: unknown, qui: string): void;
  option(v: unknown, qui: string): void;
  liste(v: unknown, qui: string, min: number, max: number): unknown[];
  objet(v: unknown, qui: string, cles: string[]): Record<string, unknown>;
  media(v: unknown, qui: string): void;
}

function exigences(type: string, exemple: Contenu, medias: string[]): Exiger {
  const echec = (message: string): never => { throw new ErreurRude(`gabarit ${type} : ${message}`, `Exemple de contenu : ${JSON.stringify(exemple)}`); };
  const texte = (v: unknown, qui: string) => { if (typeof v !== 'string' || !v.trim()) echec(`« ${qui} » manque (un texte non vide)`); };
  return {
    texte,
    option: (v, qui) => { if (v !== undefined && typeof v !== 'string') echec(`« ${qui} » attend un texte`); },
    liste(v, qui, min, max) {
      if (!Array.isArray(v) || v.length < min || v.length > max) echec(`« ${qui} » attend une liste de ${min === max ? min : `${min} à ${max}`} éléments${Array.isArray(v) ? ` (reçu : ${v.length})` : ''}`);
      return v as unknown[];
    },
    objet(v, qui, cles) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) echec(`« ${qui} » attend un objet (${cles.join(', ')})`);
      for (const k of Object.keys(v as object)) if (!cles.includes(k)) echec(`« ${qui} » : clé inconnue « ${k} » (admises : ${cles.join(', ')})`);
      return v as Record<string, unknown>;
    },
    media(v, qui) { texte(v, qui); medias.push(v as string); },
  };
}

// ── Mise en page ────────────────────────────────────────────────────────────

interface Bloc { texte: string; police?: string | undefined; graisse: number; taille: number; largeurMax: number; interligne: number; /** Place réellement prise, en fractions du cadre. */ l: number; h: number }
interface Regle { taille: number; largeur: number; hauteur: number; lignes?: number; graisse?: number; police?: string | undefined; interligne?: number }

/** Lisible sur un téléphone : debout, au moins 2,3 % de la hauteur ; ailleurs, la marge de `verifier`. */
const tailleMin = (f: { largeur: number; hauteur: number }) => (f.hauteur / f.largeur > 1.45 ? 0.042 : 0.034);

/** La plus grande taille (au plus `taille`) à laquelle le texte tient dans la boîte, en lignes de longueurs voisines. */
export function ajuster(texte: string, r: Regle, format: { largeur: number; hauteur: number }): Bloc {
  const { largeur: W, hauteur: H } = format, petit = Math.min(W, H);
  const graisse = r.graisse ?? 700, interligne = r.interligne ?? 1.16, max = r.lignes ?? 3;
  const dit = insecables(texte.trim());
  const style = (px: number): Style => ({ police: r.police, graisse, px, couleur: '#fff' });
  const large = r.largeur * W;
  const min = tailleMin(format);
  // Bebas Neue est étroite : à taille égale, elle paraît bien plus petite que les autres.
  for (let taille = r.police === 'Bebas Neue' ? r.taille * 1.3 : r.taille; taille >= min - 1e-9; taille = taille > min ? Math.max(min, taille * 0.95) : 0) {
    const px = taille * petit, s = style(px);
    const lignes = couper(dit, s, large);
    const h = (lignes.length - 1) * px * interligne + px;
    // Un mot plus large que la boîte serait coupé entre deux lettres.
    if (lignes.length > max || h > r.hauteur * H || dit.split(/[ \n]+/).some((m) => largeurDe(m, s) > large)) continue;
    let serre = large;
    while (lignes.length > 1 && serre > large * 0.4 && couper(dit, s, serre * 0.97).length === lignes.length && dit.split(/[ \n]+/).every((m) => largeurDe(m, s) <= serre * 0.97)) serre *= 0.97;
    const finales = couper(dit, s, serre);
    return {
      texte: dit, police: r.police, graisse, taille: arrondir(taille), largeurMax: arrondir(Math.min(1, (serre + 2) / W)), interligne,
      l: Math.max(...finales.map((x) => largeurDe(x, s))) / W, h: h / H,
    };
  }
  throw new ErreurRude(`Texte trop long pour sa place (${texte.length} caractères) : « ${texte.slice(0, 60)}… »`, 'Raccourcissez-le, ou passez une partie dans « detail ».');
}

const arrondir = (v: number) => Math.round(v * 10000) / 10000;

/** Haut (très vertical), carré (et 4:5), large. */
type Forme = 'haut' | 'carre' | 'large';

interface Atelier {
  c: Contenu;
  projet: string;
  format: { largeur: number; hauteur: number; ips: number };
  forme: Forme;
  /** Une valeur par forme de cadre. */
  selon<T>(haut: T, carre: T, large: T): T;
  /** Hauteur (fraction) qui vaut `f` de la largeur : pour des ronds et des carrés. */
  carreDe(f: number): number;
  theme: Theme;
  accent: string;
  /** L'accent, éclairci ou assombri s'il le faut pour écrire sur le fond, et la couleur du texte posé sur lui. */
  accentTexte: string;
  surAccent: string;
  fonds: [string, string];
  /** Police demandée pour tous les textes, et celle des titres (celle du thème à défaut). */
  police: string | undefined;
  titrage: string | undefined;
  /** Encre des textes posés sur le fond. */
  encreFond: string;
  voix: Voix | null;
  calques: Calque[];
  sons: PisteSon[];
  avertissements: string[];
  /** Chemin dans le projet d'un média cité dans le contenu. */
  media(source: string): string;
  duree: number;
  sousTitres?: StyleSousTitres;
}

// ── Voix ────────────────────────────────────────────────────────────────────

/** Secondes de montage avant la voix, et avance de l'image sur le mot qu'elle illustre. */
const ATTENTE = 0.25, AVANCE = 0.15;

interface Voix { source: string; mots: Mot[]; fin: number }

const jetons = (s: string) => s.split(/[\s'’\-]+/).map(nu).filter(Boolean);

/** Débuts de phrase de la voix, en secondes du montage. */
export function phrases(mots: Mot[]): number[] {
  return mots.flatMap((m, i) => (i === 0 || /[.!?…:]$/.test(mots[i - 1]!.texte) || m.debut - mots[i - 1]!.fin > 0.45 ? [Math.max(0, m.debut + ATTENTE - AVANCE)] : []));
}

/**
 * L'instant où chaque partie doit apparaître : au mot demandé (`mot`), sinon au début de sa phrase quand la voix en compte
 * une par partie (avec ou sans introduction et conclusion), sinon au mot de son titre, sinon réparties entre ses voisines.
 */
export function caler(mots: Mot[], parties: { mot?: string | undefined; titre: string }[]): number[] {
  const n = parties.length, debuts = phrases(mots);
  const fin = mots.at(-1)!.fin + ATTENTE;
  const dits = mots.flatMap((m) => jetons(m.texte).map((j) => ({ j, t: Math.max(0, m.debut + ATTENTE - AVANCE) })));
  const chercher = (terme: string, apres: number) => {
    const c = jetons(terme);
    return c.length ? dits.find((d, i) => d.t > apres && c.every((x, k) => dits[i + k]?.j === x))?.t : undefined;
  };
  const phrasees = parties.every((p) => !p.mot) && debuts.length >= n && debuts.length <= n + 2 ? debuts.slice(debuts.length === n ? 0 : 1).slice(0, n) : null;
  if (phrasees) return phrasees;
  const trouves: (number | undefined)[] = [];
  let avant = -1;
  for (const p of parties) {
    let t: number | undefined;
    if (p.mot) {
      t = chercher(p.mot, avant);
      if (t === undefined) throw new ErreurRude(`« ${p.mot} » introuvable dans la voix${avant >= 0 ? ` après ${avant.toFixed(2)} s` : ''}`, `La voix dit : ${mots.map((m) => m.texte).join(' ').slice(0, 400)}`);
    } else {
      // Le titre entier, sinon son mot le plus long.
      t = chercher(p.titre, avant) ?? chercher(jetons(p.titre).filter((j) => j.length >= 5).sort((a, b) => b.length - a.length)[0] ?? '', avant);
    }
    trouves.push(t);
    if (t !== undefined) avant = t;
  }
  // Les absentes se répartissent entre les voisines connues, sur un début de phrase s'il en passe un près.
  for (let i = 0; i < n; i++) {
    if (trouves[i] !== undefined) continue;
    let j = i;
    while (j < n && trouves[j] === undefined) j++;
    const lo = i ? trouves[i - 1]! : Math.min(debuts[1] ?? 0, fin / (n + 1)), hi = j < n ? trouves[j]! : fin;
    const pas = (hi - lo) / (j - i + (i ? 1 : 0));
    for (let k = i; k < j; k++) {
      const voulu = lo + pas * (k - i + (i ? 1 : 0));
      const proche = debuts.find((d) => Math.abs(d - voulu) < Math.min(0.9, pas * 0.4) && d > (k ? trouves[k - 1]! : -1));
      trouves[k] = proche ?? voulu;
    }
  }
  return trouves as number[];
}

// ── Calques ─────────────────────────────────────────────────────────────────

/** Le fond du thème ; `uni` est une simple forme (les halos du dégradé animé salissent les fonds clairs). */
function fondAnime(a: Atelier, id = 'fond', debut = 0, duree = 0): Calque {
  const style = a.theme.fond === 'papier' && a.c.couleurs ? 'degrade' : a.theme.fond;
  if (style === 'uni') return { id, type: 'forme', forme: 'rectangle', debut, duree, largeur: 1, hauteur: 1, x: 0.5, y: 0.5, degrade: { angle: 70, couleurs: a.fonds } };
  return habillage(id, 'fond', debut, duree, { style, couleurs: a.fonds, accent: a.theme.halo ?? a.accent, ...(style === 'degrade' ? { vitesse: 1.2 } : {}) });
}

/** Couleurs des textes, remplacées à la fin par celles du thème. */
const ENCRE = 'encre', DOUX = 'doux';

const habillage = (id: string, nom: string, debut: number, duree: number, parametres: Record<string, unknown>): Calque => ({ id, type: 'code', module: `rude:habillage/${nom}`, debut, duree, parametres });

/** Glisse de `dy` vers sa place en apparaissant ; repart en fondu. */
function monte(y: number, dy = 0.025, duree = 0.45): Pick<Calque, 'cles' | 'entree'> {
  return { cles: { y: [{ t: 0, v: arrondir(y + dy) }, { t: duree, v: arrondir(y), courbe: 'sortie' }] }, entree: { effet: 'fondu', duree: 0.3 } };
}

function texte(id: string, b: Bloc, x: number, y: number, debut: number, duree: number, plus: Partial<CalqueTexte> = {}): CalqueTexte {
  const { l, h, police, ...reste } = b;
  return { id, type: 'texte', ...reste, ...(police ? { police } : {}), x: arrondir(x), y: arrondir(y), debut, duree, couleur: ENCRE, ...monte(y), ...plus };
}

/** Sur fond sombre seulement : sur fond clair, une ombre salit les lettres. */
const ombreDe = (a: Atelier, flou = 0.012): Partial<CalqueTexte> => (a.theme.clair ? {} : { ombre: { couleur: 'rgba(0,0,0,0.55)', flou, dy: 0.004 } });

const OMBRE_CARTE = { couleur: 'rgba(0,0,0,0.3)', flou: 0.04, dy: 0.012 };
const contourDe = (a: Atelier) => (a.theme.contour ? { contour: { couleur: a.theme.contour, epaisseur: 0.003 } } : {});

/** Voile sombre en bas (ou en haut) : le texte posé sur une photo reste lisible. */
function voile(id: string, debut: number, duree: number, depuis: Place, part: number): Calque {
  const cote = depuis === 'gauche' || depuis === 'droite';
  return {
    id, type: 'forme', forme: 'rectangle', debut, duree, largeur: cote ? part : 1, hauteur: cote ? 1 : part,
    x: depuis === 'gauche' ? part / 2 : depuis === 'droite' ? 1 - part / 2 : 0.5, y: depuis === 'bas' ? 1 - part / 2 : depuis === 'haut' ? part / 2 : 0.5,
    degrade: { angle: { bas: 90, haut: 270, gauche: 180, droite: 0 }[depuis], couleurs: ['rgba(0,0,0,0)', 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0.85)'] },
  };
}

type Place = 'haut' | 'bas' | 'gauche' | 'droite';

/**
 * Carton plein cadre (ouverture, fin) : surtitre en pastille, grand titre, filet, détail. `pose` : tout est en place dès la
 * première image, pour la miniature ; sinon il arrive en fondu, fond compris.
 */
function carton(a: Atelier, id: string, debut: number, duree: number, t: { surtitre?: string | undefined; titre: string; detail?: string | undefined }, pose = false) {
  const f = a.format, petit = Math.min(f.largeur, f.hauteur);
  const titre = ajuster(t.titre, { taille: a.selon(0.15, 0.12, 0.13), largeur: a.selon(0.86, 0.86, 0.8), hauteur: a.selon(0.32, 0.4, 0.45), lignes: 4, graisse: 800, police: a.titrage }, f);
  const sur = t.surtitre ? ajuster(t.surtitre.toUpperCase(), { taille: a.selon(0.052, 0.044, 0.044), largeur: 0.76, hauteur: 0.1, lignes: 1, graisse: 800, police: a.police }, f) : null;
  const detail = t.detail ? ajuster(t.detail, { taille: a.selon(0.062, 0.05, 0.052), largeur: 0.82, hauteur: a.selon(0.12, 0.14, 0.16), lignes: 2, graisse: 500, police: a.police }, f) : null;
  const ecart = a.selon(0.03, 0.04, 0.055), hFilet = arrondir(0.007 * petit / f.hauteur);
  const hSur = sur ? sur.h + 0.036 * petit / f.hauteur : 0;
  const total = (sur ? hSur + ecart : 0) + titre.h + ecart + hFilet + (detail ? ecart + detail.h : 0);
  let y = a.selon(0.46, 0.5, 0.5) - total / 2;
  const poser = (h: number) => { const milieu = y + h / 2; y += h + ecart; return milieu; };
  const arrive = (de: number): Partial<CalqueTexte> => (pose ? { cles: {}, entree: undefined } : { debut: arrondir(debut + de), duree: arrondir(duree - de) });
  const poseTexte = (nom: string, b: Bloc, plus: Partial<CalqueTexte>, de: number) => {
    const milieu = poser(nom === 'surtitre' ? hSur : b.h);
    a.calques.push(texte(`${id}_${nom}`, b, 0.5, milieu, debut, duree, { ...plus, ...(pose ? arrive(de) : { ...monte(milieu), ...arrive(de) }) }));
  };
  if (!pose) a.calques.push({ ...fondAnime(a, id, debut, duree), entree: { effet: 'fondu', duree: 0.4 } });
  if (sur) poseTexte('surtitre', sur, { couleur: a.surAccent, fond: { couleur: a.accent, marge: 0.018, arrondi: a.theme.arrondi } }, 0.15);
  poseTexte('titre', titre, ombreDe(a), 0.2);
  a.calques.push({
    id: `${id}_filet`, type: 'forme', forme: 'rectangle', debut: arrondir(debut + (pose ? 0 : 0.35)), duree: arrondir(duree - (pose ? 0 : 0.35)), x: 0.5, y: arrondir(poser(hFilet)),
    largeur: a.selon(0.2, 0.16, 0.1), hauteur: hFilet, couleur: a.accent, ...(pose ? {} : { entree: { effet: 'balayage-droite' as const, duree: 0.4 } }),
  });
  if (detail) poseTexte('detail', detail, { couleur: DOUX }, 0.45);
}

/** Durée qu'il faut pour lire `t` mots, avec l'entrée. */
const lecture = (...t: (string | undefined)[]) => 1.4 + t.join(' ').split(/\s+/).filter(Boolean).length * 0.28;

/** Les parties d'un montage en séquence : leurs départs (calés sur la voix s'il y en a une) et la fin. */
function sequence(a: Atelier, parties: { mot?: string | undefined; titre: string; lire: number }[], intro: number, queue = 1.3): { departs: number[]; fin: number } {
  if (!a.voix) {
    let t = intro;
    const departs = parties.map((p) => { const d = t; t += p.lire; return arrondir(d); });
    return { departs, fin: arrondir(t) };
  }
  const departs = caler(a.voix.mots, parties).map(arrondir);
  // La dernière partie reste le temps d'être lue, même si la voix s'arrête avant.
  return { departs, fin: arrondir(Math.max(a.voix.fin + queue, departs.at(-1)! + parties.at(-1)!.lire)) };
}

// ── classement ──────────────────────────────────────────────────────────────

const classement: Gabarit = {
  description: 'Top 3 à 5, du dernier au premier : grand numéro, image, titre et détail',
  champs: ['surtitre', 'elements', 'conclusion'],
  exemple: {
    titre: 'Trois gestes pour mieux monter', surtitre: 'Top 3',
    elements: [{ titre: 'Couper les silences', detail: 'Le rythme avant tout' }, { titre: 'Ajouter des titres', detail: 'Une idée par écran' }, { titre: 'Soigner le son', detail: 'La voix passe devant' }],
    conclusion: 'Lequel allez-vous essayer ?',
  },
  verifier(c, e) {
    e.texte(c.titre, 'titre');
    e.option(c.surtitre, 'surtitre');
    e.option(c.conclusion, 'conclusion');
    e.liste(c.elements, 'elements (le n° 1 en premier)', 3, 5).forEach((v, i) => {
      const x = e.objet(v, `elements[${i}]`, ['titre', 'detail', 'image', 'icone', 'mot']);
      if (x.icone !== undefined) { e.texte(x.icone, `elements[${i}].icone`); iconeDe(x.icone as string); }
      e.texte(x.titre, `elements[${i}].titre`);
      e.option(x.detail, `elements[${i}].detail`);
      e.option(x.mot, `elements[${i}].mot`);
      if (x.image !== undefined) e.media(x.image, `elements[${i}].image`);
    });
  },
  construire(a) {
    const { c, format: f } = a;
    const elements = c.elements as { titre: string; detail?: string; image?: string; icone?: string; mot?: string }[];
    const n = elements.length;
    // Montrés du dernier au premier.
    const ordre = elements.map((e, i) => ({ ...e, rang: i + 1 })).reverse();
    const parties = ordre.map((e) => ({ mot: e.mot, titre: e.titre, lire: Math.max(3, lecture(e.titre, e.detail) + 0.6) }));
    if (c.conclusion) parties.push({ mot: undefined, titre: c.conclusion, lire: Math.max(2.5, lecture(c.conclusion) + 0.4) });
    const { departs, fin } = sequence(a, parties, Math.max(2.2, lecture(c.titre, c.surtitre)));
    a.duree = fin;
    const sortie = (i: number) => (i < departs.length - 1 ? departs[i + 1]! : fin);
    const premier = departs[0]!;
    a.calques.push(fondAnime(a));
    if (premier > 0.8) carton(a, 'intro', 0, premier, { titre: c.titre, surtitre: c.surtitre }, true);
    const debutSerie = premier > 0.8 ? premier : 0;
    const petit = Math.min(f.largeur, f.hauteur);
    const large = a.forme === 'large';
    // Le sujet reste en tête pendant toute la série, accroché sous la barre.
    const tete = ajuster(c.titre, { taille: a.selon(0.07, 0.052, 0.052), largeur: a.selon(0.86, 0.88, 0.8), hauteur: a.selon(0.13, 0.11, 0.12), lignes: a.selon(3, 2, 2), police: a.titrage }, f);
    const yTete = a.selon(0.143, 0.062, 0.072);
    a.calques.push(texte('tete', tete, 0.5, yTete + tete.h / 2, debutSerie, (c.conclusion ? departs.at(-1)! : fin) - debutSerie, { couleur: DOUX }));
    const finSerie = c.conclusion ? departs.at(-1)! : fin;
    // La place qui reste sous le titre, jusqu'au bas de la zone utile.
    const haut = yTete + tete.h + a.selon(0.015, 0.02, 0.02), bas = a.selon(0.797, 0.955, 0.95);

    ordre.forEach((e, i) => {
      const t = i === 0 ? debutSerie : departs[i]!, d = arrondir(sortie(i) - t), id = `rang${e.rang}`;
      // Une voix rapide laisse peu de temps : le titre suit le numéro de plus près.
      const vite = Math.min(0.22, d * 0.1);
      const couleur = e.rang === 1 ? '#ffd24a' : a.accent;
      const visuel = !!(e.image || e.icone);
      // En large avec image : la carte à gauche, le texte en colonne à droite.
      const colonne = large && visuel;
      const cx = colonne ? 0.755 : 0.5;
      const titre = ajuster(e.titre, {
        taille: a.selon(0.115, 0.082, 0.095), largeur: large ? (visuel ? 0.4 : 0.76) : 0.88,
        hauteur: a.selon(0.14, 0.13, 0.3), lignes: colonne ? 3 : 2, graisse: 800, police: a.titrage,
      }, f);
      const detail = e.detail ? ajuster(e.detail, {
        taille: a.selon(0.062, 0.048, 0.052), largeur: large ? (visuel ? 0.38 : 0.66) : 0.84, hauteur: a.selon(0.09, 0.09, 0.2), lignes: colonne ? 3 : 2, graisse: 500, police: a.police,
      }, f) : null;
      // Le numéro : sur le bord de la carte s'il y a une image, sinon au milieu du cadre.
      const rond = a.selon(0.21, 0.15, 0.17) * (visuel ? 1 : 1.9);
      const hr = rond * petit / f.hauteur, lr = rond * petit / f.largeur;
      const ecart = a.selon(0.012, 0.014, 0.04);
      let rx = 0.5, ry: number, ty: number;
      let boite: { x: number; y: number; l: number; h: number } | null = null;
      if (colonne) {
        boite = { x: 0.295, y: arrondir((haut + bas) / 2), l: 0.49, h: arrondir(bas - haut) };
        rx = cx;
        ry = boite.y - (hr + 0.06 + titre.h + (detail ? 0.05 + detail.h : 0)) / 2 + hr / 2;
        ty = ry + hr / 2 + 0.06 + titre.h / 2;
      } else if (visuel) {
        // De bas en haut : détail, titre, numéro à cheval sur l'image, qui prend le reste.
        const yTitre = bas - (detail ? detail.h + ecart : 0) - titre.h / 2;
        ty = yTitre;
        ry = yTitre - titre.h / 2 - ecart - hr / 2;
        boite = { x: 0.5, y: arrondir((haut + ry) / 2), l: a.selon(0.92, 0.9, 0.9), h: arrondir(ry - haut) };
      } else {
        const bloc = hr + 0.05 + titre.h + (detail ? 0.035 + detail.h : 0);
        const depuis = (haut + bas) / 2 - bloc / 2;
        ry = depuis + hr / 2;
        ty = depuis + hr + 0.05 + titre.h / 2;
      }
      if (boite && e.image) {
        a.calques.push({
          id: `${id}_image`, type: 'image', source: a.media(e.image), debut: t, duree: d, x: boite.x, y: boite.y, largeur: boite.l, hauteur: boite.h, arrondi: a.theme.arrondi,
          camera: { de: { zoom: 1.02, x: 0.5, y: 0.5 }, a: { zoom: 1.12, x: 0.5, y: 0.46 } }, ombre: OMBRE_CARTE,
          contour: { couleur: e.rang === 1 ? '#ffd24a' : a.theme.clair ? '#ffffff' : 'rgba(255,255,255,0.85)', epaisseur: 0.006 }, entree: { effet: a.theme.arrivee, duree: 0.3, courbe: 'sortie' },
        });
      } else if (boite) {
        // Une carte et son icône à la place de l'image.
        a.calques.push({
          id: `${id}_image`, type: 'forme', forme: 'rectangle', debut: t, duree: d, x: boite.x, y: boite.y, largeur: boite.l, hauteur: boite.h, arrondi: a.theme.arrondi,
          couleur: a.theme.carte, ...contourDe(a), entree: { effet: a.theme.arrivee, duree: 0.3, courbe: 'sortie' },
        });
        a.calques.push(icone(a, `${id}_icone`, e.icone!, boite.x, boite.y - (colonne ? 0 : hr / 4), Math.min(boite.l * f.largeur, boite.h * f.hauteur) * 0.5 / petit, t, d));
      }
      const surNumero = e.rang === 1 ? '#000000' : a.surAccent;
      a.calques.push(
        { id: `${id}_rond`, type: 'forme', forme: a.theme.pastille, debut: arrondir(t + 0.05), duree: arrondir(d - 0.05), x: arrondir(rx), y: arrondir(ry), largeur: arrondir(lr), hauteur: arrondir(hr), couleur, ...(a.theme.pastille === 'ellipse' ? { contour: { couleur: a.theme.clair ? '#ffffff' : a.encreFond, epaisseur: 0.008 } } : {}), entree: { effet: 'rebond', duree: 0.45 } },
        texte(`${id}_numero`, { texte: String(e.rang), police: 'Anton', graisse: 400, taille: arrondir(rond * 0.62), largeurMax: 0.5, interligne: 1, l: 0, h: 0 }, rx, ry, arrondir(t + 0.05), arrondir(d - 0.05), {
          couleur: surNumero, cles: {}, entree: { effet: 'rebond', duree: 0.45 },
        }),
        texte(`${id}_titre`, titre, cx, ty, arrondir(t + vite), arrondir(d - vite), ombreDe(a)),
      );
      if (detail) a.calques.push(texte(`${id}_detail`, detail, cx, ty + titre.h / 2 + (colonne ? 0.05 : ecart) + detail.h / 2, arrondir(t + 0.4), arrondir(d - 0.4), { couleur: DOUX }));
    });
    if (c.conclusion) {
      const t = departs.at(-1)!;
      carton(a, 'conclusion', t, arrondir(fin - t + 0.35), { titre: c.conclusion, surtitre: c.surtitre });
    }
    a.calques.push(habillage('avance', 'progression', debutSerie, arrondir(finSerie - debutSerie), { style: 'segments', segments: n, ...barre(a), y: a.selon(0.128, 0.04, 0.045) }));
  },
};

/** Couleurs de la barre de progression, visibles sur fond clair comme sur fond sombre. */
const barre = (a: Atelier) => ({ accent: a.accent, fond: a.theme.clair ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.22)', couleur: a.encreFond });

/** L'habillage `icone` en tuile de l'accent ; `taille` en fraction du petit côté, centre en fractions du cadre. */
function icone(a: Atelier, id: string, nom: string, x: number, y: number, taille: number, debut: number, duree: number): Calque {
  // L'habillage compte sur un petit côté de 1080, et grandit de 1,2 en vertical.
  const unites = Math.round((taille * 1080) / (a.format.hauteur > a.format.largeur ? 1.2 : 1));
  return habillage(id, 'icone', debut, duree, { nom, style: 'tuile', taille: unites, x: arrondir(x), y: arrondir(y), accent: a.accent, couleur: a.surAccent });
}

// ── citation ────────────────────────────────────────────────────────────────

const citation: Gabarit = {
  description: 'Une phrase forte en grand, son auteur, un portrait ou non',
  champs: ['texte', 'auteur', 'role', 'portrait', 'accents'],
  exemple: { texte: 'Le montage, c’est choisir ce qu’on garde.', auteur: 'Camille Martin', role: 'Monteuse', accents: ['choisir'] },
  verifier(c, e) {
    e.texte(c.texte, 'texte');
    e.option(c.titre, 'titre');
    e.option(c.auteur, 'auteur');
    e.option(c.role, 'role');
    if (c.portrait !== undefined) e.media(c.portrait, 'portrait');
    if (c.accents !== undefined) e.liste(c.accents, 'accents', 1, 8).forEach((v, i) => e.texte(v, `accents[${i}]`));
  },
  construire(a) {
    const { c, format: f } = a;
    const portrait = c.portrait ? a.media(c.portrait) : null;
    const cote = a.forme === 'large' && !!portrait;
    const cx = cote ? 0.66 : 0.5;
    const hMarque = 0.11 * (Math.min(f.largeur, f.hauteur) / f.hauteur) * a.selon(1.2, 1.3, 1.6);
    const hFilet = 0.006 * (Math.min(f.largeur, f.hauteur) / f.hauteur);
    const auteur = c.auteur ? ajuster(c.auteur, { taille: a.selon(0.064, 0.048, 0.052), largeur: 0.76, hauteur: 0.1, lignes: 1, police: a.police, graisse: 700 }, f) : null;
    const role = c.role ? ajuster(c.role, { taille: a.selon(0.05, 0.04, 0.042), largeur: 0.76, hauteur: 0.1, lignes: 2, police: a.police, graisse: 500 }, f) : null;
    const diametre = a.selon(0.28, 0.17, 0);
    const hPortrait = portrait && !cote ? a.carreDe(diametre) : 0;
    const ecart = a.selon(0.022, 0.028, 0.04);
    // La zone utile : sous le surtitre, et au-dessus de l'interface des plateformes en vertical.
    const zHaut = a.selon(c.titre ? 0.18 : 0.125, c.titre ? 0.11 : 0.05, c.titre ? 0.14 : 0.06), zBas = a.selon(0.795, 0.95, 0.95);
    // Tout ce qui n'est pas la phrase : elle prend la hauteur qui reste.
    const autour = hMarque + ecart * 0.5 + ecart * 1.6 + hFilet + (hPortrait ? ecart + hPortrait : 0) + (auteur ? ecart + auteur.h : 0) + (role ? ecart * 0.5 + role.h : 0);
    // Une phrase longue monte moins haut et prend plus de lignes.
    const phrase = ajuster(c.texte, {
      taille: a.selon(0.13, 0.092, 0.12), largeur: cote ? 0.56 : a.selon(0.86, 0.86, 0.8),
      hauteur: Math.min(a.selon(0.4, 0.48, 0.46), zBas - zHaut - autour), lignes: a.selon(8, 7, 5), police: a.police ?? 'DM Serif Display', graisse: 400, interligne: 1.18,
    }, f);
    const mots = phrase.texte.split(/\s+/).length;
    let debut = 0.35, cadence = Math.min(0.16, 2.2 / mots);
    if (a.voix) {
      // Les mots s'affichent au rythme où ils sont dits.
      const dits = a.voix.mots, premiers = jetons(c.texte).slice(0, 2);
      const i = dits.findIndex((_, k) => premiers.every((p, q) => jetons(dits[k + q]?.texte ?? '')[0] === p));
      if (i < 0) a.avertissements.push('la citation n’est pas retrouvée dans la voix : elle s’affiche dès le début, vérifiez son calage');
      const de = dits[Math.max(0, i)]!.debut + ATTENTE, au = dits[Math.min(dits.length - 1, Math.max(0, i) + jetons(c.texte).length - 1)]!.fin + ATTENTE;
      debut = arrondir(Math.max(0, de - AVANCE));
      cadence = Math.min(0.6, Math.max(0.05, (au - de) / Math.max(1, mots - 1) * 0.92));
    }
    const signe = debut + mots * cadence + 0.2;
    a.duree = arrondir(Math.max(6, signe + lecture(c.auteur, c.role) + 0.6, lecture(c.texte) + 1.5, (a.voix?.fin ?? 0) + 1.6));
    const d = (t: number) => arrondir(a.duree - t);
    a.calques.push(fondAnime(a));

    // Toute la composition est centrée d'un bloc, portrait compris.
    const total = autour + phrase.h;
    let y = Math.min(zBas - total, Math.max(zHaut, (zHaut + zBas - total) / 2));
    const poser = (h: number, avant = 0) => { y += avant; const milieu = y + h / 2; y += h; return milieu; };

    const yMarque = poser(hMarque);
    a.calques.push(texte('guillemet', { texte: '“', police: 'DM Serif Display', graisse: 400, taille: a.selon(0.3, 0.24, 0.28), largeurMax: 0.5, interligne: 1, l: 0, h: 0 }, cx, yMarque + hMarque * 0.42, 0, a.duree, {
      couleur: a.accent, cles: {}, entree: { effet: 'zoom', duree: 0.4 },
    }));
    a.calques.push(texte('phrase', phrase, cx, poser(phrase.h, ecart * 0.5), debut, d(debut), {
      animation: 'mots', cadence: arrondir(cadence), ...ombreDe(a), cles: {}, entree: { effet: 'fondu', duree: 0.2 },
      ...(c.accents ? { accents: { mots: c.accents, couleur: a.accentTexte } } : {}),
    }));
    const t = arrondir(Math.min(signe, a.duree - 2));
    a.calques.push({
      id: 'filet', type: 'forme', forme: 'rectangle', debut: t, duree: d(t), x: cx, y: arrondir(poser(hFilet, ecart * 1.6)), largeur: a.selon(0.16, 0.14, 0.09), hauteur: arrondir(hFilet),
      couleur: a.accent, arrondi: 0.003, entree: { effet: 'balayage-droite', duree: 0.4 },
    });
    if (portrait) {
      const boite = cote ? { x: 0.21, y: 0.5, l: 0.56 * (f.hauteur / f.largeur), h: 0.56 } : { x: cx, y: arrondir(poser(hPortrait, ecart)), l: diametre, h: arrondir(hPortrait) };
      const quand = cote ? 0 : t;
      a.calques.push({
        id: 'portrait', type: 'image', source: portrait, debut: quand, duree: d(quand), x: boite.x, y: boite.y, largeur: arrondir(boite.l), hauteur: boite.h, masque: 'ellipse',
        contour: { couleur: a.accent, epaisseur: 0.008 }, ombre: OMBRE_CARTE, entree: { effet: 'zoom', duree: 0.5, courbe: 'sortie' },
      });
    }
    if (auteur) a.calques.push(texte('auteur', auteur, cx, poser(auteur.h, ecart), arrondir(t + 0.15), d(t + 0.15)));
    if (role) a.calques.push(texte('role', role, cx, poser(role.h, ecart * 0.5), arrondir(t + 0.3), d(t + 0.3), { couleur: DOUX }));
    if (c.titre) {
      const sur = ajuster(c.titre.toUpperCase(), { taille: a.selon(0.05, 0.042, 0.042), largeur: 0.76, hauteur: 0.08, lignes: 1, police: a.police }, f);
      a.calques.push(texte('surtitre', sur, 0.5, a.selon(0.15, 0.065, 0.09), 0, a.duree, { couleur: a.accentTexte, espacement: 0.004 }));
    }
  },
};

// ── avant-apres ─────────────────────────────────────────────────────────────

const avantApres: Gabarit = {
  description: 'Deux images du même cadrage : un volet glisse et découvre la seconde',
  champs: ['avant', 'apres', 'libelleAvant', 'libelleApres', 'conclusion', 'mot'],
  exemple: { titre: 'Le même plan, étalonné', avant: 'medias/avant.png', apres: 'medias/apres.png', conclusion: 'Deux minutes de réglages' },
  verifier(c, e) {
    e.texte(c.titre, 'titre');
    e.media(c.avant, 'avant');
    e.media(c.apres, 'apres');
    for (const k of ['libelleAvant', 'libelleApres', 'conclusion', 'mot']) e.option(c[k], k);
  },
  construire(a) {
    const { c, format: f } = a;
    let volet = Math.max(1.8, lecture(c.titre) - 0.4);
    if (a.voix) volet = caler(a.voix.mots, [{ mot: c.mot, titre: c.libelleApres ?? 'après' }])[0]!;
    const glisse = 1.4;
    const conclusion = volet + glisse + 0.2;
    a.duree = arrondir(Math.max(conclusion + Math.max(2.4, lecture(c.conclusion)), (a.voix?.fin ?? 0) + 1.2));
    const d = (t: number) => arrondir(a.duree - t);
    volet = arrondir(volet);
    a.calques.push(fondAnime(a));
    const titre = ajuster(c.titre, { taille: a.selon(0.11, 0.068, 0.072), largeur: 0.86, hauteur: a.selon(0.12, 0.12, 0.15), lignes: 2, graisse: 800, police: a.titrage }, f);
    a.calques.push(texte('titre', titre, 0.5, a.selon(0.19, 0.105, 0.115), 0, a.duree, { cles: {}, entree: undefined, ...ombreDe(a) }));
    const boite = a.selon({ y: 0.49, l: 0.92, h: 0.47 }, { y: 0.525, l: 0.88, h: 0.66 }, { y: 0.54, l: 0.72, h: 0.69 });
    const image = (id: string, source: string, debut: number, plus: Partial<CalqueImage>): CalqueImage => ({
      id, type: 'image', source, debut, duree: d(debut), x: 0.5, y: boite.y, largeur: boite.l, hauteur: boite.h, arrondi: a.theme.arrondi, ...plus,
    });
    a.calques.push(
      image('avant', a.media(c.avant), 0, { ombre: OMBRE_CARTE }),
      image('apres', a.media(c.apres), volet, { entree: { effet: 'balayage-gauche', duree: glisse, courbe: 'douce' } }),
    );
    // La barre suit le bord du volet, avec la même courbe.
    const gauche = 0.5 - boite.l / 2, droite = 0.5 + boite.l / 2;
    const suit: Cle[] = [{ t: 0, v: arrondir(droite - 0.004) }, { t: glisse, v: arrondir(gauche + 0.004), courbe: 'douce' }];
    const petit = Math.min(f.largeur, f.hauteur);
    const poignee = { debut: volet, duree: arrondir(glisse + 0.3), sortie: { effet: 'fondu' as const, duree: 0.3 } };
    a.calques.push(
      { id: 'barre', type: 'forme', forme: 'rectangle', ...poignee, x: suit[0]!.v, y: boite.y, largeur: arrondir(0.008 * petit / f.largeur), hauteur: boite.h, couleur: '#ffffff', cles: { x: suit } },
      { id: 'poignee', type: 'forme', forme: 'ellipse', ...poignee, x: suit[0]!.v, y: boite.y, largeur: arrondir(0.075 * petit / f.largeur), hauteur: arrondir(0.075 * petit / f.hauteur), couleur: '#ffffff', contour: { couleur: a.accent, epaisseur: 0.008 }, cles: { x: suit } },
    );
    const marge = 0.025 * petit;
    const pastille = (id: string, s: string, gaucheDe: boolean, debut: number, duree: number, couleur: string, encre: string) => {
      const b = ajuster(s.toUpperCase(), { taille: a.selon(0.052, 0.044, 0.044), largeur: boite.l * 0.38, hauteur: 0.1, lignes: 1, graisse: 800, police: a.police }, f);
      const demi = b.l / 2 + 0.018 * petit / f.largeur;
      const x = gaucheDe ? gauche + demi + marge / f.largeur : droite - demi - marge / f.largeur;
      const y = boite.y - boite.h / 2 + marge / f.hauteur + (b.taille * petit) / f.hauteur * 0.5 + 0.018 * petit / f.hauteur;
      return texte(id, b, x, y, debut, duree, { couleur: encre, fond: { couleur, marge: 0.018, arrondi: a.theme.arrondi }, cles: {}, sortie: { effet: 'fondu', duree: 0.25 } });
    };
    a.calques.push(
      // « Avant » reste du côté que le volet découvre en dernier.
      pastille('libelle_avant', c.libelleAvant ?? 'Avant', true, 0, arrondir(volet + glisse * 0.65), 'rgba(10,14,24,0.85)', '#ffffff'),
      pastille('libelle_apres', c.libelleApres ?? 'Après', false, arrondir(volet + glisse * 0.3), d(volet + glisse * 0.3), a.accent, a.surAccent),
    );
    if (c.conclusion) {
      const b = ajuster(c.conclusion, { taille: a.selon(0.07, 0.048, 0.05), largeur: 0.88, hauteur: a.selon(0.07, 0.075, 0.08), lignes: 2, police: a.police }, f);
      a.calques.push(texte('conclusion', b, 0.5, a.selon(0.763, 0.928, 0.94), arrondir(conclusion), d(conclusion), ombreDe(a)));
    }
  },
};

// ── audiogramme ─────────────────────────────────────────────────────────────

const audiogramme: Gabarit = {
  description: 'Un son seul : onde qui suit la voix, sous-titres, pochette ou portrait',
  champs: ['surtitre', 'auteur', 'pochette'],
  exemple: { titre: 'Pourquoi couper les silences', surtitre: 'Épisode 4', auteur: 'Avec Camille Martin', voix: 'medias/extrait.wav', pochette: 'medias/pochette.png' },
  verifier(c, e) {
    e.texte(c.titre, 'titre');
    e.texte(c.voix, 'voix');
    e.option(c.surtitre, 'surtitre');
    e.option(c.auteur, 'auteur');
    if (c.pochette !== undefined) e.media(c.pochette, 'pochette');
  },
  async construire(a) {
    const { c, format: f } = a;
    a.duree = arrondir(a.voix!.fin + 1);
    const large = a.forme === 'large';
    const pochette = c.pochette ? a.media(c.pochette) : null;
    const cx = large && pochette ? 0.665 : 0.5;
    a.calques.push(fondAnime(a));
    // Sans pochette, le titre tient la page : il peut grandir.
    const titre = ajuster(c.titre, { taille: a.selon(pochette ? 0.085 : 0.125, pochette ? 0.056 : 0.078, pochette ? 0.076 : 0.095), largeur: large && pochette ? 0.52 : 0.84, hauteur: pochette ? a.selon(0.085, 0.105, 0.24) : a.selon(0.17, 0.2, 0.24), lignes: large || !pochette ? 3 : 2, graisse: 800, police: a.titrage }, f);
    const petit = (s: string, haut: number, couleur: string, id: string, y: number, taille: number) => {
      const b = ajuster(s, { taille, largeur: large && pochette ? 0.5 : 0.8, hauteur: haut, lignes: 1, graisse: 600, police: a.police }, f);
      return texte(id, b, cx, y, 0, a.duree, { couleur, cles: {}, entree: { effet: 'fondu', duree: 0.4 }, ...(id === 'surtitre' ? { espacement: 0.004 } : {}) });
    };
    if (pochette) {
      const boite = a.selon({ x: 0.5, y: 0.337, l: 0.6 }, { x: 0.5, y: 0.315, l: 0.4 }, { x: 0.23, y: 0.4, l: 0.33 });
      a.calques.push({
        id: 'pochette', type: 'image', source: pochette, debut: 0, duree: a.duree, x: boite.x, y: boite.y, largeur: boite.l, hauteur: arrondir(a.carreDe(boite.l)), arrondi: a.theme.arrondi,
        contour: { couleur: 'rgba(255,255,255,0.8)', epaisseur: 0.005 }, ombre: OMBRE_CARTE,
        camera: { de: { zoom: 1, x: 0.5, y: 0.5 }, a: { zoom: 1.08, x: 0.5, y: 0.48 } },
      });
    }
    const yTitre = pochette ? a.selon(0.568, 0.595, 0.34) : a.selon(0.33, 0.3, 0.29);
    if (c.surtitre) a.calques.push(petit(c.surtitre.toUpperCase(), 0.06, a.accentTexte, 'surtitre', pochette ? a.selon(0.14, 0.065, 0.16) : yTitre - titre.h / 2 - a.selon(0.035, 0.05, 0.07), a.selon(0.048, 0.04, 0.042)));
    a.calques.push(texte('titre', titre, cx, yTitre, 0, a.duree, { cles: {}, entree: { effet: 'fondu', duree: 0.4 }, ...ombreDe(a) }));
    if (c.auteur) a.calques.push(petit(c.auteur, 0.06, DOUX, 'auteur', yTitre + titre.h / 2 + a.selon(0.022, 0.04, 0.05), a.selon(0.05, 0.04, 0.042)));
    const onde = pochette
      ? a.selon({ y: 0.685, l: 0.82, h: 0.046 }, { y: 0.735, l: 0.8, h: 0.085 }, { y: 0.625, l: 0.46, h: 0.14 })
      : a.selon({ y: 0.55, l: 0.86, h: 0.18 }, { y: 0.57, l: 0.84, h: 0.18 }, { y: 0.56, l: 0.7, h: 0.22 });
    a.sons[0]!.id = 'voix';
    try {
      await analyserRythme(a.projet, a.sons[0]!.source);
      a.calques.push({
        ...habillage('onde', 'spectre', 0, a.duree, { style: 'barres', nombre: a.selon(40, 44, 48), largeur: onde.l, hauteur: onde.h, x: large && !pochette ? 0.5 : cx, y: onde.y, accent: a.accent, couleur: a.encreFond }),
        ...{ son: 'voix' },
      } as Calque);
    } catch (e) {
      a.avertissements.push(`onde non posée, rythme non analysé : ${messageDe(e)}`);
    }
    a.sousTitres = { modele: 'karaoke', taille: a.selon(0.062, 0.054, 0.06), y: a.selon(0.748, 0.875, 0.855), couleurActive: a.accentTexte, motsParLigne: 3, ...(a.theme.clair ? { couleur: a.encreFond, contour: '#ffffff' } : {}) };
    a.calques.push(habillage('avance', 'progression', 0, a.duree, { ...barre(a), y: a.selon(0.797, 0.965, 0.96), epaisseur: 10 }));
  },
};

// ── diaporama ───────────────────────────────────────────────────────────────

/** Mouvements de caméra, pris à tour de rôle : deux photos voisines ne bougent pas pareil. */
const MOUVEMENTS: [number, number, number, number, number, number][] = [
  [1.01, 0.5, 0.5, 1.14, 0.5, 0.45],
  [1.14, 0.3, 0.5, 1.14, 0.7, 0.5],
  [1.16, 0.45, 0.4, 1.02, 0.5, 0.5],
  [1.14, 0.5, 0.68, 1.14, 0.5, 0.34],
  [1.14, 0.72, 0.5, 1.14, 0.3, 0.48],
  [1.02, 0.5, 0.5, 1.15, 0.62, 0.38],
];

const diaporama: Gabarit = {
  description: 'Photos calées sur la musique (ou la voix), avec des mouvements de caméra variés',
  champs: ['photos', 'surtitre', 'fin'],
  exemple: { titre: 'Une semaine à la mer', surtitre: 'Bretagne', photos: ['medias/a.png', { image: 'medias/b.png', legende: 'Le port' }, 'medias/c.png'], musique: 'medias/musique.wav', fin: 'À l’été prochain' },
  verifier(c, e) {
    e.option(c.titre, 'titre');
    e.option(c.surtitre, 'surtitre');
    e.option(c.fin, 'fin');
    e.liste(c.photos, 'photos', 2, 30).forEach((v, i) => {
      if (typeof v === 'string') return e.media(v, `photos[${i}]`);
      const x = e.objet(v, `photos[${i}]`, ['image', 'legende', 'mot']);
      e.media(x.image, `photos[${i}].image`);
      e.option(x.legende, `photos[${i}].legende`);
      e.option(x.mot, `photos[${i}].mot`);
    });
  },
  async construire(a) {
    const { c, format: f } = a;
    const photos = (c.photos as (string | { image: string; legende?: string; mot?: string })[]).map((p) => (typeof p === 'string' ? { image: p } : p) as { image: string; legende?: string; mot?: string });
    const n = photos.length;
    const vise = photos.map((p, i) => Math.max(2.8, p.legende ? lecture(p.legende) + 0.6 : 0, i === 0 && c.titre ? lecture(c.titre, c.surtitre) : 0));
    const finTexte = c.fin ? Math.max(2.6, lecture(c.fin) + 0.4) : 0;
    let departs: number[], fin: number;
    if (a.voix) {
      const s = sequence(a, photos.map((p, i) => ({ mot: p.mot, titre: p.legende ?? '', lire: vise[i]! })), 0, 0.8);
      departs = [0, ...s.departs.slice(1)];
      fin = s.fin;
    } else {
      let t = 0;
      departs = vise.map((v) => { const d = t; t += v; return d; });
      fin = t;
    }
    let total = fin + finTexte;
    const musique = a.sons.find((s) => s.role === 'musique');
    if (musique) {
      try {
        await analyserRythme(a.projet, musique.source);
        const r = lireRythme(a.projet, musique.source);
        const temps = grille(r, 0, Math.max(total + 10, r.duree));
        if (temps.length > 2) {
          const proche = (t: number, apres: number) => temps.filter((x) => x > apres + 0.8).reduce((m, x) => (Math.abs(x - t) < Math.abs(m - t) ? x : m), Infinity);
          let avant = 0, decale = 0;
          departs = departs.map((t, i) => {
            if (i === 0) return 0;
            // Sans voix, chaque plan reprend sa longueur à partir de la coupe précédente.
            const voulu = a.voix ? t : t + decale;
            const p = proche(voulu, avant);
            const cale = Number.isFinite(p) && (!a.voix || Math.abs(p - t) < 0.4) ? p : voulu;
            decale = cale - t;
            return (avant = cale);
          });
          fin += a.voix ? 0 : decale;
          const bout = proche(fin, avant);
          if (Number.isFinite(bout) && !a.voix) fin = bout;
          total = fin + finTexte;
        }
      } catch (e) {
        a.avertissements.push(`coupes non calées sur la musique : ${messageDe(e)}`);
      }
    }
    departs = departs.map(arrondir);
    fin = arrondir(fin);
    a.duree = arrondir(total);
    if (a.voix) a.sousTitres = { modele: 'boite', taille: a.selon(0.064, 0.052, 0.054), y: a.selon(0.66, 0.77, 0.79), fond: a.accent, couleur: a.surAccent, couleurActive: a.surAccent };

    // Passages du thème, pris à tour de rôle.
    const passages = a.theme.passages;
    const D = 0.45;
    const calques: CalqueImage[] = [];
    for (const [i, p] of photos.entries()) {
      const source = a.media(p.image);
      const image = await loadImage(cheminMedia(a.projet, source));
      const passage = i ? passages[(i - 1) % passages.length]! : null;
      const debut = i ? arrondir(departs[i]! - D / 2) : 0;
      const bout = i < n - 1 ? departs[i + 1]! + D / 2 : c.fin ? fin + D / 2 : a.duree;
      // Une photo couchée dans un cadre debout (ou l'inverse) perdrait l'essentiel : elle reste entière sur un fond flou.
      const ecart = (image.width / image.height) / (f.largeur / f.hauteur);
      // De même une photo trop petite pour couvrir le cadre sans devenir floue.
      const floue = Math.max(f.largeur / image.width, f.hauteur / image.height) * 1.16 > 1.75 && Math.min(f.largeur / image.width, f.hauteur / image.height) * 1.16 < 1.75;
      const entiere = ecart > 1.9 || ecart < 0.52 || floue;
      const [z0, x0, y0, z1, x1, y1] = MOUVEMENTS[i % MOUVEMENTS.length]!;
      const calque: CalqueImage = {
        id: `photo${i + 1}`, type: 'image', source, debut, duree: arrondir(Math.min(bout, a.duree) - debut),
        camera: { de: { zoom: z0, x: x0, y: y0 }, a: { zoom: z1, x: x1, y: y1 } },
        ...(entiere ? { fondFlou: true, cadrage: 'contenir' as const } : {}),
        ...(passage ? { entree: { effet: passage, duree: D } } : {}),
      };
      if (passage?.startsWith('file')) calques.at(-1)!.sortie = { effet: passage, duree: D };
      calques.push(calque);
    }
    a.calques.push(...calques);
    // Le titre reste jusqu'au deuxième plan.
    const finTitre = c.titre ? arrondir(Math.min(departs[1] ?? fin, Math.max(vise[0]!, 2.4))) : 0;
    if (c.titre) {
      const d = finTitre;
      // Posé là où la première photo est la plus calme, et non sur son sujet.
      let calme: Awaited<ReturnType<typeof chercherCalme>> = null;
      if (!calques[0]!.fondFlou) {
        try {
          const image = await loadImage(cheminMedia(a.projet, calques[0]!.source));
          const k = 640 / Math.max(f.largeur, f.hauteur);
          const toile = createCanvas(Math.round(f.largeur * k), Math.round(f.hauteur * k));
          const zoom = Math.max(toile.width / image.width, toile.height / image.height) * 1.07;
          toile.getContext('2d').drawImage(image, (toile.width - image.width * zoom) / 2, (toile.height - image.height * zoom) / 2, image.width * zoom, image.height * zoom);
          calme = await chercherCalme(toile);
          if (calme) calme.zone = { x: calme.zone.x / toile.width, y: calme.zone.y / toile.height, l: calme.zone.l / toile.width, h: calme.zone.h / toile.height };
        } catch (e) {
          a.avertissements.push(`titre posé en bas, sujet de la première photo non cherché : ${messageDe(e)}`);
        }
      }
      let place: Place = calme?.place ?? 'bas';
      // Les sous-titres occupent le bas.
      if (a.sousTitres && place === 'bas') place = 'haut';
      const colonne = place === 'gauche' || place === 'droite';
      const large = colonne ? calme!.zone.l : 0.86;
      const x = colonne ? calme!.zone.x + large / 2 : 0.5;
      const titre = ajuster(c.titre, { taille: a.selon(0.13, 0.095, 0.11), largeur: large, hauteur: a.selon(0.2, 0.22, colonne ? 0.45 : 0.28), lignes: colonne ? 4 : 3, graisse: 800, police: a.titrage }, f);
      const sur = c.surtitre ? ajuster(c.surtitre.toUpperCase(), { taille: a.selon(0.05, 0.042, 0.042), largeur: large * 0.9, hauteur: 0.07, lignes: 1, police: a.police }, f) : null;
      const hSur = sur ? sur.h + 0.07 * Math.min(f.largeur, f.hauteur) / f.hauteur : 0;
      const total = hSur + titre.h;
      const depuis = place === 'haut' ? a.selon(0.14, 0.07, 0.08) : colonne ? 0.5 - total / 2 : a.selon(0.77, 0.89, 0.89) - total;
      const sortie = { sortie: { effet: 'fondu' as const, duree: 0.3 } };
      a.calques.push({ ...voile('voile_titre', 0, d, place, colonne ? large + 0.15 : Math.max(a.selon(0.45, 0.55, 0.6), total + 0.25)), ...sortie });
      if (sur) a.calques.push(texte('surtitre', sur, x, depuis + sur.h / 2 + 0.018 * Math.min(f.largeur, f.hauteur) / f.hauteur, 0, d, { couleur: a.surAccent, fond: { couleur: a.accent, marge: 0.018, arrondi: a.theme.arrondi }, entree: undefined, cles: {}, ...sortie }));
      // En place dès la première image : la miniature montre le titre.
      a.calques.push(texte('titre', titre, x, depuis + hSur + titre.h / 2, 0, d, { couleur: '#ffffff', ombre: { couleur: 'rgba(0,0,0,0.6)', flou: 0.02, dy: 0.004 }, entree: undefined, cles: {}, ...sortie }));
    }
    photos.forEach((p, i) => {
      if (!p.legende) return;
      const t = i ? arrondir(departs[i]! + 0.15) : finTitre || 0.2;
      const bout = i < n - 1 ? departs[i + 1]! - 0.1 : fin;
      if (bout - t < 1) return;
      const d = arrondir(bout - t);
      const b = ajuster(p.legende, { taille: a.selon(0.064, 0.05, 0.052), largeur: 0.8, hauteur: 0.1, lignes: 2, police: a.police }, f);
      // Au bas de la zone utile, sous le sujet.
      const y = a.selon(0.785, 0.945, 0.94) - b.h / 2;
      a.calques.push(texte(`legende${i + 1}`, b, 0.5, y, t, d, { couleur: a.theme.encreCarte, fond: { couleur: a.theme.carte, marge: 0.022, arrondi: a.theme.arrondi }, sortie: { effet: 'fondu', duree: 0.25 } }));
    });
    if (c.fin) {
      // Sous le carton : la dernière photo a fini.
      carton(a, 'fin', arrondir(fin - 0.2), arrondir(a.duree - fin + 0.2 + 0.35), { titre: c.fin });
    }
  },
};

// ── annonce ─────────────────────────────────────────────────────────────────

interface Point { titre: string; detail?: string; icone?: string; mot?: string }

const annonce: Gabarit = {
  description: 'Titre, trois points qui arrivent un à un, écran de fin',
  champs: ['surtitre', 'sousTitre', 'points', 'fin'],
  exemple: {
    titre: 'Rude arrive', surtitre: 'Nouveau', sousTitre: 'Le montage qui écoute',
    points: [{ titre: 'Coupe seul', detail: 'Les silences disparaissent' }, { titre: 'Sous-titre tout', detail: 'Calé au mot près' }, { titre: 'Reste chez vous', detail: 'Rien n’est envoyé' }],
    fin: { titre: 'Essayez dès ce soir', surtitre: 'Gratuit', detail: 'rude.local' },
  },
  verifier(c, e) {
    e.texte(c.titre, 'titre');
    e.option(c.surtitre, 'surtitre');
    e.option(c.sousTitre, 'sousTitre');
    e.liste(c.points, 'points', 3, 3).forEach((v, i) => {
      if (typeof v === 'string') return e.texte(v, `points[${i}]`);
      const x = e.objet(v, `points[${i}]`, ['titre', 'detail', 'icone', 'mot']);
      if (x.icone !== undefined) { e.texte(x.icone, `points[${i}].icone`); iconeDe(x.icone as string); }
      e.texte(x.titre, `points[${i}].titre`);
      e.option(x.detail, `points[${i}].detail`);
      e.option(x.mot, `points[${i}].mot`);
    });
    const fin = e.objet(c.fin, 'fin', ['titre', 'surtitre', 'detail', 'mot']);
    e.texte(fin.titre, 'fin.titre');
    for (const k of ['surtitre', 'detail', 'mot']) e.option(fin[k], `fin.${k}`);
  },
  construire(a) {
    const { c, format: f } = a;
    const points = (c.points as (string | Point)[]).map((p) => (typeof p === 'string' ? { titre: p } : p) as Point);
    const fin = c.fin as { titre: string; surtitre?: string; detail?: string; mot?: string };
    const parties = [...points.map((p) => ({ mot: p.mot, titre: p.titre, lire: Math.max(1.9, lecture(p.titre, p.detail) - 0.4) })), { mot: fin.mot, titre: fin.titre, lire: Math.max(2.8, lecture(fin.titre, fin.detail)) }];
    // Le dernier point reste un peu avant l'écran de fin.
    if (!a.voix) parties[2]!.lire += 1;
    const s = sequence(a, parties, Math.max(2.6, lecture(c.titre, c.sousTitre)), 1.6);
    const tFin = s.departs[3]!, premier = s.departs[0]!;
    a.duree = s.fin;
    a.calques.push(fondAnime(a));
    const debutListe = premier > 1.2 ? premier : 0;
    if (debutListe) carton(a, 'intro', 0, debutListe, { titre: c.titre, surtitre: c.surtitre, detail: c.sousTitre }, true);
    const tete = ajuster(c.titre, { taille: a.selon(0.115, 0.078, 0.09), largeur: 0.86, hauteur: a.selon(0.12, 0.13, 0.19), lignes: 2, graisse: 800, police: a.titrage }, f);
    const sortie = { sortie: { effet: 'fondu' as const, duree: 0.25 } };
    a.calques.push(texte('tete', tete, 0.5, a.selon(0.19, 0.115, 0.17), debutListe, arrondir(tFin - debutListe), { ...ombreDe(a), ...sortie }));

    const petit = Math.min(f.largeur, f.hauteur);
    const large = a.forme === 'large';
    // Debout et carré : trois cartes empilées, numéro à gauche. Large : trois colonnes, numéro en haut.
    const carte = a.selon({ l: 0.92, h: 0.16, ys: [0.36, 0.535, 0.71] }, { l: 0.92, h: 0.22, ys: [0.345, 0.59, 0.835] }, { l: 0.29, h: 0.62, ys: [0.61, 0.61, 0.61] });
    const rond = a.selon(0.14, 0.12, 0.15);
    const lRond = rond * petit / f.largeur, hRond = rond * petit / f.hauteur;
    // La même taille pour les trois : celle du texte le plus long.
    const place = { largeur: large ? carte.l - 0.035 : carte.l - lRond - a.selon(0.11, 0.1, 0) };
    const regler = (textes: string[], r: Omit<Regle, 'largeur'>) => {
      const taille = Math.min(...textes.map((t) => ajuster(t, { ...r, ...place }, f).taille));
      return textes.map((t) => ajuster(t, { ...r, ...place, taille }, f));
    };
    const titres = regler(points.map((p) => p.titre), { taille: a.selon(0.075, 0.062, 0.072), hauteur: a.selon(0.078, 0.11, 0.17), lignes: large ? 3 : 2, graisse: 800, police: a.titrage });
    const avecDetail = points.filter((p) => p.detail);
    const details = regler(avecDetail.map((p) => p.detail!), { taille: a.selon(0.052, 0.046, 0.052), hauteur: a.selon(0.064, 0.085, 0.17), lignes: large ? 4 : 2, graisse: 500, police: a.police });
    points.forEach((p, i) => {
      const t = i === 0 ? arrondir(debutListe + (a.voix ? Math.max(0, premier - debutListe) : 0.25)) : s.departs[i]!;
      const d = arrondir(tFin - t), id = `point${i + 1}`;
      const x = large ? 0.5 + (i - 1) * (carte.l + 0.025) : 0.5, y = carte.ys[i]!;
      const titre = titres[i]!, detail = p.detail ? details[avecDetail.indexOf(p)]! : null;
      const rx = large ? x : x - carte.l / 2 + lRond / 2 + a.selon(0.035, 0.03, 0);
      const ry = large ? y - carte.h / 2 + 0.12 : y;
      const entre = { entree: { effet: a.theme.clair || a.theme.arrivee === 'zoom' ? (large ? 'glisser-haut' as const : 'glisser-gauche' as const) : a.theme.arrivee, duree: 0.45, courbe: 'sortie' as const } };
      a.calques.push({
        id: `${id}_carte`, type: 'forme', forme: 'rectangle', debut: t, duree: d, x: arrondir(x), y, largeur: carte.l, hauteur: carte.h, arrondi: a.theme.arrondi,
        couleur: a.theme.carte, ...contourDe(a), ...entre, ...sortie,
      });
      if (p.icone) {
        a.calques.push({ ...icone(a, `${id}_icone`, p.icone, rx, ry, rond, arrondir(t + 0.15), arrondir(d - 0.15)), ...sortie });
      } else {
        a.calques.push(
          { id: `${id}_rond`, type: 'forme', forme: a.theme.pastille, debut: arrondir(t + 0.15), duree: arrondir(d - 0.15), x: arrondir(rx), y: arrondir(ry), largeur: arrondir(lRond), hauteur: arrondir(hRond), couleur: a.accent, entree: { effet: 'rebond', duree: 0.45 }, ...sortie },
          texte(`${id}_numero`, { texte: String(i + 1), police: 'Anton', graisse: 400, taille: arrondir(rond * 0.56), largeurMax: 0.2, interligne: 1, l: 0, h: 0 }, rx, ry, arrondir(t + 0.15), arrondir(d - 0.15), { couleur: a.surAccent, cles: {}, entree: { effet: 'rebond', duree: 0.45 }, ...sortie }),
        );
      }
      const entreTexte = { cles: {}, entree: { effet: 'fondu' as const, duree: 0.35 }, ...sortie };
      const ecart = a.selon(0.012, 0.018, 0.04), haut = titre.h + (detail ? ecart + detail.h : 0);
      const depuis = large ? ry + hRond / 2 + 0.045 : y - haut / 2;
      // À gauche du texte, tous les titres et détails partent du même bord.
      const bord = rx + lRond / 2 + a.selon(0.04, 0.035, 0);
      const place2 = (b: Bloc) => (large ? x : bord + b.l / 2);
      const aligne = large ? {} : { alignement: 'gauche' as const };
      a.calques.push(texte(`${id}_titre`, titre, place2(titre), depuis + titre.h / 2, arrondir(t + 0.25), arrondir(d - 0.25), { ...entreTexte, ...aligne, couleur: a.theme.encreCarte }));
      if (detail) a.calques.push(texte(`${id}_detail`, detail, place2(detail), depuis + titre.h + ecart + detail.h / 2, arrondir(t + 0.4), arrondir(d - 0.4), { ...entreTexte, ...aligne, couleur: a.theme.douxCarte }));
    });
    carton(a, 'fin', tFin, arrondir(a.duree - tFin + 0.35), { titre: fin.titre, surtitre: fin.surtitre, detail: fin.detail });
  },
};

// ── Commande ────────────────────────────────────────────────────────────────

export const GABARITS: Record<string, Gabarit> = { classement, citation, 'avant-apres': avantApres, audiogramme, diaporama, annonce };

export const listeGabarits = () => ({
  usage: 'rude gabarit <projet> --type <nom> --contenu contenu.json [--format short|youtube|carre] [--remplacer]',
  communs: 'titre, theme, accent (couleur), couleurs ([fond, fond2]), police, voix, musique (chemins), sousTitres (true ou false, avec une voix)',
  themes: Object.entries(THEMES).map(([nom, t]) => ({ theme: nom, description: t.description })),
  types: Object.entries(GABARITS).map(([nom, g]) => ({ type: nom, description: g.description, exemple: g.exemple })),
});

/** Un média du contenu : dans le projet, sinon à côté du fichier de contenu (il sera alors copié dans medias/). */
function trouver(projet: string, source: string, base: string): { dans?: string; dehors?: string } {
  const dossier = dossierDe(projet);
  const chemin = isAbsolute(source) ? source : resolve(dossier, source);
  if (!relative(dossier, chemin).startsWith('..') && existsSync(chemin)) return { dans: relative(dossier, chemin) };
  const dehors = resolve(base, source);
  if (existsSync(dehors)) return { dehors };
  throw new ErreurRude(`Média introuvable : ${source}`, `Chemin relatif au projet (medias/…) ou au fichier de contenu. Importez-le : rude importer ${projet} <fichier>`);
}

/** Copie sous un nom libre, sauf si le même fichier est déjà là : refaire un gabarit ne multiplie pas les copies. */
function copier(projet: string, dehors: string): string {
  const ext = extname(dehors).slice(1).toLowerCase();
  const nomme = join(dossierDe(projet), 'medias', basename(dehors));
  if (existsSync(nomme) && readFileSync(nomme).equals(readFileSync(dehors))) return `medias/${basename(dehors)}`;
  const { chemin, relatif } = nouveauMedia(projet, basename(dehors, extname(dehors)), ext);
  copyFileSync(dehors, chemin);
  if (existsSync(`${dehors}.json`)) copyFileSync(`${dehors}.json`, `${chemin}.json`);
  return relatif;
}

export async function gabarit(nom: string, { type, contenu, format, remplacer = false }: { type: string; contenu: string | Contenu; format?: string; remplacer?: boolean }) {
  const g = Object.hasOwn(GABARITS, type) ? GABARITS[type]! : undefined;
  if (!g) throw new ErreurRude(`Gabarit inconnu : « ${type} »`, `Types : ${Object.keys(GABARITS).join(', ')} (rude gabarit --liste)`);
  const exemple = `Exemple de contenu : ${JSON.stringify(g.exemple)}`;
  let c: Contenu, base = process.cwd();
  if (typeof contenu === 'string') {
    base = dirname(resolve(contenu));
    try { c = JSON.parse(readFileSync(resolve(contenu), 'utf8')) as Contenu; } catch (e) { throw new ErreurRude(`Contenu illisible : ${contenu} (${messageDe(e)})`, exemple); }
  } else c = contenu;
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new ErreurRude(`gabarit ${type} : le contenu est un objet JSON`, exemple);

  const medias: string[] = [];
  const e = exigences(type, g.exemple, medias);
  const admis = [...new Set([...COMMUNS, ...g.champs])];
  e.objet(c, 'contenu', admis);
  for (const k of ['theme', 'accent', 'police']) e.option(c[k], k);
  const theme = Object.hasOwn(THEMES, c.theme ?? 'nuit') ? THEMES[c.theme ?? 'nuit']! : undefined;
  if (!theme) throw new ErreurRude(`Thème inconnu : « ${c.theme} »`, `Thèmes : ${Object.keys(THEMES).join(', ')}`);
  if (c.couleurs !== undefined) e.liste(c.couleurs, 'couleurs', 2, 2).forEach((v, i) => e.texte(v, `couleurs[${i}]`));
  for (const v of [c.accent, ...(c.couleurs ?? [])]) if (v !== undefined && !lisible(v)) throw new ErreurRude(`Couleur illisible : « ${v} »`, 'Écrivez-la « #rrggbb ».');
  if (c.voix !== undefined) e.media(c.voix, 'voix');
  if (c.musique !== undefined) e.media(c.musique, 'musique');
  g.verifier(c, e);

  const formats = lireConfig().formats;
  if (format && !formats[format]) throw new ErreurRude(`Format inconnu : ${format}`, `Formats : ${Object.keys(formats).join(', ')}`);
  const existe = existsSync(join(dossierDe(nom), 'projet.json'));
  const ancien = existe ? lireProjet(nom) : null;
  if (ancien && (ancien.calques.length || ancien.sons.length) && !remplacer) {
    throw new ErreurRude(`Le projet « ${nom} » a déjà un montage (${ancien.calques.length} calques, ${ancien.sons.length} sons)`, 'Ajoutez --remplacer pour le refaire (l’ancien reste dans « rude historique »), ou donnez un autre nom.');
  }
  // Tout est vérifié avant de créer quoi que ce soit.
  const trouves = new Map(medias.map((m) => [m, trouver(nom, m, base)]));
  const projet: Projet = ancien ?? creerProjet(nom, typeof c.titre === 'string' ? c.titre : type, format ?? 'short');
  const dims = format ? formats[format]! : projet.format;
  const copies = new Map<string, string>();
  const media = (source: string) => {
    let v = copies.get(source);
    if (!v) {
      const t = trouves.get(source) ?? trouver(nom, source, base);
      copies.set(source, (v = t.dans ?? copier(nom, t.dehors!)));
    }
    return v;
  };

  const r = dims.hauteur / dims.largeur;
  const forme: Forme = r > 1.45 ? 'haut' : r < 0.8 ? 'large' : 'carre';
  const fonds: [string, string] = c.couleurs ?? theme.fonds;
  // Des couleurs de fond choisies à la main : l'encre du thème ne vaut que si elle s'y lit encore.
  const sur = (encre: string) => (fonds.every((f) => contraste(encre, f) >= 4.5) ? encre : surCouleur(fonds[0]));
  const accent: string = c.accent ?? theme.accent;
  const a: Atelier = {
    theme, accent, accentTexte: lisibleSur(accent, derriere(theme.fond, fonds, theme.halo ?? accent)), surAccent: surCouleur(accent), fonds, encreFond: sur(theme.encre),
    titrage: c.police ?? theme.police,
    c, projet: nom, format: dims, forme,
    selon: (haut, carre, large) => (forme === 'haut' ? haut : forme === 'carre' ? carre : large),
    carreDe: (l) => (l * dims.largeur) / dims.hauteur,
    police: c.police,
    voix: null, calques: [], sons: [], avertissements: [], media, duree: 0,
  };

  if (c.voix) {
    const source = media(c.voix), chemin = cheminMedia(nom, source);
    let mots = lireFiche(chemin)?.mots;
    if (!mots?.length) {
      dire(`transcription de ${source} (pas de calage des mots dans sa fiche)`);
      mots = (await ecouter(chemin, projet.langue)).mots;
    }
    if (!mots.length) throw new ErreurRude(`Aucune parole dans la voix ${source}`);
    const duree = (await sonder(chemin)).duree;
    a.voix = { source, mots, fin: ATTENTE + Math.min(duree || Infinity, mots.at(-1)!.fin) };
    a.sons.push({ id: 'voix', role: 'voix', source, debut: ATTENTE });
  }
  if (c.musique) a.sons.push({ id: 'musique', role: 'musique', source: media(c.musique), debut: 0, gain: c.voix ? -10 : -3, boucle: true, fonduEntree: 0.4, fonduSortie: 1.4 });

  await g.construire(a);
  // Les fonds durent autant que la vidéo, et rien ne dépasse sa fin.
  for (const k of a.calques) {
    if (k.id === 'fond') k.duree = a.duree;
    if (k.type === 'texte' && k.couleur === ENCRE) k.couleur = a.encreFond;
    if (k.type === 'texte' && k.couleur === DOUX) k.couleur = sur(theme.doux);
    k.debut = arrondir(k.debut);
    k.duree = arrondir(k.duree);
    // Un passage plus long que son calque serait coupé.
    for (const p of [k.entree, k.sortie]) if (p && p.duree > k.duree / 2) p.duree = arrondir(k.duree / 2);
    for (const cle of ['entree', 'cles', 'sortie'] as const) if (k[cle] === undefined || (cle === 'cles' && !Object.keys(k.cles!).length)) delete k[cle];
  }
  for (const s of a.sons) if (s.role === 'musique') s.duree = a.duree;

  const resultat: Projet = {
    ...projet, titre: typeof c.titre === 'string' ? c.titre : projet.titre, format: { ...dims }, fond: a.fonds[0], duree: a.duree,
    calques: a.calques, sons: a.sons,
  };
  delete resultat.sousTitres;
  delete resultat.effets;
  if (a.voix && (c.sousTitres ?? !!a.sousTitres)) {
    const fichier = sousTitresDe(nom, resultat.langue, a.voix.mots);
    resultat.sousTitres = { fichier, style: a.sousTitres ?? { modele: 'karaoke', y: a.selon(0.75, 0.93, 0.93), taille: 0.05, couleurActive: a.accentTexte, ...(theme.clair ? { couleur: a.encreFond, contour: '#ffffff' } : {}) } };
  }
  ecrireProjet(resultat);
  const { conseils } = await verifier(nom);
  return {
    projet: join(dossierDe(nom), 'projet.json'), type, format: `${dims.largeur}x${dims.hauteur}`, duree: a.duree, calques: a.calques.length, sons: a.sons.length,
    conseils, ...(a.avertissements.length ? { avertissements: a.avertissements } : {}), suite: `rude apercu ${nom} --auto 8`,
  };
}

/** soustitres/<langue>.json depuis les mots de la voix ; un fichier déjà là, peut-être corrigé, garde son nom. */
function sousTitresDe(nom: string, langue: string, mots: Mot[]): string {
  const places = mots.map((m) => ({ texte: m.texte, debut: m.debut + ATTENTE, fin: m.fin + ATTENTE }));
  const contenu = { langue, segments: ranger(segmenter(places)) };
  const dossier = join(dossierDe(nom), 'soustitres');
  let fichier = `${langue}.json`;
  for (let i = 2; existsSync(join(dossier, fichier)) && readFileSync(join(dossier, fichier), 'utf8') !== `${JSON.stringify(contenu, null, 2)}\n`; i++) fichier = `${langue}-${i}.json`;
  mkdirSync(dossier, { recursive: true });
  ecrireJson(join(dossier, fichier), contenu);
  return `soustitres/${fichier}`;
}

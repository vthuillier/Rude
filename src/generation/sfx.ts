// Bruitages de montage fabriqués par synthèse : instantanés, sans modèle, et identiques à graine égale.
import { writeFileSync } from 'node:fs';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire } from '../noyau/processus.ts';
import { cheminMedia, dureeProjet, ecrireFiche, ecrireProjet, lireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import type { Calque, Effet, PisteSon } from '../noyau/types.ts';

const HZ = 48000;
const TAU = 2 * Math.PI;
/** Crête de chaque fichier : -3 dBFS. Le volume se règle au montage, par `gain`. */
const CRETE = 10 ** (-3 / 20);

type Hasard = () => number;
/** mulberry32 : de 0 à 1, entièrement fixé par la graine. */
function hasard(graine: number): Hasard {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Atelier {
  /** Gauche et droite, à remplir. */
  g: Float64Array; d: Float64Array;
  duree: number;
  /** 0 à 1 : brillance, grain, réverbération. */
  i: number;
  alea: Hasard;
}

type Mode = 'bas' | 'bande' | 'haut';
/** Filtre à variables d'état (Cytomic) : la fréquence peut changer à chaque échantillon sans claquer. */
function filtrer(x: Float64Array, mode: Mode, frequence: number | ((t: number) => number), q = 0.7): Float64Array {
  const y = new Float64Array(x.length), k = 1 / q;
  let c1 = 0, c2 = 0, a1 = 0, a2 = 0, a3 = 0;
  for (let n = 0; n < x.length; n++) {
    if (!n || typeof frequence === 'function') {
      const f = typeof frequence === 'function' ? frequence(n / HZ) : frequence;
      const g = Math.tan((Math.PI * Math.min(Math.max(f, 10), HZ * 0.45)) / HZ);
      a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2;
    }
    const v3 = x[n]! - c2, v1 = a1 * c1 + a2 * v3, v2 = c2 + a2 * c1 + a3 * v3;
    c1 = 2 * v1 - c1; c2 = 2 * v2 - c2;
    y[n] = mode === 'bas' ? v2 : mode === 'bande' ? v1 * k : x[n]! - k * v1 - v2;
  }
  return y;
}

const bruit = (alea: Hasard, n: number) => Float64Array.from({ length: n }, () => alea() * 2 - 1);
/** Montée en cosinus puis chute exponentielle : ni l'une ni l'autre ne claque. `t` depuis le coup. */
const coup = (t: number, attaque: number, chute: number) =>
  (t < 0 ? 0 : t < attaque ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attaque) : Math.exp(-(t - attaque) / chute));
/** Bosse de 0 à 1 et retour, au sommet à la part `p` de la durée. */
const bosse = (u: number, p: number, raide = 1) =>
  (u <= 0 || u >= 1 ? 0 : (u < p ? Math.sin((Math.PI * u) / (2 * p)) : Math.cos((Math.PI * (u - p)) / (2 * (1 - p)))) ** (2 * raide));
const glisser = (de: number, a: number, u: number) => de * (a / de) ** Math.min(1, Math.max(0, u));

/** Ajoute une couche : `valeur(t)` en secondes depuis `debut`, placée dans la stéréo par `pan` (-1 à 1). */
function poser(a: Atelier, debut: number, longueur: number, valeur: (t: number, n: number) => number, pan: number | ((t: number) => number) = 0): void {
  const premier = Math.max(0, Math.round(debut * HZ)), fin = Math.min(a.g.length, Math.round((debut + longueur) * HZ));
  for (let n = premier; n < fin; n++) {
    const t = (n - premier) / HZ;
    const v = valeur(t, n - premier);
    const p = typeof pan === 'number' ? pan : pan(t);
    const angle = ((p + 1) * Math.PI) / 4;
    a.g[n]! += v * Math.cos(angle) * Math.SQRT2;
    a.d[n]! += v * Math.sin(angle) * Math.SQRT2;
  }
}

/** Phase intégrée d'une fréquence qui change : un glissando sans saut. */
function glissando(longueur: number, frequence: (t: number) => number): Float64Array {
  const y = new Float64Array(Math.ceil(longueur * HZ));
  let phase = 0;
  for (let n = 0; n < y.length; n++) { y[n] = Math.sin(phase); phase += (TAU * frequence(n / HZ)) / HZ; }
  return y;
}

/** Petite réverbération (quatre peignes amortis, deux passe-tout), décalée d'un canal à l'autre pour la largeur. */
function reverberer(a: Atelier, dose: number, temps: number): void {
  [a.g, a.d].forEach((canal, c) => {
    const envoi = filtrer(canal, 'haut', 150);
    const somme = new Float64Array(canal.length);
    for (const ms of [29.7, 37.1, 41.1, 43.7]) {
      const taille = Math.round((ms + c * 1.3) * 48);
      const retour = 10 ** ((-3 * taille) / HZ / temps);
      const ligne = new Float64Array(taille);
      let amorti = 0;
      for (let n = 0; n < canal.length; n++) {
        const sorti = ligne[n % taille]!;
        amorti += 0.6 * (sorti - amorti);
        ligne[n % taille] = envoi[n]! + amorti * retour;
        somme[n]! += sorti / 4;
      }
    }
    for (const ms of [5, 1.7]) {
      const taille = Math.round((ms + c * 0.2) * 48);
      const ligne = new Float64Array(taille);
      for (let n = 0; n < somme.length; n++) {
        const sorti = ligne[n % taille]!, entre = somme[n]! + sorti * 0.5;
        ligne[n % taille] = entre;
        somme[n] = sorti - entre * 0.5;
      }
    }
    for (let n = 0; n < canal.length; n++) canal[n]! += dose * somme[n]!;
  });
}

/** Souffle d'un passage : un bruit dont le filtre s'ouvre jusqu'au sommet puis se referme, en traversant la stéréo. */
function souffle(a: Atelier, { bas, haut, fin, p, corps, sub }: { bas: number; haut: number; fin: number; p: number; corps: number; sub: number }): void {
  const d = a.duree, n = a.g.length;
  const freq = (t: number) => (t / d < p ? glisser(bas, haut, (t / d / p) ** 1.5) : glisser(haut, fin, (t / d - p) / (1 - p)));
  const env = (t: number) => bosse(t / d, p, 1.6);
  for (const cote of [-1, 1]) {
    const x = bruit(a.alea, n);
    const air = filtrer(x, 'bande', freq, 1.4), grave = filtrer(x, 'bas', (t) => freq(t) * 0.35, 0.8), fil = filtrer(x, 'haut', 6000);
    const pan = (t: number) => Math.max(-1, Math.min(1, 0.55 * cote + 0.9 * (t / d - p)));
    poser(a, 0, d, (t, i) => env(t) * (air[i]! + corps * grave[i]!) * 0.5 + bosse(t / d, p, 3) * fil[i]! * 0.06 * a.i, pan);
  }
  if (sub) {
    const s = glissando(d, (t) => glisser(70, 38, t / d));
    poser(a, 0, d, (t, i) => bosse(t / d, p, 2) * s[i]! * sub);
  }
}

/** Cloche : partiels inharmoniques qui s'éteignent d'autant plus vite qu'ils sont aigus. */
function cloche(a: Atelier, debut: number, f: number, chute: number, niveau = 1, pan = 0): void {
  for (const [rapport, poids] of [[1, 1], [2.002, 0.45], [2.76, 0.25], [5.4, 0.12 * (0.4 + a.i)]] as const) {
    for (const cote of [-1, 1]) {
      // Deux voix à peine désaccordées : le battement donne la largeur.
      const ff = f * rapport * (1 + cote * 0.0012);
      if (ff > 18000) continue;
      poser(a, debut, a.duree - debut, (t) => Math.sin(TAU * ff * t) * coup(t, 0.003, chute / rapport ** 0.7) * poids * niveau * 0.5, pan + cote * 0.45);
    }
  }
  const choc = filtrer(bruit(a.alea, Math.round(0.012 * HZ)), 'bande', f * 4, 1.5);
  poser(a, debut, 0.012, (t, i) => choc[i]! * coup(t, 0.001, 0.002) * 0.25 * niveau, pan);
}

/** Petit choc sec : bruit passé dans une résonance. */
function claquement(a: Atelier, debut: number, f: number, q: number, chute: number, niveau: number, pan = 0): void {
  const longueur = Math.min(chute * 9, 0.25);
  const x = filtrer(bruit(a.alea, Math.ceil(longueur * HZ)), 'bande', f, q);
  poser(a, debut, longueur, (t, i) => x[i]! * coup(t, 0.0008, chute) * niveau, pan);
}

interface Genre { duree: number; aide: string; /** Se cale par son milieu : son point le plus fort tombe au hasard. */ centre?: true; /** Durée sous laquelle il n'y aurait aucun coup à entendre. */ mini?: number; reverbe?: [dose: number, temps: number]; faire: (a: Atelier) => void }

const GENRES: Record<string, Genre> = {
  whoosh: { duree: 0.6, aide: 'souffle de transition ; sommet au milieu', reverbe: [0.18, 0.5], faire: (a) => souffle(a, { bas: 250, haut: 2500 + 4500 * a.i, fin: 500, p: 0.5, corps: 0.6, sub: 0 }) },
  'whoosh-grave': { duree: 0.9, aide: 'souffle lourd, pour un grand changement ; sommet au milieu', reverbe: [0.2, 0.8], faire: (a) => souffle(a, { bas: 80, haut: 500 + 900 * a.i, fin: 110, p: 0.55, corps: 1.6, sub: 0.45 }) },
  impact: {
    duree: 1.5, aide: 'coup de grosse caisse cinéma, sur une révélation', reverbe: [0.35, 1.4],
    faire: (a) => {
      const corps = glissando(a.duree, (t) => 38 + 110 * Math.exp(-t / 0.05));
      poser(a, 0, a.duree, (t, i) => Math.tanh(corps[i]! * (1.3 + a.i)) * coup(t, 0.003, a.duree * 0.22));
      for (const cote of [-1, 1]) {
        const x = filtrer(bruit(a.alea, a.g.length), 'bas', (t) => glisser(500 + 3000 * a.i, 120, t / 0.4), 0.7);
        poser(a, 0, a.duree, (t, i) => x[i]! * coup(t, 0.002, 0.11) * 0.55, cote * 0.7);
      }
      claquement(a, 0, 3200, 0.8, 0.006, 0.5 + 0.4 * a.i);
    },
  },
  riser: {
    duree: 3, aide: 'montée de tension ; à terminer sur la coupe', reverbe: [0.12, 0.6],
    faire: (a) => {
      const d = a.duree, env = (t: number) => (t / d) ** 1.8 * Math.min(1, (d - t) / 0.03);
      for (const cote of [-1, 1]) {
        const x = filtrer(bruit(a.alea, a.g.length), 'bande', (t) => glisser(250, 5000 + 5000 * a.i, t / d), 2.2);
        poser(a, 0, d, (t, i) => x[i]! * env(t) * 0.55, cote * 0.8);
        const son = glissando(d, (t) => glisser(110, 880 + 880 * a.i, (t / d) ** 1.3) * (1 + cote * 0.006));
        // Le tremblement s'accélère : c'est lui qui annonce l'arrivée.
        poser(a, 0, d, (t, i) => Math.tanh(son[i]! * 2) * env(t) * 0.22 * (0.75 + 0.25 * Math.cos(TAU * (3 * t + (6 * t * t) / d))), cote * 0.5);
      }
    },
  },
  descente: {
    duree: 2, aide: 'chute qui retombe, après un sommet', reverbe: [0.25, 1],
    faire: (a) => {
      const d = a.duree, env = (t: number) => coup(t, 0.02, d * 0.4) * Math.min(1, (d - t) / 0.1);
      for (const cote of [-1, 1]) {
        const x = filtrer(bruit(a.alea, a.g.length), 'bande', (t) => glisser(4000 + 5000 * a.i, 150, t / d), 1.8);
        poser(a, 0, d, (t, i) => x[i]! * env(t) * 0.5, cote * 0.8);
        const son = glissando(d, (t) => glisser(880, 55, t / d) * (1 + cote * 0.006));
        poser(a, 0, d, (t, i) => son[i]! * env(t) * 0.35, cote * 0.4);
      }
    },
  },
  pop: {
    duree: 0.15, aide: 'bulle : apparition d’un élément', reverbe: [0.08, 0.2],
    faire: (a) => {
      const ton = 0.85 + 0.3 * a.alea();
      const son = glissando(a.duree, (t) => ton * glisser(260, 750 + 500 * a.i, t / 0.045));
      poser(a, 0.004, a.duree, (t, i) => son[i]! * coup(t, 0.004, 0.022));
      claquement(a, 0.004, 2500, 1, 0.002, 0.2);
    },
  },
  clic: {
    duree: 0.08, aide: 'clic de souris ou de bouton',
    faire: (a) => {
      claquement(a, 0.004, 3800 + 1500 * a.i, 2.5, 0.0025, 1);
      poser(a, 0.004, a.duree, (t) => Math.sin(TAU * 1900 * t) * coup(t, 0.001, 0.006) * 0.4);
      claquement(a, 0.028, 2600, 3, 0.002, 0.45);
    },
  },
  ding: { duree: 1.5, aide: 'clochette : une bonne idée, un point marqué', reverbe: [0.2, 1.2], faire: (a) => cloche(a, 0.003, 1046.5, a.duree * 0.3) },
  notification: {
    duree: 0.8, aide: 'deux notes de message reçu', reverbe: [0.15, 0.5],
    faire: (a) => { cloche(a, 0.003, 880, 0.12, 1, -0.2); cloche(a, 0.13, 1318.5, a.duree * 0.22, 1, 0.2); },
  },
  'frappe-clavier': {
    duree: 2, mini: 0.1, aide: 'quelqu’un tape au clavier : texte en « machine »', reverbe: [0.06, 0.25],
    faire: (a) => {
      for (let t = 0.02; t < a.duree - 0.07; t += 0.06 + a.alea() * (0.14 - 0.07 * a.i)) {
        const pan = a.alea() * 0.5 - 0.25, force = 0.6 + 0.4 * a.alea();
        claquement(a, t, 2200 + 2600 * a.alea(), 1.6, 0.004, force, pan);
        claquement(a, t + 0.002, 220 + 180 * a.alea(), 3, 0.008, force * 0.9, pan);
        claquement(a, t + 0.045 + 0.02 * a.alea(), 4200, 2, 0.003, force * 0.25, pan);
      }
    },
  },
  'tic-tac': {
    duree: 4, mini: 0.1, aide: 'horloge : attente, compte à rebours (un tic par demi-seconde)', reverbe: [0.1, 0.35],
    faire: (a) => {
      for (let k = 0; 0.01 + k * 0.5 < a.duree - 0.05; k++) {
        const tic = k % 2 === 0, t = 0.01 + k * 0.5;
        claquement(a, t, tic ? 3100 : 2200, 9, 0.006, tic ? 1 : 0.85, tic ? -0.15 : 0.15);
        claquement(a, t, tic ? 900 : 650, 6, 0.012, 0.35, tic ? -0.15 : 0.15);
      }
    },
  },
  glitch: {
    duree: 0.6, aide: 'bogue numérique : coupe volontairement brutale', centre: true,
    faire: (a) => {
      for (let t = 0; t < a.duree - 0.01;) {
        const l = Math.min(a.duree - t, 0.02 + a.alea() * 0.06), sorte = Math.floor(a.alea() * 4), f = 80 * 2 ** (a.alea() * 6);
        const pan = a.alea() * 1.6 - 0.8, pas = 4 + Math.floor(a.alea() * 30 * (0.3 + a.i)), x = bruit(a.alea, Math.ceil(l * HZ));
        // 2 ms de bord : haché, mais sans claquement de continu.
        const bord = (u: number) => Math.min(1, u / 0.002, (l - u) / 0.002);
        if (sorte < 3) {
          poser(a, t, l, (u, i) => bord(u) * (sorte === 0 ? Math.sign(Math.sin(TAU * f * u)) * 0.5
            : sorte === 1 ? x[i - (i % pas)]! * 0.7 : Math.round(Math.sin(TAU * f * 3 * u) * 3) / 3 * (i % 480 < 240 ? 0.7 : 0)), pan);
        }
        t += l;
      }
    },
  },
  vinyle: {
    duree: 5, aide: 'craquements de vieux disque, sous une voix ou un souvenir',
    faire: (a) => {
      for (const cote of [-1, 1]) {
        const souffle = filtrer(filtrer(bruit(a.alea, a.g.length), 'haut', 900), 'bas', 7000);
        const roulement = filtrer(bruit(a.alea, a.g.length), 'bas', 70);
        poser(a, 0, a.duree, (_t, i) => souffle[i]! * 0.012 + roulement[i]! * 0.25, cote * 0.8);
      }
      const craque = Math.round(a.duree * (12 + 40 * a.i));
      for (let k = 0; k < craque; k++) claquement(a, a.alea() * (a.duree - 0.02), 1200 + 6000 * a.alea(), 1.2, 0.0004 + 0.001 * a.alea(), 0.08 + a.alea() ** 4, a.alea() * 1.4 - 0.7);
    },
  },
  obturateur: {
    duree: 0.35, aide: 'déclencheur d’appareil photo : arrêt sur image', reverbe: [0.07, 0.2],
    faire: (a) => {
      for (const [t, force] of [[0.008, 1], [0.105, 0.75]] as const) {
        claquement(a, t, 2100, 1.2, 0.006, force, -0.2);
        claquement(a, t + 0.003, 5200, 7, 0.01, force * 0.5 * (0.4 + a.i), 0.25);
        claquement(a, t, 320, 4, 0.012, force * 0.6);
      }
    },
  },
  'sub-drop': {
    duree: 1.5, aide: 'infrabasse qui plonge (à peine audible sur un téléphone)',
    faire: (a) => {
      const son = glissando(a.duree, (t) => glisser(130, 30, (t / a.duree) ** 0.6));
      poser(a, 0, a.duree, (t, i) => Math.tanh(son[i]! * (1 + 3 * a.i)) * coup(t, 0.008, a.duree * 0.45) * Math.min(1, (a.duree - t) / 0.15));
    },
  },
  'swoosh-papier': {
    duree: 0.45, aide: 'feuille qu’on glisse : carte ou panneau qui arrive ; sommet au milieu',
    faire: (a) => {
      for (const cote of [-1, 1]) {
        const x = filtrer(filtrer(bruit(a.alea, a.g.length), 'haut', (t) => glisser(900, 2600, t / a.duree)), 'bas', 6000 + 6000 * a.i);
        // Grain irrégulier : les fibres du papier qui accrochent.
        const grain = filtrer(bruit(a.alea, a.g.length), 'bas', 90);
        poser(a, 0, a.duree, (t, i) => x[i]! * bosse(t / a.duree, 0.5, 1.4) * Math.max(0, 0.5 + 9 * grain[i]!), cote * 0.6);
      }
    },
  },
  succes: {
    duree: 1.2, aide: 'arpège qui monte : réussite, objectif atteint', reverbe: [0.2, 0.8],
    faire: (a) => [1046.5, 1318.5, 1568, 2093].forEach((f, k) => cloche(a, 0.003 + k * 0.085, f, k === 3 ? a.duree * 0.25 : 0.12, 0.8, -0.45 + k * 0.3)),
  },
  erreur: {
    duree: 0.6, aide: 'deux notes basses qui refusent', reverbe: [0.08, 0.3],
    faire: (a) => {
      [[0.005, 233], [0.2, 175]].forEach(([debut, f], k) => {
        const l = k ? a.duree - debut! : 0.17;
        const x = filtrer(Float64Array.from({ length: Math.ceil(l * HZ) }, (_, n) => Math.sign(Math.sin((TAU * f! * n) / HZ)) + Math.sign(Math.sin((TAU * f! * 1.003 * n) / HZ))), 'bas', 1200 + 2000 * a.i, 1);
        poser(a, debut!, l, (t, i) => x[i]! * 0.4 * Math.min(1, t / 0.008, (l - t) / 0.04));
      });
    },
  },
  'battement-coeur': {
    duree: 3, mini: 0.4, aide: 'cœur qui bat (70 par minute, plus vite avec --intensite)', reverbe: [0.1, 0.4],
    faire: (a) => {
      const periode = 60 / (55 + 45 * a.i);
      for (let t = 0.02; t < a.duree - 0.3; t += periode) {
        for (const [retard, f, force] of [[0, 62, 1], [0.24, 74, 0.7]] as const) {
          const son = glissando(0.2, (u) => f * (0.65 + 0.35 * Math.exp(-u / 0.03)));
          poser(a, t + retard, 0.2, (u, i) => Math.tanh(son[i]! * 1.8) * coup(u, 0.012, 0.035) * force);
          claquement(a, t + retard, 160, 1, 0.012, force * 0.5);
        }
      }
    },
  },
  vent: {
    duree: 6, aide: 'vent continu, ambiance d’extérieur (boucle possible en ambiance)',
    faire: (a) => {
      const bord = Math.min(0.6, a.duree / 4);
      for (const cote of [-1, 1]) {
        for (const [base, q, niveau] of [[380, 1.5, 1], [950 + 700 * a.i, 5, 0.25 * a.i + 0.08]] as const) {
          const phases = [a.alea() * TAU, a.alea() * TAU, a.alea() * TAU];
          // Rafales : trois lentes ondulations sans rapport entre elles.
          const rafale = (t: number) => (Math.sin(TAU * 0.13 * t + phases[0]!) + Math.sin(TAU * 0.31 * t + phases[1]!) * 0.6 + Math.sin(TAU * 0.71 * t + phases[2]!) * 0.3) / 1.9;
          const x = filtrer(bruit(a.alea, a.g.length), 'bande', (t) => base * 2 ** (0.8 * rafale(t)), q);
          poser(a, 0, a.duree, (t, i) => x[i]! * niveau * (0.65 + 0.35 * rafale(t)) * Math.min(1, t / bord, (a.duree - t) / bord), cote * 0.85);
        }
      }
    },
  },
};

export const SFX: Record<string, string> = Object.fromEntries(Object.entries(GENRES).map(([nom, g]) => [nom, `${g.aide} (${g.duree} s)`]));

export interface Demande { type: string; duree?: number | undefined; intensite?: number | undefined; graine?: number | undefined }

/** Le bruitage en mémoire ; `pic` : instant (s) où il est le plus fort, à caler sur ce qui se voit. */
export function synthetiser({ type, duree, intensite = 0.6, graine = 1 }: Demande): { g: Float64Array; d: Float64Array; duree: number; pic: number } {
  const genre = Object.hasOwn(GENRES, type) ? GENRES[type]! : undefined;
  if (!genre) throw new ErreurRude(`Bruitage inconnu : ${type}`, `Types : ${Object.keys(GENRES).join(', ')}`);
  const longueur = duree ?? genre.duree;
  const mini = genre.mini ?? 0.05;
  if (!(longueur >= mini && longueur <= 60)) throw new ErreurRude(`Durée invalide pour ${type} : ${longueur} s`, `De ${mini} à 60 secondes.`);
  if (!(intensite >= 0 && intensite <= 1)) throw new ErreurRude(`Intensité invalide : ${intensite}`, 'De 0 à 1.');
  if (!Number.isInteger(graine)) throw new ErreurRude(`Graine invalide : ${graine}`, 'Un nombre entier.');
  const n = Math.round(longueur * HZ);
  const a: Atelier = { g: new Float64Array(n), d: new Float64Array(n), duree: n / HZ, i: intensite, alea: hasard(graine) };
  genre.faire(a);
  if (genre.reverbe) reverberer(a, genre.reverbe[0] * (0.5 + intensite), genre.reverbe[1]);
  // Sans composante continue, et deux bords à zéro : rien ne claque quand on le pose.
  const g = filtrer(a.g, 'haut', 22), d = filtrer(a.d, 'haut', 22);
  const entree = Math.min(96, n >> 2), sortie = Math.min(Math.round(0.02 * HZ), n >> 2);
  let crete = 0;
  for (const c of [g, d]) {
    for (let i = 0; i < entree; i++) c[i]! *= i / entree;
    for (let i = 0; i < sortie; i++) c[n - 1 - i]! *= i / sortie;
    for (const v of c) crete = Math.max(crete, Math.abs(v));
  }
  const echelle = CRETE / (crete || 1);
  for (const c of [g, d]) for (let i = 0; i < n; i++) c[i]! *= echelle;
  // Sommet : la tranche de 30 ms la plus énergique.
  const tranche = Math.min(n, Math.round(0.03 * HZ)), pas = Math.max(1, tranche >> 2);
  let meilleur = 0, pic = 0;
  for (let p = 0; p + tranche <= n; p += pas) {
    let e = 0;
    for (let i = p; i < p + tranche; i++) e += g[i]! * g[i]! + d[i]! * d[i]!;
    if (e > meilleur) { meilleur = e; pic = (p + tranche / 2) / HZ; }
  }
  return { g, d, duree: n / HZ, pic: Math.round((genre.centre ? n / HZ / 2 : pic) * 1000) / 1000 };
}

function wav(g: Float64Array, d: Float64Array): Buffer {
  const octets = g.length * 4, b = Buffer.alloc(44 + octets);
  b.write('RIFF', 0); b.writeUInt32LE(36 + octets, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(HZ, 24); b.writeUInt32LE(HZ * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(octets, 40);
  for (let i = 0; i < g.length; i++) {
    b.writeInt16LE(Math.round(g[i]! * 32767), 44 + i * 4);
    b.writeInt16LE(Math.round(d[i]! * 32767), 46 + i * 4);
  }
  return b;
}

export function sfx(nom: string, { fichier, ...demande }: Demande & { fichier?: string | undefined }): Media & { pic: number } {
  lireProjet(nom);
  const { type, intensite = 0.6, graine = 1 } = demande;
  const s = synthetiser(demande);
  const { chemin, relatif } = nouveauMedia(nom, (fichier ?? type).replace(/\.wav$/i, ''), 'wav');
  writeFileSync(chemin, wav(s.g, s.d));
  ecrireFiche(chemin, { fichier: relatif, outil: 'sfx', cree: new Date().toISOString(), duree: s.duree, graine, demande: { type, duree: s.duree, intensite, graine, pic: s.pic } });
  return { source: relatif, chemin, duree: s.duree, pic: s.pic };
}

/** Le bruit qui va avec chaque passage, quand on n'en impose pas. Un fondu ou un flou reste silencieux. */
const SONORES: Partial<Record<Effet, string>> = {
  zoom: 'whoosh', rebond: 'pop', rotation: 'whoosh', 'zoom-flou': 'whoosh', 'file-gauche': 'whoosh', 'file-droite': 'whoosh',
  'glisser-haut': 'whoosh', 'glisser-bas': 'whoosh', 'glisser-gauche': 'whoosh', 'glisser-droite': 'whoosh',
  'balayage-droite': 'swoosh-papier', 'balayage-gauche': 'swoosh-papier', 'balayage-haut': 'swoosh-papier', 'balayage-bas': 'swoosh-papier',
  volets: 'swoosh-papier', iris: 'whoosh-grave', glitch: 'glitch',
};
/** L'entrée des habillages, dessinée par eux : un genre, ou la raison de se taire. */
const HABILLAGES: Record<string, { genre: string } | { raison: string }> = {
  icone: { genre: 'pop' }, nom: { genre: 'whoosh' }, titre: { genre: 'whoosh' }, chapitre: { genre: 'swoosh-papier' },
  rebours: { genre: 'pop' }, compteur: { genre: 'pop' }, abonnement: { genre: 'pop' }, reseaux: { genre: 'pop' },
  citation: { genre: 'swoosh-papier' }, fin: { genre: 'whoosh' }, localisation: { genre: 'pop' }, alerte: { genre: 'whoosh' },
  fleche: { genre: 'swoosh-papier' }, 'avant-apres': { genre: 'whoosh' },
  progression: { raison: 'barre continue, sans entrée' }, spectre: { raison: 'suit le son, sans entrée' },
  generique: { raison: 'défilement continu' }, fond: { raison: 'un fond n’a pas d’entrée' }, cinetique: { raison: 'rythmé par la voix' },
};
/** Les habillages sont en place en moins d'une demi-seconde : le coup tombe au milieu de cette arrivée. */
const ARRIVEE = 0.4;

/** Le passage d'un calque animé : son bruit et l'instant du coup, ou pourquoi il reste muet. `null` : rien ne bouge. */
function passage(c: Calque): { genre: string; milieu: number } | { raison: string } | null {
  if (c.entree && SONORES[c.entree.effet]) return { genre: SONORES[c.entree.effet]!, milieu: c.debut + c.entree.duree / 2 };
  if (c.type === 'code' && c.module.startsWith('rude:habillage/')) {
    const h = HABILLAGES[c.module.slice('rude:habillage/'.length)];
    if (!h) return { raison: 'habillage sans entrée connue' };
    if ('raison' in h) return h;
    return c.parametres?.['depart'] === 'pose' ? { raison: 'déjà en place (depart: pose)' } : { genre: h.genre, milieu: c.debut + ARRIVEE / 2 };
  }
  return c.entree ? { raison: `entrée « ${c.entree.effet} » silencieuse` } : null;
}

/** Sons continus : ils n'ont pas de coup à caler sur un passage. */
const CONTINUS = ['vinyle', 'vent', 'tic-tac'];
/** Graines tour à tour : deux passages de suite ne sonnent pas pareil, sans multiplier les fichiers. */
const VARIANTES = 4;
/** Deux sommets plus proches que ça ne feraient qu'un bruit doublé. */
const VOISINS = 0.2;

const ms = (t: number) => Math.round(t * 1000) / 1000;

export function ponctuer(nom: string, { type, gain = -14, remplacer = false }: { type?: string | undefined; gain?: number | undefined; remplacer?: boolean | undefined }) {
  const projet = lireProjet(nom);
  const possibles = Object.keys(GENRES).filter((g) => !CONTINUS.includes(g));
  if (type !== undefined && !possibles.includes(type)) {
    throw new ErreurRude(CONTINUS.includes(type) ? `« ${type} » est un son continu : il ne ponctue pas un passage` : `Bruitage inconnu : ${type}`, `Types : ${possibles.join(', ')}`);
  }
  const avant = projet.sons.length;
  // On ne retire que ce que `ponctuer` a posé lui-même : un id d'après un calque, et l'un de ses fichiers. Le reste est à la main.
  const calques = new Set(projet.calques.map((c) => `sfx_${c.id}`));
  const posee = (s: PisteSon) => {
    const genre = /^medias\/sfx-(.+?)-\d+(-\d+)?\.wav$/.exec(s.source)?.[1];
    const fiche = genre === undefined ? null : lireFiche(cheminMedia(nom, s.source));
    return calques.has(s.id) && fiche?.outil === 'sfx' && fiche.demande.type === genre;
  };
  if (remplacer) projet.sons = projet.sons.filter((s) => !posee(s));
  const retires = avant - projet.sons.length;
  const fin = dureeProjet(projet);
  const fiches = projet.sons.map((s) => ({ s, fiche: lireFiche(cheminMedia(nom, s.source)) })).filter((x) => x.fiche?.outil === 'sfx');
  const sommets = fiches.map(({ s, fiche }) => s.debut + (Number(fiche!.demande.pic) - (s.depart ?? 0)) / (s.vitesse ?? 1));
  /** Combien de fois chaque type est déjà posé : la rotation des graines reprend là. */
  const poses = new Map<string, number>();
  for (const { fiche } of fiches) poses.set(String(fiche!.demande.type), (poses.get(String(fiche!.demande.type)) ?? 0) + 1);
  const passages = [...projet.calques].sort((a, b) => a.debut - b.debut).flatMap((c) => { const x = passage(c); return x ? [{ c, x }] : []; });

  const sources = new Set<string>();
  /** Le fichier d'une variante, repris d'une fois sur l'autre. */
  const fabriquer = (genre: string) => {
    const rang = poses.get(genre) ?? 0, graine = 1 + (rang % VARIANTES);
    poses.set(genre, rang + 1);
    const base = `sfx-${genre}-${graine}`, source = `medias/${base}.wav`;
    const fiche = lireFiche(cheminMedia(nom, source));
    const connu = fiche?.outil === 'sfx' && fiche.demande.type === genre && fiche.demande.intensite === 0.6 && fiche.demande.graine === graine;
    return connu ? { source, pic: Number(fiche.demande.pic) } : sfx(nom, { type: genre, graine, fichier: base });
  };
  const ajoutes: { id: string; calque: string; source: string; debut: number; sommet: number }[] = [];
  const ignores: { calque: string; raison: string }[] = [];
  for (const { c, x } of passages) {
    const id = `sfx_${c.id}`;
    const raison = 'raison' in x ? x.raison
      : x.milieu >= fin ? 'entrée après la fin de la vidéo'
      : projet.sons.some((s) => s.id === id) ? `déjà ponctué (piste ${id})`
      : sommets.some((t) => Math.abs(t - x.milieu) < VOISINS) ? 'un autre bruit tombe au même moment'
      : '';
    if (raison || 'raison' in x) { ignores.push({ calque: c.id, raison }); continue; }
    const { milieu } = x;
    const son = fabriquer(type ?? x.genre);
    sources.add(son.source);
    // Un passage au tout début : on entre dans le son plutôt que de le retarder.
    const debut = milieu - son.pic;
    projet.sons.push({ id, role: 'effet', source: son.source, debut: ms(Math.max(0, debut)), ...(debut < 0 ? { depart: ms(-debut) } : {}), gain });
    sommets.push(milieu);
    ajoutes.push({ id, calque: c.id, source: son.source, debut: ms(Math.max(0, debut)), sommet: ms(milieu) });
  }
  if (ajoutes.length || retires) ecrireProjet(projet);
  if (!passages.some(({ x }) => 'genre' in x)) dire('aucune entrée animée dans les calques (un fondu ou un flou reste silencieux)');
  return { ajoutes, ignores, ...(retires ? { retires } : {}), sources: [...sources] };
}

// anime.js pour les calques `code` : `import { animer, stagger, spring } from 'rude/anime'`.
// Tout ce qui vient d'anime.js s'importe d'ici, jamais de 'animejs' : ce module règle son moteur pour Rude.
// Les durées, délais et positions sont en SECONDES, et rien n'avance seul : c'est `infos.t` qui choisit l'instant.
import { createTimeline, engine, type Timeline, type TimelineParams } from 'animejs';

export * from 'animejs';

// Réglages globaux d'anime.js. Sans sa boucle, aucun minuteur ne peut retenir le processus.
engine.timeUnit = 's';
engine.useDefaultMainLoop = false;
engine.defaults.autoplay = false;

/**
 * Construit une timeline une fois pour toutes et rend `(t) => cibles` : les mêmes objets, mis dans leur
 * état à la seconde `t`, quel que soit l'ordre des appels. Avant le début : l'état de départ ; après la fin : l'état final.
 *
 * `cibles` : des objets simples (ou un tableau, ou un objet qui les regroupe), à l'état de départ, et réservés
 * à cette animation. Leurs valeurs changent à l'appel suivant : les lire tout de suite.
 */
export function animer<C extends object>(cibles: C, decrire: (tl: Timeline, cibles: C) => void, reglages: TimelineParams = {}): (t: number) => C {
  const tl = createTimeline({ ...reglages, autoplay: false });
  decrire(tl, cibles);
  // Un aller-retour : une couleur ou une unité a alors la même écriture avant sa première visite qu'après.
  tl.seek(tl.iterationDuration, true).seek(0, true);
  return (t) => {
    // Rappels coupés : ils dépendraient des instants déjà visités.
    tl.seek(t, true);
    return cibles;
  };
}

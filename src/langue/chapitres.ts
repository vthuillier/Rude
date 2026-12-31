// Chapitres YouTube : « 0:00 Introduction », calés sur un instant ou sur un mot entendu.
import { ErreurRude } from '../noyau/erreurs.ts';
import type { Segment } from '../noyau/types.ts';
import { nu } from '../rendu/soustitres.ts';
import { avecMots } from './segments.ts';

export interface Chapitre { titre: string; t?: number; mot?: string }

const horloge = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, n = (v: number) => String(v).padStart(2, '0');
  return `${h ? `${h}:${n(m)}` : m}:${n(s % 60)}`;
};

/** Premier instant, à partir de `depuis`, où l'expression est dite. */
function instantDe(segments: Segment[], expression: string, depuis: number): number | undefined {
  const mots = avecMots(segments).flatMap((s) => s.mots);
  const formes = mots.map((m) => [nu(m.texte), nu(m.texte).replace(/^(qu|[cdjlmnst])'/, '')]);
  const voulu = expression.split(/\s+/).map(nu).filter(Boolean);
  if (!voulu.length) return undefined;
  return mots.find((m, i) => m.debut >= depuis && voulu.every((v, j) => formes[i + j]?.includes(v)))?.debut;
}

export function texteChapitres(liste: unknown, segments: Segment[] | null, duree: number): string {
  const aide = 'Liste JSON : [{"t": 0, "titre": "Introduction"}, {"mot": "deuxièmement", "titre": "La suite"}]';
  if (!Array.isArray(liste) || liste.length < 3) throw new ErreurRude('Il faut au moins 3 chapitres', aide);
  let precedent = -Infinity;
  const places = (liste as Chapitre[]).map((c, i) => {
    if (!c || typeof c.titre !== 'string' || !c.titre.trim() || (typeof c.t === 'number') === (typeof c.mot === 'string')) {
      throw new ErreurRude(`Chapitre ${i + 1} : il faut « titre » et soit « t » (secondes), soit « mot »`, aide);
    }
    let t = c.t;
    if (c.mot !== undefined) {
      if (!segments) throw new ErreurRude(`Chapitre « ${c.titre} » : pas de sous-titres où chercher « ${c.mot} »`, 'rude soustitrer <projet>, ou donnez « t »');
      t = instantDe(segments, c.mot, Math.max(0, precedent));
      if (t === undefined) throw new ErreurRude(`Chapitre « ${c.titre} » : « ${c.mot} » n’est pas dit après le chapitre précédent`, 'Vérifiez les sous-titres, ou donnez « t »');
    }
    // YouTube compte en secondes entières.
    const s = Math.floor(t!);
    if (i === 0 && s !== 0) throw new ErreurRude(`Le premier chapitre doit être à 0:00 (ici ${horloge(Math.max(0, s))})`, 'Donnez "t": 0 au premier');
    if (i > 0 && s - Math.floor(precedent) < 10) throw new ErreurRude(`Chapitre « ${c.titre} » à ${horloge(Math.max(0, s))} : 10 s au moins après le précédent (${horloge(Math.floor(precedent))})`);
    precedent = t!;
    return { s, titre: c.titre.trim() };
  });
  const dernier = places.at(-1)!;
  if (duree > 0 && duree - dernier.s < 10) throw new ErreurRude(`Le dernier chapitre « ${dernier.titre} » (${horloge(dernier.s)}) dure moins de 10 s : la vidéo en fait ${duree.toFixed(1)}`);
  return places.map((p) => `${horloge(p.s)} ${p.titre}`).join('\n') + '\n';
}

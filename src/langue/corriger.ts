// Corriger des mots mal transcrits sans perdre leur calage ni la ponctuation, ou tout décaler.
import { ErreurRude } from '../noyau/erreurs.ts';
import type { Mot, Segment } from '../noyau/types.ts';
import { repartir } from './segments.ts';

export interface Regle { ecrit: string; voulu: string[]; cible: string[] }

const comparable = (t: string) => t.toLowerCase().replaceAll('’', "'");

export function lireRegle(ecrit: string): Regle {
  const i = ecrit.indexOf('=');
  const voulu = ecrit.slice(0, i).trim().split(/\s+/).filter(Boolean).map(comparable);
  if (i < 0 || !voulu.length) throw new ErreurRude(`Remplacement illisible : « ${ecrit} »`, 'Forme attendue : --remplacer "clode=Claude" (rien après « = » pour supprimer)');
  return { ecrit, voulu, cible: ecrit.slice(i + 1).trim().split(/\s+/).filter(Boolean) };
}

/** Ponctuation avant, mot, ponctuation après. L'article élidé (« d' ») passe devant s'il n'est pas cherché. */
function pieces(mot: string, cherche: string) {
  let [, avant = '', noyau = '', apres = ''] = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su.exec(mot)!;
  const elision = /^((?:qu|[cdjlmnst])['’])(.+)$/i.exec(noyau);
  if (elision && comparable(noyau) !== cherche) { avant += elision[1]; noyau = elision[2]!; }
  return { avant, noyau, apres };
}

function appliquer(mots: Mot[], { voulu, cible }: Regle): number {
  let faits = 0;
  const n = voulu.length;
  for (let i = 0; i + n <= mots.length; i++) {
    const trouves = voulu.map((v, j) => pieces(mots[i + j]!.texte, v));
    // Une ponctuation au milieu de l'expression la coupe en deux.
    if (!trouves.every((p, j) => comparable(p.noyau) === voulu[j] && (j === 0 || !p.avant) && (j === n - 1 || !p.apres.trim()))) continue;
    const { avant, noyau } = trouves[0]!, apres = trouves[n - 1]!.apres;
    const neufs = [...cible];
    if (neufs[0] && /^\p{Lu}/u.test(noyau) && neufs[0] === neufs[0].toLowerCase()) neufs[0] = neufs[0][0]!.toUpperCase() + neufs[0].slice(1);
    if (neufs.length) { neufs[0] = avant + neufs[0]; neufs[neufs.length - 1] += apres; }
    const debut = mots[i]!.debut, fin = mots[i + n - 1]!.fin;
    let remplacants: Mot[];
    if (neufs.length === n) remplacants = neufs.map((texte, j) => ({ ...mots[i + j]!, texte }));
    else {
      const total = neufs.reduce((s, m) => s + m.length + 1, 0);
      let fait = 0;
      const instant = () => Math.round((debut + ((fin - debut) * fait) / total) * 1000) / 1000;
      remplacants = neufs.map((texte) => { const d = instant(); fait += texte.length + 1; return { texte, debut: d, fin: instant() }; });
    }
    // Mot supprimé : la fin de phrase qu'il portait revient au précédent.
    const precedent = mots[i - 1];
    if (!neufs.length && precedent && /[.!?…]/.test(apres) && !/[.,;:!?…]$/.test(precedent.texte)) mots[i - 1] = { ...precedent, texte: precedent.texte.replace(/$/, apres) };
    mots.splice(i, n, ...remplacants);
    i += remplacants.length - 1;
    faits++;
  }
  return faits;
}

export function corrigerSegments(segments: Segment[], regles: Regle[], decaler = 0): { segments: Segment[]; comptes: number[] } {
  const comptes = regles.map(() => 0);
  const temps = (t: number) => Math.round(Math.max(0, t + decaler) * 1000) / 1000;
  const corriges = segments.flatMap((s) => {
    const mots = [...(s.mots?.length ? s.mots : repartir(s.texte, s.debut, s.fin).mots)];
    let touche = 0;
    regles.forEach((r, i) => { const n = appliquer(mots, r); comptes[i]! += n; touche += n; });
    // Décalé avant le début : la réplique n'a plus de place.
    if (!mots.length || s.fin + decaler <= 0) return [];
    return [{
      texte: touche ? mots.map((m) => m.texte).join(' ') : s.texte,
      debut: temps(s.debut), fin: temps(s.fin),
      mots: mots.map((m) => ({ texte: m.texte, debut: temps(m.debut), fin: temps(m.fin) })),
    }];
  });
  return { segments: corriges, comptes };
}

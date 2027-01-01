// Montage complet d'images sans paroles sur une musique : les coupes tombent sur les temps, les plans
// raccourcissent quand l'énergie monte, les meilleurs moments du repérage ouvrent et marquent le temps fort.
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, sonder } from '../noyau/processus.ts';
import { cheminMedia, ecrireProjet, lireProjet } from '../noyau/projet.ts';
import type { CalqueVideo, Rythme } from '../noyau/types.ts';
import { ms, ouvrirMedia } from './commun.ts';
import { moments as reperes, ressemblance, type Moment } from './reperer.ts';
import { analyserRythme, lireRythme } from './rythme.ts';

/** Longueur visée d'un plan, en secondes, à énergie moyenne. */
const ALLURES = { calme: 4, normal: 2, nerveux: 1 };
export type Allure = keyof typeof ALLURES;
/** Au-delà, deux plans voisins montrent la même chose. */
const SEMBLABLES = 0.6;
const micro = (t: number) => Math.round(t * 1e6) / 1e6;
const moyenne = (v: number[]) => v.reduce((s, x) => s + x, 0) / (v.length || 1);

/** Grille des temps de la musique à partir de `depart` ; vide si aucun rythme n'est trouvé. */
export function grille(r: Pick<Rythme, 'tempo' | 'temps'>, depart: number, fin: number): number[] {
  if (!r.tempo || r.temps.length < 4) return [];
  const ecarts = r.temps.slice(1).map((t, i) => t - r.temps[i]!).sort((a, b) => a - b);
  const periode = ecarts[ecarts.length >> 1]!;
  const temps = [...r.temps];
  // Une intro ou une fin calme n'a pas de temps détectés : on prolonge la pulsation.
  while (temps[0]! - periode > depart) temps.unshift(temps[0]! - periode);
  while (temps.at(-1)! < fin) temps.push(temps.at(-1)! + periode);
  for (let i = temps.length - 1; i > 0; i--) {
    const trou = temps[i]! - temps[i - 1]!;
    for (let k = Math.round(trou / periode) - 1; k > 0; k--) temps.splice(i, 0, temps[i - 1]! + (k * trou) / Math.round(trou / periode));
  }
  return [0, ...temps.map((t) => t - depart).filter((t) => t > 0.25 && t <= fin - depart + periode / 2)];
}

/** Instants des coupes (0 et la fin comprises), et instant du temps fort. */
export function decouper(r: Rythme, depart: number, duree: number, allure: Allure, allonge = 1): { coupes: number[]; fort: number } {
  const volume = (de: number, a: number) => moyenne(r.enveloppes.volume.slice(Math.max(0, Math.round((depart + de) * r.cadence)), Math.round((depart + a) * r.cadence)));
  const base = ALLURES[allure] * allonge;
  const niveaux = Array.from({ length: Math.ceil(duree / base) }, (_, i) => volume(i * base, (i + 1) * base)).sort((a, b) => a - b);
  const bas = niveaux[Math.floor(niveaux.length / 3)]!, haut = niveaux[Math.floor((2 * niveaux.length) / 3)]!;
  const facteur = (t: number) => {
    const v = volume(t, t + base);
    return haut - bas < 0.04 ? 1 : v >= haut ? 0.6 : v <= bas ? 1.7 : 1;
  };
  const temps = grille(r, depart, depart + duree);
  const coupes = [0];
  if (temps.length < 2) {
    // Sans rythme : des durées régulières.
    const n = Math.max(1, Math.round(duree / base));
    for (let i = 1; i <= n; i++) coupes.push((duree * i) / n);
  } else {
    const fin = temps.reduce((meilleur, t, i) => (Math.abs(t - duree) < Math.abs(temps[meilleur]! - duree) && t <= r.duree - depart ? i : meilleur), 1);
    for (let i = 0; i < fin;) {
      const voulu = base * facteur(temps[i]!);
      let j = i + 1;
      // Le temps le plus proche de la longueur voulue.
      while (j < fin && Math.abs(temps[j + 1]! - temps[i]! - voulu) < Math.abs(temps[j]! - temps[i]! - voulu)) j++;
      // Pas de moignon à la fin : il rejoint le plan précédent.
      if (temps[fin]! - temps[j]! < 0.6 * voulu) j = fin;
      coupes.push(temps[j]!);
      i = j;
    }
  }
  // Le temps fort : la coupe où la musique monte le plus, ou à défaut le passage le plus intense.
  const interieures = coupes.slice(1, -1);
  const montee = (t: number) => volume(t, t + 3) - volume(t - 3, t);
  let fort = interieures.reduce((m, t) => (montee(t) > montee(m) ? t : m), interieures[0] ?? 0);
  if (montee(fort) < 0.08) fort = interieures.reduce((m, t) => (volume(t, t + 3) > volume(m, m + 3) ? t : m), fort);
  return { coupes, fort };
}

export type Choix = Moment & { source: string; rang: number; dureeSource: number };

const tient = (m: Choix, longueur: number) => m.plan[1] - m.plan[0] >= longueur - 1e-3;
/** La source entière est assez longue : sinon le plan finirait sur une image figée. */
const loge = (m: Choix, longueur: number) => m.dureeSource >= longueur - 0.05;

/**
 * Recoupe, sur un temps quand il y en a un, les plans qu'aucune source ne remplit. `dispo` : durée de la source
 * de chaque moment ; le k-ième plan le plus long doit tenir dans la k-ième, pour ne pas répéter sans cesse la plus longue.
 */
export function recouper(coupes: number[], dispo: number[], temps: number[], ips: number): number[] {
  const c = [...coupes];
  const triees = [...dispo].sort((a, b) => b - a);
  for (;;) {
    const trop = c.slice(1).map((b, i) => ({ i, a: c[i]!, b, images: Math.round(b * ips) - Math.round(c[i]! * ips) }))
      .sort((x, y) => y.images - x.images)
      .find((x, k) => x.images > (triees[k] ?? triees[0]!) * ips + 1 && x.b - x.a >= 0.5);
    if (!trop) return c;
    // Des parts égales : quatre secondes en plans de 1,5 s au plus font trois plans, pas quatre.
    const parts = Math.max(2, Math.ceil(trop.images / (triees[0]! * ips + 1)));
    const milieu = trop.a + (trop.b - trop.a) / parts;
    const proches = temps.filter((t) => t - trop.a >= 0.25 && trop.b - t >= 0.25);
    c.splice(trop.i + 1, 0, proches.length ? proches.reduce((m, t) => (Math.abs(t - milieu) < Math.abs(m - milieu) ? t : m)) : milieu);
  }
}

/**
 * Un moment par case. Des gens sur le temps fort (ou en ouverture) et au dernier plan ; sinon les deux
 * meilleurs. Le reste dans l'ordre du tournage, en alternant les sources et sans deux voisins semblables.
 */
export function distribuer(reserve: Choix[], longueurs: number[], fort: number): Choix[] {
  const sources = [...new Set(reserve.map((m) => m.source))];
  const files = sources.map((s) => reserve.filter((m) => m.source === s).sort((a, b) => a.rang - b.rang));
  const gens = reserve.filter((m) => m.visages).sort((a, b) => b.note - a.note);
  const fin = longueurs.length - 1;
  const phare = fort > 0 && fort < fin ? fort : 0;
  const cases: (Choix | undefined)[] = longueurs.map(() => undefined);
  if (gens[0]) cases[gens[1] || !fin ? phare : fin] = gens[0];
  if (gens[1] && fin) cases[fin] = gens[1];
  // Les meilleurs de chaque source, à tour de rôle.
  const pris = cases.filter((m): m is Choix => !!m);
  for (let i = 0; pris.length < longueurs.length && i < reserve.length; i++) {
    for (const f of files) if (f[i] && !pris.includes(f[i]!) && pris.length < longueurs.length) pris.push(f[i]!);
  }
  const restants = pris.filter((m) => !cases.includes(m)).sort((a, b) => b.note - a.note);
  for (const i of [0, fort]) cases[i] ??= restants.splice(Math.max(0, restants.findIndex((m) => tient(m, longueurs[i]!))), 1)[0];
  restants.sort((a, b) => sources.indexOf(a.source) - sources.indexOf(b.source) || a.debut - b.debut);
  for (let i = 0; i < cases.length; i++) {
    if (cases[i] || !restants.length) continue;
    const avant = cases[i - 1], apres = cases[i + 1];
    const gene = (m: Choix) =>
      (tient(m, longueurs[i]!) ? 0 : 4)
      + [avant, apres].filter((v) => v && ressemblance(v, m) > SEMBLABLES).length
      + (avant && sources.length > 1 && avant.source === m.source ? 1 : 0)
      // La source la plus fournie passe d'abord : les autres restent disponibles pour l'alternance.
      + (restants.filter((x) => x.source === m.source).length < Math.max(...sources.map((s) => restants.filter((x) => x.source === s).length)) ? 0.5 : 0);
    let k = 0;
    for (let j = 1; j < restants.length && gene(restants[k]!) > 0; j++) if (gene(restants[j]!) < gene(restants[k]!)) k = j;
    cases[i] = restants.splice(k, 1)[0];
  }
  // Moins de moments que de cases : on reprend, sans répéter le voisin.
  const vus = (x: Choix) => cases.filter((c) => c === x).length;
  for (let i = 0; i < cases.length; i++) cases[i] ??= pris.filter((m) => m !== cases[i - 1] && m !== cases[i + 1] && tient(m, longueurs[i]!)).sort((a, b) => vus(a) - vus(b))[0] ?? pris[i % pris.length]!;
  // Une source plus courte que sa case : un moment libre, sinon un échange, sinon la reprise la moins vue.
  for (let i = 0; i < cases.length; i++) {
    const m = cases[i]!, l = longueurs[i]!;
    if (loge(m, l)) continue;
    const possibles = reserve.filter((x) => loge(x, l))
      .sort((a, b) => vus(a) - vus(b) || Number(tient(b, l)) - Number(tient(a, l)) || b.note - a.note);
    const j = cases.findIndex((x, k) => loge(x!, l) && loge(m, longueurs[k]!));
    if (possibles[0] && !vus(possibles[0])) cases[i] = possibles[0];
    else if (j >= 0) [cases[i], cases[j]] = [cases[j], m];
    else cases[i] = possibles.find((x) => x !== cases[i - 1] && x !== cases[i + 1]) ?? possibles[0] ?? m;
  }
  return cases as Choix[];
}

export interface OptionsMontageMusique { musique: string; sources: string[]; duree?: number; rythme?: Allure; depart?: number; remplacer?: boolean }

export async function monterMusique(nom: string, { musique, sources, duree = 30, rythme: allure = 'normal', depart, remplacer }: OptionsMontageMusique) {
  if (!Object.hasOwn(ALLURES, allure)) throw new ErreurRude('--rythme : calme, normal ou nerveux');
  if (!(duree >= 3 && duree <= 600)) throw new ErreurRude('--duree : de 3 à 600 secondes');
  if (!sources.length) throw new ErreurRude('Option --source obligatoire');
  const avant = lireProjet(nom);
  if (!remplacer && [...avant.calques, ...avant.sons].some((x) => x.id.startsWith('mm_'))) throw new ErreurRude('Un montage sur musique existe déjà dans ce projet', 'Ajoutez --remplacer pour le refaire.');
  const morceau = ouvrirMedia(nom, musique);
  const rushes = await Promise.all(sources.map(async (s) => {
    const m = ouvrirMedia(nom, s);
    const infos = await sonder(m.chemin);
    if (!infos.video) throw new ErreurRude(`Aucune image dans « ${s} »`);
    return { source: s, relatif: m.relatif, duree: infos.duree, son: !!infos.audio };
  }));

  await analyserRythme(nom, morceau.relatif);
  const r = lireRythme(nom, morceau.relatif);
  const trouve = !!r.tempo && r.temps.length >= 4;
  const de = depart ?? (trouve && r.temps[0]! < r.duree - duree ? r.temps[0]! : 0);
  if (r.duree < 3) throw new ErreurRude(`Musique trop courte : ${r.duree.toFixed(1)} s, il en faut au moins 3`, 'Donnez un morceau plus long à --musique');
  if (!(de >= 0 && de <= r.duree - 3)) throw new ErreurRude(`--depart ${de} : il doit rester au moins 3 s de musique (elle dure ${r.duree.toFixed(1)} s)`);
  const voulue = Math.min(duree, r.duree - de);
  const avertissements: string[] = [];
  if (voulue < duree) avertissements.push(`la musique ne dure que ${voulue.toFixed(1)} s à partir de ${de} s`);
  if (!trouve) avertissements.push('aucun rythme trouvé dans la musique : plans de durées régulières');

  // Assez de moments pour chaque case ; sinon des plans plus longs plutôt que des répétitions.
  let { coupes, fort } = decouper(r, de, voulue, allure);
  const demandes = Math.ceil((1.5 * (coupes.length - 1)) / rushes.length) + 2;
  const reserve: Choix[] = [];
  for (const rush of rushes) {
    const lu = await reperes(nom, rush.source, demandes);
    const retenus = lu.moments.filter((m, i) => i < Math.max(20, demandes) || m.visages);
    reserve.push(...retenus.map((m) => ({ ...m, source: rush.relatif, rang: m.n, dureeSource: rush.duree })));
  }
  if (!reserve.length) throw new ErreurRude('Aucun moment utilisable dans les sources');
  for (let allonge = 1.3; coupes.length - 1 > reserve.length && allonge < 4; allonge *= 1.3) ({ coupes, fort } = decouper(r, de, voulue, allure, allonge));

  const { ips } = lireProjet(nom).format;
  const recoupees = recouper(coupes, reserve.map((m) => m.dureeSource), grille(r, de, de + voulue), ips);
  if (recoupees.length > coupes.length) avertissements.push('des sources sont plus courtes que les plans voulus : plans recoupés (des rushes plus longs donneraient un montage plus posé)');
  coupes = recoupees;
  const images = coupes.map((t) => Math.round(t * ips));
  const longueurs = images.slice(1).map((f, i) => (f - images[i]!) / ips);
  const caseForte = Math.max(0, coupes.indexOf(fort));
  const choisis = distribuer(reserve, longueurs, caseForte);
  if (new Set(choisis).size < choisis.length) avertissements.push('pas assez de moments différents : certains reviennent');

  const projet = lireProjet(nom);
  if (remplacer) {
    projet.calques = projet.calques.filter((c) => !c.id.startsWith('mm_'));
    projet.sons = projet.sons.filter((s) => !s.id.startsWith('mm_'));
  }
  if (projet.sons.some((s) => s.role === 'musique')) avertissements.push('le projet a déjà une autre musique');
  const plans: { id: string; debut: number; duree: number; source: string; depart: number; moment: number }[] = [];
  const calques: CalqueVideo[] = choisis.map((m, i) => {
    const longueur = longueurs[i]!;
    // Centré sur le moment (sur les visages s'il y en a), sans franchir la coupe du plan d'origine tant qu'il est
    // assez long. Le dernier plan s'allonge vers l'arrière : la vidéo finit sur une image jugée bonne.
    const [a, b] = tient(m, longueur) ? m.plan : [0, m.dureeSource];
    const centre = Math.max(0, Math.min(m.dureeSource - longueur, Math.max(a, Math.min(b - longueur, (m.regard ?? (m.debut + m.fin) / 2) - longueur / 2, i === choisis.length - 1 ? m.fin - longueur : Infinity))));
    if (centre + longueur > m.dureeSource + 1.5 / ips) avertissements.push(`plan ${i + 1} figé à la fin : « ${m.source} » ne dure que ${m.dureeSource.toFixed(2)} s pour ${longueur.toFixed(2)} s`);
    // Sur une image, arrondi vers le bas comme dans `assembler`.
    const depuis = Math.floor((Math.round(centre * ips) / ips) * 1e4) / 1e4;
    const calque: CalqueVideo = {
      id: `mm_${String(i + 1).padStart(3, '0')}`, type: 'video', source: m.source, debut: micro(images[i]! / ips), duree: micro(longueur), depart: depuis,
      // Le son du rush reste en fond, sous la musique.
      ...(rushes.find((x) => x.relatif === m.source)!.son ? { gain: -12 } : {}),
    };
    plans.push({ id: calque.id, debut: ms(calque.debut), duree: ms(calque.duree), source: m.source, depart: depuis, moment: m.rang });
    return calque;
  });
  const total = images.at(-1)! / ips;
  // Au fond : titres et habillages déjà posés restent devant.
  projet.calques.unshift(...calques);
  projet.sons.push({
    id: 'mm_musique', role: 'musique', source: morceau.relatif, debut: 0, duree: micro(total), depart: ms(de), gain: -3,
    fonduEntree: 0.3, fonduSortie: Math.min(1.5, total / 4),
  });
  if (projet.duree !== undefined && total > projet.duree) avertissements.push(`projet.duree (${projet.duree} s) tronque le montage`);
  ecrireProjet(projet);
  for (const a of avertissements) dire(a);
  return {
    projet: cheminMedia(nom, 'projet.json'), duree: micro(total), tempo: trouve ? r.tempo : 0, departMusique: ms(de), tempsFort: ms(fort),
    plans, ...(avertissements.length ? { avertissements } : {}),
  };
}

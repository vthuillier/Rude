// Pose un plan de coupe dans projet.json : bout à bout, à l'image près, sans trou ni dérive.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire } from '../noyau/processus.ts';
import { cheminMedia, dossierDe, ecrireProjet, lireProjet } from '../noyau/projet.ts';
import type { Analyse, CalqueVideo, CleCadre, PisteSon, PlanDeCoupe } from '../noyau/types.ts';
import { nomSimple, ouvrirMedia } from './commun.ts';
import { ausculter } from './importer.ts';

const ZOOM = 1.12;
const micro = (t: number) => Math.round(t * 1e6) / 1e6;

export interface OptionsAssemblage { plan: string; debut?: number; zooms?: boolean; suivreVisage?: boolean; /** « fondu:0.2 » : fondu enchaîné entre les plans. */ transitions?: string; remplacer?: boolean; /** Autre version du rush du plan (nettoyé…) : même fiche d’origine, même durée. */ source?: string }

type CadreVisage = (v: Analyse['visages'], o: { depart: number; duree: number; source: { largeur: number; hauteur: number }; cadre: { largeur: number; hauteur: number }; zoom?: number }) => CleCadre[];

function lirePlan(nom: string, plan: string): PlanDeCoupe {
  let chemin = cheminMedia(nom, plan);
  if (!existsSync(chemin)) chemin = join(dossierDe(nom), 'montages', `${plan.replace(/\.json$/, '')}.json`);
  if (!existsSync(chemin)) throw new ErreurRude(`Plan de coupe introuvable : ${plan}`, 'rude derusher <projet> --source medias/…');
  let p: PlanDeCoupe;
  try { p = JSON.parse(readFileSync(chemin, 'utf8')) as PlanDeCoupe; } catch (e) { throw new ErreurRude(`Plan de coupe illisible : ${messageDe(e)}`); }
  if (typeof p.source !== 'string' || !Array.isArray(p.passages)) throw new ErreurRude('Plan de coupe invalide : il faut « source » et « passages »');
  return p;
}

function dureeFondu(transitions: string | undefined): number {
  if (transitions === undefined) return 0;
  const d = Number(/^fondu:([\d.]+)$/.exec(transitions)?.[1]);
  if (!(d > 0 && d <= 2)) throw new ErreurRude(`--transitions illisible : ${transitions}`, 'fondu:0.2 (secondes, 2 au plus)');
  return d;
}

export async function assembler(nom: string, { plan, debut, zooms, suivreVisage, transitions, remplacer, source }: OptionsAssemblage) {
  const fondu = dureeFondu(transitions);
  const lu = lirePlan(nom, plan);
  const prevu = ouvrirMedia(nom, lu.source);
  const media = source === undefined ? prevu : ouvrirMedia(nom, source);
  const sonde = await ausculter(media.chemin);
  if (media.chemin !== prevu.chemin) {
    if (media.racine !== prevu.racine) throw new ErreurRude(`${source} ne vient pas du même rush que ${lu.source} : les temps du plan n’y voudraient rien dire`, `rude analyser puis derusher sur ${source}`);
    const duree = (await ausculter(prevu.chemin)).duree;
    if (Math.abs(duree - sonde.duree) > 0.1) throw new ErreurRude(`${source} dure ${sonde.duree.toFixed(2)} s, ${lu.source} ${duree.toFixed(2)} s : les temps du plan ne tombent plus juste`, `rude analyser puis derusher sur ${source}`);
  }
  const gardes = lu.passages.filter((p) => p.garder);
  if (!gardes.length) throw new ErreurRude('Aucun passage à garder dans ce plan');
  const faux = gardes.find((p) => !(p.debut >= 0 && p.fin > p.debut && p.debut < sonde.duree));
  if (faux) throw new ErreurRude(`Passage hors de la source (${sonde.duree.toFixed(2)} s) : ${faux.debut} → ${faux.fin}`);

  // Des passages qui se suivent dans la source sans rien entre eux ne font qu'un plan.
  const { ips } = lireProjet(nom).format;
  const plans: { a: number; b: number }[] = [];
  for (const p of gardes) {
    const a = Math.round(p.debut * ips), b = Math.min(Math.round(p.fin * ips), Math.round(sonde.duree * ips));
    if (b <= a) continue;
    const u = plans.at(-1);
    if (u && a >= u.a && a <= u.b + 1) u.b = Math.max(u.b, b);
    else plans.push({ a, b });
  }
  if (!plans.length) throw new ErreurRude('Tout ce que garde ce plan est plus court qu’une image : rien à poser', 'Élargissez les passages (debut, fin) dans montages/…');

  const avertissements = gardes.flatMap((p) => (media.fiche?.mots ?? []).flatMap((m) =>
    [p.debut, p.fin].some((t) => t > m.debut + 0.04 && t < m.fin - 0.04) ? [`la borne du passage ${p.debut} → ${p.fin} tombe dans le mot « ${m.texte} » (${m.debut} → ${m.fin})`] : []));

  const video = !!sonde.video;
  const fichierAnalyse = join(dossierDe(nom), 'analyses', `${media.racine}.json`);
  const visages = video && suivreVisage && existsSync(fichierAnalyse) ? (JSON.parse(readFileSync(fichierAnalyse, 'utf8')) as Analyse).visages : [];
  let cadreVisage: CadreVisage | null = null;
  if (suivreVisage && video) {
    const module = './visages.ts';
    try { cadreVisage = ((await import(module)) as { cadreVisage: CadreVisage }).cadreVisage; } catch (e) { avertissements.push(`suivi du visage indisponible : ${messageDe(e).slice(0, 150)}`); }
    if (!visages.length) avertissements.push('suivi du visage : aucun visage dans l’analyse (lancez rude analyser)');
  }

  // Relu après les attentes : le montage a pu changer entre-temps.
  const projet = lireProjet(nom);
  const prefixe = `mt_${media.racine}_`;
  const duMedia = (x: { id: string }) => x.id.startsWith(prefixe);
  const anciens = [...projet.calques, ...projet.sons].filter(duMedia);
  let position = projet.calques.findIndex(duMedia);
  const depuis = debut
    ?? (remplacer && anciens.length ? Math.min(...anciens.map((x) => x.debut))
      : Math.max(0, ...[...projet.calques, ...projet.sons].filter((x) => x.id.startsWith('mt_')).map((x) => x.debut + (x.duree ?? 0))));
  // Ancienne fin du montage remplacé : ce qui commençait après se décale d'autant.
  const suivants = remplacer && debut === undefined && anciens.length ? [...projet.calques, ...projet.sons].filter((x) => !duMedia(x)) : [];
  const ancienneFin = Math.max(...anciens.map((x) => x.debut + (x.duree ?? 0)));
  if (remplacer) {
    projet.calques = projet.calques.filter((c) => !duMedia(c));
    projet.sons = projet.sons.filter((s) => !duMedia(s));
  }
  const pris = new Set([...projet.calques, ...projet.sons].map((x) => x.id));
  let numero = 0;
  const id = () => { let v: string; do v = `${prefixe}${String(++numero).padStart(3, '0')}`; while (pris.has(v)); return v; };

  const cadre = { largeur: projet.format.largeur, hauteur: projet.format.hauteur };
  let image = Math.round(depuis * ips);
  const calques: CalqueVideo[] = [], sons: PisteSon[] = [];
  // Le fondu fait se chevaucher deux plans voisins, jamais de plus de la moitié du plus court.
  const recouvre = plans.map((p, i) => (i ? Math.min(Math.round(fondu * ips), Math.floor(Math.min(p.b - p.a, plans[i - 1]!.b - plans[i - 1]!.a) / 2)) : 0));
  plans.forEach((p, i) => {
    const n = p.b - p.a;
    image -= recouvre[i]!;
    const entree = recouvre[i]! / ips, sortie = (recouvre[i + 1] ?? 0) / ips;
    const commun = {
      source: media.relatif,
      // Arrondi vers le bas : la recherche de ffmpeg ne doit pas sauter l'image voulue.
      depart: Math.floor((p.a / ips) * 1e4) / 1e4,
      debut: micro(image / ips), duree: micro(n / ips),
    };
    image += n;
    const fondus = { fonduEntree: micro(entree || 0.01), fonduSortie: micro(sortie || 0.01) };
    if (!video) return void sons.push({ id: id(), role: 'voix', ...commun, ...fondus });
    const calque: CalqueVideo = { id: id(), type: 'video', ...commun, ...(fondu ? {} : { gain: 0, parle: true }) };
    if (entree) calque.entree = { effet: 'fondu', duree: micro(entree), courbe: 'lineaire' };
    // Le son d'un calque ne sait pas se fondre : avec des transitions, il passe par une piste « voix ».
    if (fondu && sonde.audio) sons.push({ id: id(), role: 'voix', ...commun, ...fondus });
    // Un plan sur deux est resserré : le saut entre deux coupes se voit moins.
    const zoom = zooms && i % 2 === 1 ? ZOOM : 1;
    const suivi = cadreVisage && visages.length
      // Sans alternance demandée, le suivi choisit lui-même son grossissement.
      ? cadreVisage(visages, { depart: commun.depart, duree: commun.duree, source: { largeur: sonde.video!.width!, hauteur: sonde.video!.height! }, cadre, ...(zooms ? { zoom } : {}) })
      : [];
    if (suivi.length) calque.cadre = suivi;
    else if (zooms && zoom > 1) calque.cadre = [{ t: 0, zoom, x: 0.5, y: 0.45 }];
    calques.push(calque);
  });
  const ecart = image / ips - ancienneFin;
  const decales = Math.abs(ecart) > 0.5 / ips ? suivants.filter((x) => x.debut >= ancienneFin - 0.5 / ips) : [];
  for (const x of decales) x.debut = micro(x.debut + ecart);
  if (decales.length && projet.sousTitres) avertissements.push('la suite a été décalée : refaites rude soustitrer');
  // Les rushes passent au fond : titres et habillages déjà posés restent devant.
  if (position < 0) {
    const dernier = projet.calques.findLastIndex((c) => c.id.startsWith('mt_'));
    position = dernier + 1;
  }
  projet.calques.splice(Math.min(position, projet.calques.length), 0, ...calques);
  projet.sons.push(...sons);
  ecrireProjet(projet);
  for (const a of avertissements) dire(a);
  return {
    calques: calques.map((c) => c.id), sons: sons.map((s) => s.id),
    duree: micro(plans.reduce((s, p, i) => s + p.b - p.a - recouvre[i]!, 0) / ips),
    debut: micro(Math.round(depuis * ips) / ips),
    ...(projet.duree !== undefined && image / ips > projet.duree ? { alerte: `projet.duree (${projet.duree} s) tronque le montage` } : {}),
    ...(avertissements.length ? { avertissements } : {}),
    plan: nomSimple(plan),
  };
}

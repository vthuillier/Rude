// Proposition de coupe : montages/<média>.json. Claude relit et corrige ; rien n'est coupé dans un mot.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dossierDe, ecrireJson } from '../noyau/projet.ts';
import type { Analyse, Mot, PlanDeCoupe } from '../noyau/types.ts';
import { avecDossier, enveloppe, extraireWav, ms, nomSimple, ouvrirMedia, PAS, sousDossier } from './commun.ts';
import { niveaux } from './signal.ts';
import { phrases } from './texte.ts';

export type Rythme = 'naturel' | 'serre';
/** pause : au-delà, le silence est retiré ; avant et après : air gardé autour de la parole. */
export const RYTHMES: Record<Rythme, { pause: number; avant: number; apres: number }> = {
  naturel: { pause: 0.6, avant: 0.12, apres: 0.15 },
  serre: { pause: 0.35, avant: 0.08, apres: 0.1 },
};

/**
 * Point de coupe au plus bas niveau sonore près d'un bord de parole.
 * `bord` : début (sens -1) ou fin (sens +1) du son à garder ; `barriere` : le son voisin, à ne pas toucher.
 */
export function pointDeCoupe(env: Float32Array, seuil: Float32Array, bord: number, barriere: number, marge: number, sens: -1 | 1): number {
  const place = Math.max(0, (barriere - bord) * sens);
  // Le calage coupe souvent l'attaque ou la queue d'un mot : on suit le son tant qu'il reste audible.
  let reel = bord;
  for (let d = PAS; d <= Math.min(0.2, place - 0.03); d += PAS) {
    const i = Math.round((bord + sens * d) / PAS - (sens < 0 ? 0 : 1));
    if ((env[i] ?? -100) <= (seuil[i] ?? -100)) break;
    reel = bord + sens * d;
  }
  const libre = Math.max(0, (barriere - reel) * sens);
  const [pres, loin] = libre < 0.04 ? [0, libre] : [Math.min(marge * 0.6, libre - 0.02), Math.min(marge + 0.03, libre)];
  let meilleur = reel + sens * loin, niveau = Infinity;
  for (let d = pres; d <= loin + 1e-9; d += PAS) {
    const t = reel + sens * d;
    const v = Math.max(env[Math.round(t / PAS)] ?? -100, env[Math.round(t / PAS) - 1] ?? -100);
    // À niveau égal, on préfère la marge demandée.
    const note = v + Math.abs(d - marge) * 10;
    if (note < niveau) { niveau = note; meilleur = t; }
  }
  return ms(Math.max(0, meilleur));
}

interface Unite { mots: Mot[]; debut: number; fin: number; raison: string | undefined }

export async function derusher(nom: string, { source, rythme = 'naturel' }: { source: string; rythme?: Rythme }): Promise<{ plan: string; garde: number; retire: number; passages: PlanDeCoupe['passages'] }> {
  const reglage = RYTHMES[rythme];
  if (!reglage) throw new ErreurRude(`Rythme inconnu : ${rythme}`, 'naturel ou serre');
  const media = ouvrirMedia(nom, source);
  const fichier = join(dossierDe(nom), 'analyses', `${nomSimple(media.chemin)}.json`);
  if (!existsSync(fichier)) throw new ErreurRude(`Pas d’analyse pour ${source}`, `rude analyser ${nom} --source ${media.relatif}`);
  const analyse = JSON.parse(readFileSync(fichier, 'utf8')) as Analyse;
  const mots = media.fiche?.mots ?? analyse.segments.flatMap((s) => s.mots);

  let passages: PlanDeCoupe['passages'];
  if (!mots.length) {
    passages = [{ debut: 0, fin: analyse.duree, texte: '', garder: true, raison: 'aucune parole détectée : à découper à la main' }];
  } else {
    const { env, seuil } = await avecDossier(async (d) => {
      const env = enveloppe(await extraireWav(media.chemin, join(d, 'son.wav'), 16000, ['highpass=f=60']));
      return { env, seuil: niveaux(env).seuil };
    });
    const raisonDe = (m: Mot) => {
      const h = analyse.hesitations.find((h) => h.genre !== 'a-verifier' && (m.debut + m.fin) / 2 >= h.debut && (m.debut + m.fin) / 2 <= h.fin);
      return h ? { tic: 'hésitation', 'faux-depart': 'faux départ', reprise: 'redite : la dernière prise est gardée', 'a-verifier': '' }[h.genre] : undefined;
    };
    // Les « euh » devinés au son ne sont dans aucun mot : ils comptent comme des sons à laisser dehors.
    const caches = analyse.hesitations
      .filter((h) => h.genre === 'tic' && !h.texte.includes('collé') && !mots.some((m) => m.debut < h.fin - 0.02 && m.fin > h.debut + 0.02))
      .map((h) => ({ mots: [] as Mot[], debut: h.debut, fin: h.fin, raison: 'hésitation devinée au son', texte: h.texte }));

    const unites: Unite[] = [];
    for (const phrase of phrases(mots, reglage.pause)) {
      for (const m of phrase) {
        const raison = raisonDe(m);
        const u = unites.at(-1);
        const coupe = caches.some((c) => u && c.debut >= u.fin - 0.02 && c.fin <= m.debut + 0.02);
        if (u && m !== phrase[0] && u.raison === raison && !coupe) { u.mots.push(m); u.fin = m.fin; }
        else unites.push({ mots: [m], debut: m.debut, fin: m.fin, raison });
      }
    }
    const tout = [...unites, ...caches].sort((a, b) => a.debut - b.debut);
    passages = tout.map((u, i) => {
      const garder = !u.raison;
      const barriereAvant = tout[i - 1]?.fin ?? 0, barriereApres = tout[i + 1]?.debut ?? analyse.duree;
      return {
        debut: garder ? pointDeCoupe(env, seuil, u.debut, barriereAvant, reglage.avant, -1) : ms(u.debut),
        fin: garder ? Math.min(analyse.duree, pointDeCoupe(env, seuil, u.fin, barriereApres, reglage.apres, 1)) : ms(u.fin),
        texte: u.mots.length ? u.mots.map((m) => m.texte).join(' ') : 'euh ?',
        garder,
        ...(u.raison ? { raison: u.raison }
          // Gardé, mais signalé : c'est au monteur de trancher.
          : analyse.hesitations.some((h) => h.genre === 'a-verifier' && h.debut < u.fin && h.fin > u.debut) ? { raison: 'répétition à vérifier (peut-être voulue)' } : {}),
      };
    });
  }

  const dossier = sousDossier(nom, 'montages');
  let cible = join(dossier, `${nomSimple(media.chemin)}.json`);
  // Un plan retouché à la main n'est jamais écrasé.
  for (let i = 2; existsSync(cible); i++) cible = join(dossier, `${nomSimple(media.chemin)}-${i}.json`);
  ecrireJson(cible, { source: media.relatif, passages } satisfies PlanDeCoupe);
  const garde = ms(passages.filter((p) => p.garder).reduce((s, p) => s + p.fin - p.debut, 0));
  return { plan: relative(dossierDe(nom), cible), garde, retire: ms(Math.max(0, analyse.duree - garde)), passages };
}

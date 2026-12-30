// Gestes d'un modèle articulé : un module du projet donne la pose à chaque instant, Blender l'applique.
import { existsSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { cheminMedia } from '../noyau/projet.ts';
import type { InfosSon } from '../noyau/types.ts';
import { ecouter } from '../montage/rythme.ts';
import '../rendu/alias.ts'; // `rude/anime`
import { sonA } from '../rendu/rythme.ts';

/** x, y, z : degrés autour des axes du modèle au repos, en plus de ceux du parent. dx, dy, dz : déplacement, dans l'unité du modèle. */
export interface Geste { x?: number; y?: number; z?: number; dx?: number; dy?: number; dz?: number }
export type Pose = Record<string, Geste>;
export interface InfosPose { t: number; p: number; duree: number; image: number; parametres: Record<string, unknown>; son?: InfosSon }
export interface Gestes { /** Os tenus à leur place (pieds) : le reste de la jambe se plie pour suivre. */ ancres: string[]; poses: Pose[] }

const CLES = new Set(['x', 'y', 'z', 'dx', 'dy', 'dz']);

export async function calculerGestes(nom: string, d: { gestes?: string; son?: string; debut?: number; parametres?: Record<string, unknown> }, images: number, ips: number): Promise<Gestes> {
  const chemin = cheminMedia(nom, d.gestes!);
  if (!existsSync(chemin)) throw new ErreurRude(`Gestes introuvables : ${d.gestes}`, 'Chemin relatif au projet. Modèle à copier : exemples/danse.mjs');
  const ecoute = ecouter(nom, d.son, d.debut);
  const attaques = ecoute?.rythme.attaques.map((a) => a.t) ?? [];
  const poses: Pose[] = [];
  try {
    const module = (await import(`${pathToFileURL(chemin).href}?v=${statSync(chemin).mtimeMs}`)) as { pose?: (infos: InfosPose) => Pose; ancres?: string[] };
    if (typeof module.pose !== 'function') throw new Error('le module doit exporter une fonction « pose(infos) »');
    for (let image = 0; image < images; image++) {
      const t = image / ips;
      const son = ecoute ? sonA(ecoute.rythme, attaques, ecoute.piste, ecoute.debut + t) : undefined;
      const pose = module.pose({ t, p: images > 1 ? image / (images - 1) : 0, duree: images / ips, image, parametres: d.parametres ?? {}, ...(son ? { son } : {}) });
      const copie: Pose = {};
      for (const [os, geste] of Object.entries(pose ?? {})) {
        for (const [cle, v] of Object.entries(geste)) {
          if (!CLES.has(cle) || !Number.isFinite(v)) throw new Error(`à t=${t.toFixed(2)} s, ${os}.${cle} = ${String(v)} : attendu x, y, z, dx, dy ou dz, et un nombre`);
        }
        copie[os] = { ...geste };
      }
      poses.push(copie);
    }
    return { ancres: module.ancres ?? [], poses };
  } catch (e) {
    throw new ErreurRude(`Gestes « ${d.gestes} » : ${messageDe(e)}`);
  }
}

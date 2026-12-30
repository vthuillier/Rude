import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const RACINE = resolve(import.meta.dirname, '../..');

export interface Config {
  atelier: string;
  drawThings: string;
  ollama: { url: string; modeleTraduction: string };
  obs: { url: string; application: string };
  blender: string;
  modeles: { voix: string; voixFr: string; calage: string; musique: string; bruitage: string; trois_d: string; trois_d_fin: string; trois_d_fin_revision: string; whisper: string };
  formats: Record<string, { largeur: number; hauteur: number; ips: number }>;
}

/** Les chemins relatifs du fichier partent de la racine de Rude. */
export function lireConfig(): Config {
  const c = JSON.parse(readFileSync(resolve(RACINE, 'config/rude.json'), 'utf8')) as Config;
  return {
    ...c,
    atelier: resolve(RACINE, c.atelier),
    blender: resolve(RACINE, c.blender),
    obs: { ...c.obs, application: resolve(RACINE, c.obs.application) },
    modeles: { ...c.modeles, whisper: resolve(RACINE, c.modeles.whisper) },
  };
}

/** Dossier des projets vidéo. Les tests le déplacent avec RUDE_PROJETS. */
export const dossierProjets = () => resolve(process.env.RUDE_PROJETS ?? resolve(RACINE, 'projets'));
export const DOSSIER_CACHE = resolve(RACINE, '.cache');
export const DOSSIER_HF = resolve(RACINE, 'modeles/hf');

// Les polices de polices/ plus celles du système ; les émojis viennent d'Apple Color Emoji.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { GlobalFonts } from '@napi-rs/canvas';
import { RACINE } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';

export const POLICE = 'Poppins';
let chargees = false;

export function chargerPolices(): void {
  if (chargees) return;
  chargees = true;
  const dossier = resolve(RACINE, 'polices');
  // loadFontsFromDir lit la graisse dans chaque fichier : les variantes d'une famille restent distinctes.
  if (existsSync(dossier)) GlobalFonts.loadFontsFromDir(dossier);
}

let graisses: Map<string, number[]> | undefined;

/** Graisse réellement dessinée dans la police la plus proche de celle demandée : Skia épaissirait les lettres lui-même, en les empâtant. */
function graisseReelle(police: string, voulue: number): number {
  chargerPolices();
  graisses ??= new Map(GlobalFonts.families.map((f) => [f.family.toLowerCase(), f.styles.map((s) => s.weight)]));
  const connues = graisses.get(police.toLowerCase());
  if (!connues) throw new ErreurRude(`Police inconnue : ${police}`, 'Voir polices/polices.json');
  return connues.reduce((a, b) => (Math.abs(b - voulue) < Math.abs(a - voulue) ? b : a));
}

export const fonte = (graisse: number, px: number, police = POLICE) =>
  `${graisseReelle(police, graisse)} ${px}px "${police.replaceAll('"', '')}", "${POLICE}", "Apple Color Emoji", sans-serif`;

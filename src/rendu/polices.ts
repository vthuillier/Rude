// Les polices de polices/ plus celles du système ; les émojis viennent d'Apple Color Emoji.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { GlobalFonts } from '@napi-rs/canvas';
import { RACINE } from '../noyau/config.ts';

export const POLICE = 'Poppins';
let chargees = false;

export function chargerPolices(): void {
  if (chargees) return;
  chargees = true;
  const dossier = resolve(RACINE, 'polices');
  // loadFontsFromDir lit la graisse dans chaque fichier : les variantes d'une famille restent distinctes.
  if (existsSync(dossier)) GlobalFonts.loadFontsFromDir(dossier);
}

export const fonte = (graisse: number, px: number, police = POLICE) =>
  `${graisse} ${px}px "${police.replaceAll('"', '')}", "${POLICE}", "Apple Color Emoji", sans-serif`;

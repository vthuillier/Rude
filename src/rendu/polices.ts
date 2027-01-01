// Les polices de polices/ plus celles du système ; les émojis viennent d'Apple Color Emoji.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { GlobalFonts } from '@napi-rs/canvas';
import { RACINE } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';

export const POLICE = 'Poppins';
let chargees = false;

/** Caractères qu'une police fournie dessine faux (Anton trace « ≠ » comme « = ») : test/glyphes.test.ts les cherche. */
const FAUTIFS: Record<string, string> = { 'Anton-Regular.ttf': '≠' };
/** Aux polices concernées, un secours aussi gras qu'elles. */
const SECOURS = 'Rude secours';

/** Les caractères qu'une police sait dessiner, lus dans sa table « cmap » (formats 4 et 12). */
function glyphes(police: Buffer): Set<number> {
  const connus = new Set<number>();
  let cmap = 0;
  for (let i = 0; i < police.readUInt16BE(4); i++) if (police.toString('latin1', 12 + 16 * i, 16 + 16 * i) === 'cmap') cmap = police.readUInt32BE(20 + 16 * i);
  for (let i = 0; cmap && i < police.readUInt16BE(cmap + 2); i++) {
    const table = cmap + police.readUInt32BE(cmap + 8 + 8 * i), format = police.readUInt16BE(table);
    if (format === 12) {
      for (let k = 0; k < police.readUInt32BE(table + 12); k++) {
        const g = table + 16 + 12 * k;
        for (let c = police.readUInt32BE(g); c <= police.readUInt32BE(g + 4); c++) connus.add(c);
      }
    } else if (format === 4) {
      const n = police.readUInt16BE(table + 6) / 2;
      for (let k = 0; k < n; k++) {
        const fin = table + 14 + 2 * k, debut = fin + 2 * n + 2, delta = debut + 2 * n, renvoi = delta + 2 * n;
        const saut = police.readUInt16BE(renvoi);
        for (let c = police.readUInt16BE(debut); c <= police.readUInt16BE(fin) && c < 0xffff; c++) {
          const glyphe = saut ? police.readUInt16BE(renvoi + saut + 2 * (c - police.readUInt16BE(debut))) : (c + police.readUInt16BE(delta)) & 0xffff;
          if (glyphe) connus.add(c);
        }
      }
    }
  }
  return connus;
}

const couvertures = new Map<string, Set<number> | null>();

/** La police fournie sait-elle dessiner ce caractère ? Une police du système est supposée savoir. */
export function couvre(police: string, caractere: string): boolean {
  const cle = police.toLowerCase();
  let connus = couvertures.get(cle);
  if (connus === undefined) {
    const liste = JSON.parse(readFileSync(resolve(RACINE, 'polices/polices.json'), 'utf8')) as { famille: string; fichiers: string[] }[];
    const fichier = liste.find((f) => f.famille.toLowerCase() === cle)?.fichiers[0];
    const brut = fichier ? readFileSync(resolve(RACINE, 'polices', fichier)) : null;
    connus = brut && glyphes(FAUTIFS[fichier!] ? sansGlyphes(brut, FAUTIFS[fichier!]!) : brut);
    couvertures.set(cle, connus);
  }
  return !connus || connus.has(caractere.codePointAt(0)!);
}

/** La famille qui dessine ce que `police` n'a pas. */
export const secoursDe = (police: string) => (police.toLowerCase() === 'anton' ? SECOURS : POLICE);

/** La police privée de ces caractères (renvoyés au glyphe 0) : ils passent alors à la police de secours. */
function sansGlyphes(police: Buffer, caracteres: string): Buffer {
  let cmap = 0;
  for (let i = 0; i < police.readUInt16BE(4); i++) if (police.toString('latin1', 12 + 16 * i, 16 + 16 * i) === 'cmap') cmap = police.readUInt32BE(20 + 16 * i);
  for (let i = 0; cmap && i < police.readUInt16BE(cmap + 2); i++) {
    const table = cmap + police.readUInt32BE(cmap + 8 + 8 * i);
    // Format 4, le seul des polices concernées : des plages [début, fin], avec un décalage ou une table de glyphes.
    if (police.readUInt16BE(table) !== 4) continue;
    const n = police.readUInt16BE(table + 6) / 2;
    for (const c of caracteres) {
      const code = c.codePointAt(0)!;
      for (let k = 0; k < n; k++) {
        const fin = table + 14 + 2 * k, debut = fin + 2 * n + 2, delta = debut + 2 * n, renvoi = delta + 2 * n;
        if (code < police.readUInt16BE(debut) || code > police.readUInt16BE(fin)) continue;
        if (police.readUInt16BE(renvoi)) police.writeUInt16BE(0, renvoi + police.readUInt16BE(renvoi) + 2 * (code - police.readUInt16BE(debut)));
        else if (police.readUInt16BE(debut) === police.readUInt16BE(fin)) police.writeUInt16BE((0x10000 - code) & 0xffff, delta);
      }
    }
  }
  return police;
}

export function chargerPolices(): void {
  if (chargees) return;
  chargees = true;
  const dossier = resolve(RACINE, 'polices');
  if (!existsSync(dossier)) return;
  // La version corrigée passe avant : à nom égal, la première enregistrée l'emporte.
  for (const [f, caracteres] of Object.entries(FAUTIFS)) GlobalFonts.register(sansGlyphes(readFileSync(resolve(dossier, f)), caracteres));
  // loadFontsFromDir lit la graisse dans chaque fichier : les variantes d'une famille restent distinctes.
  GlobalFonts.loadFontsFromDir(dossier);
  const gras = resolve(dossier, 'Poppins-ExtraBold.ttf');
  if (existsSync(gras)) GlobalFonts.register(readFileSync(gras), SECOURS);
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

export function fonte(graisse: number, px: number, police = POLICE) {
  const secours = secoursDe(police) === POLICE ? '' : `"${secoursDe(police)}", `;
  return `${graisseReelle(police, graisse)} ${px}px "${police.replaceAll('"', '')}", ${secours}"${POLICE}", "Apple Color Emoji", sans-serif`;
}

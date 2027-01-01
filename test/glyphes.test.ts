import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { chargerPolices, fonte } from '../src/rendu/polices.ts';
import { lutin, poser } from '../src/rendu/texte.ts';
import { ecrire } from '../src/rendu/traces.ts';

chargerPolices();
const FAMILLES = JSON.parse(readFileSync(resolve(import.meta.dirname, '../polices/polices.json'), 'utf8')) as { famille: string; graisses: number[] }[];
const UTILES = '≠≤≥±×÷€→←↑↓…«»œŒÉÈÀÇ’–—•°²%№✓éèàçùâêîôûëïüÿæÆÊÎÔÛÂËÏÜÙ';

const toile = createCanvas(1600, 200), ctx = toile.getContext('2d');
/** L'encre d'un signe : à la hauteur où il tombe, mais sans tenir compte de sa position horizontale. */
function encre(signe: string, famille: string, graisse: number): string {
  ctx.clearRect(0, 0, 200, 200);
  ctx.font = fonte(graisse, 100, famille);
  ctx.fillText(signe, 40, 130);
  const d = ctx.getImageData(0, 0, 200, 200).data;
  const points: [number, number][] = [];
  for (let i = 3; i < d.length; i += 4) if (d[i]! > 127) points.push([((i - 3) / 4) % 200, Math.floor((i - 3) / 800)]);
  const x0 = Math.min(...points.map((p) => p[0]));
  return points.map(([x, y]) => `${x - x0},${y}`).join(' ');
}

test('aucune police ne dessine un signe utile à vide ou comme un autre', () => {
  // Des dessins qui se ressemblent sans changer le sens : tirets et soulignés, apostrophe et virgule.
  const voisins = ['-–—_', '’\',', '«"', '»"'];
  for (const { famille, graisses } of FAMILLES) {
    const vus = new Map<string, string>();
    for (const signe of new Set([..."=<>+-_x./|:;,'\"?!0oOC23", ...UTILES])) {
      const e = encre(signe, famille, graisses[0]!);
      assert.ok(e, `${famille} : « ${signe} » ne dessine rien`);
      const autre = vus.get(e);
      if (autre === undefined) vus.set(e, signe);
      // Une police en capitales dessine « é » comme « É ».
      else if (UTILES.includes(signe)) assert.ok(autre.toLowerCase() === signe.toLowerCase() || voisins.some((v) => v.includes(signe) && v.includes(autre)), `${famille} : « ${signe} » dessiné comme « ${autre} »`);
    }
  }
});

function image(dessiner: () => void): { droite: number; pixels: string } {
  ctx.clearRect(0, 0, 1600, 200);
  ctx.fillStyle = '#000';
  dessiner();
  const d = ctx.getImageData(0, 0, 1600, 200).data;
  let droite = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i]! > 127) droite = Math.max(droite, ((i - 3) / 4) % 1600);
  return { droite, pixels: Buffer.from(d).toString('base64') };
}

test('« ≠ » d’Anton n’est pas « = », et le texte tracé va jusqu’au bout', () => {
  const chemins = {
    calque: (s: string) => poser(ctx, lutin(s, { police: 'Anton', graisse: 400, px: 90, couleur: '#000' }), 'dessus', 20, 140),
    trace: (s: string) => ecrire(ctx, s, 20, 140, 90, 400, 'Anton', '#000'),
  };
  for (const [nom, dire] of Object.entries(chemins)) {
    assert.notEqual(image(() => dire('SEL ≠ SUCRE')).pixels, image(() => dire('SEL = SUCRE')).pixels, nom);
  }
  // Un signe de secours au milieu : la conversion en courbes s'arrêtait là, la suite disparaissait.
  for (const { famille, graisses } of FAMILLES) {
    const g = graisses.at(-1)!;
    const seul = image(() => ecrire(ctx, 'A', 20, 140, 60, g, famille, '#000')).droite;
    const tout = image(() => ecrire(ctx, 'A → B ≠ C ✓ № D', 20, 140, 60, g, famille, '#000')).droite;
    ctx.font = fonte(g, 60, famille);
    assert.ok(tout > 20 + 0.9 * ctx.measureText('A → B ≠ C ✓ № D').width && tout > 5 * seul - 80, `${famille} : le tracé s’arrête à ${tout}`);
  }
});

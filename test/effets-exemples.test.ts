// Les effets prêts à l'emploi (exemples/effet-*.mjs) : ils se chargent, bougent, se répètent à l'identique et entendent le son.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const dossier = mkdtempSync(join(tmpdir(), 'rude-effets-exemples-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { effet, effetInstalle } = await import('../src/generation/effet.ts');
const { analyserRythme } = await import('../src/montage/rythme.ts');
const { creerProjet, dossierDe, lireProjet } = await import('../src/noyau/projet.ts');
const { ffmpeg } = await import('../src/noyau/processus.ts');
const EXEMPLES = join(import.meta.dirname, '../exemples');
const modules = readdirSync(EXEMPLES).filter((f) => /^effet-.*\.mjs$/.test(f));
const sansGpu = effetInstalle() && process.platform === 'darwin' ? false : 'three.js ou GPU absent';

creerProjet('x', 'x', 'short');
for (const m of modules) copyFileSync(join(EXEMPLES, m), join(dossierDe('x'), m));

/** Les pixels d'une case de 180 x 320 de la planche d'aperçu. */
async function cases(script: string, instants: number[], o: Record<string, unknown> = {}) {
  const { fichier } = await effet('x', { script, duree: 4, largeur: 180, hauteur: 320, ips: 10, instants, ...o }) as { fichier: string };
  const image = await loadImage(fichier);
  const x = createCanvas(image.width, image.height).getContext('2d');
  x.drawImage(image, 0, 0);
  return instants.map((_, i) => Buffer.from(x.getImageData(i * 180, 0, 180, 320).data.buffer));
}
const ecartMoyen = (a: Buffer, b: Buffer) => a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length;

test('cinq effets au moins', () => assert.ok(modules.length >= 5, modules.join(', ')));

test('chaque effet bouge, et un instant ne dépend pas de ceux rendus avant', { skip: sansGpu }, async () => {
  for (const m of modules) {
    for (const transparent of [false, true]) {
      const [avant, apres] = await cases(m, [0.8, 2], { transparent });
      const [seul] = await cases(m, [2], { transparent });
      assert.ok(ecartMoyen(avant!, apres!) > 1, `${m} figé : ${ecartMoyen(avant!, apres!)}`);
      assert.ok(ecartMoyen(apres!, seul!) < 0.05, `${m} dépend de ce qui précède : ${ecartMoyen(apres!, seul!)}`);
    }
  }
});

test('moins de couleurs que prévu, une seule, ou une liste vide : les défauts complètent', { skip: sansGpu }, async () => {
  // Les listes de couleurs de chaque module : `fond` n'en est une que pour la météo, ailleurs c'est une couleur seule.
  const listes: Record<string, string[]> = { tunnel: ['couleurs'], encre: ['couleurs'], confettis: ['couleurs'], meteo: ['fond'], synthwave: ['soleil', 'ciel'] };
  for (const [nom, cles] of Object.entries(listes)) {
    for (const valeur of [['#ff0000'], [], '#00ff00']) {
      const parametres = Object.fromEntries(cles.map((c) => [c, valeur]));
      await assert.doesNotReject(cases(`effet-${nom}.mjs`, [1], { parametres }), `${nom} ${JSON.stringify(parametres)}`);
    }
  }
});

test('avec --son, chaque effet réagit à la musique', { skip: sansGpu }, async () => {
  await ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.9*sin(2*PI*80*t)*exp(-18*mod(t\\,0.5))':s=24000:d=6", join(dossierDe('x'), 'medias/clic.wav')]);
  writeFileSync(join(dossierDe('x'), 'projet.json'), JSON.stringify({ ...lireProjet('x'), sons: [{ id: 'm', role: 'musique', source: 'medias/clic.wav', debut: 0 }] }));
  const { temps } = await analyserRythme('x', 'medias/clic.wav') as unknown as { temps: number };
  assert.ok(temps > 5);
  const instant = [2.02]; // juste après un temps
  for (const m of modules) {
    const [muet] = await cases(m, instant), [sonore] = await cases(m, instant, { son: 'm' });
    assert.ok(ecartMoyen(muet!, sonore!) > 0.3, `${m} : ${ecartMoyen(muet!, sonore!)}`);
  }
});

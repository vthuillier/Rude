import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Calque, Projet } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-effets-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, ecrireProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { erreursDe } = await import('../src/noyau/validation.ts');
const { charger } = await import('../src/rendu/montage.ts');
const { Scene } = await import('../src/rendu/scene.ts');

const L = 540, H = 960;
let numero = 0;

const forme = (id: string, couleur: string, x: number, y: number, largeur: number, hauteur: number): Calque =>
  ({ id, type: 'forme', forme: 'rectangle', couleur, x, y, largeur, hauteur, debut: 0, duree: 2 });

async function scene(calques: Calque[], reste: Partial<Projet> = {}, options: { brouillon?: boolean } = {}) {
  const nom = `e${numero++}`;
  const p = creerProjet(nom, nom, 'short');
  if (reste.sousTitres) {
    writeFileSync(join(dossierDe(nom), 'st.json'), JSON.stringify({ langue: 'fr', segments: [{ texte: 'Net', debut: 0, fin: 2, mots: [{ texte: 'Net', debut: 0, fin: 2 }] }] }));
  }
  ecrireProjet({ ...p, format: { largeur: L, hauteur: H, ips: 30 }, fond: '#101018', calques, sons: [], ...reste });
  return new Scene(await charger(nom, options));
}

/** Pixels de l'image n ; `en` donne la couleur en fractions du cadre. */
async function image(s: InstanceType<typeof Scene>, n = 3) {
  const toile = await s.image(n);
  const { width: l, height: h } = toile;
  const brut = Buffer.from(toile.getContext('2d').getImageData(0, 0, l, h).data);
  const en = (x: number, y: number) => Array.from(brut.subarray(4 * (Math.floor(y * (h - 1)) * l + Math.floor(x * (l - 1)))).subarray(0, 3));
  return { brut, en };
}

const lampe = forme('lampe', '#ffffff', 0.5, 0.5, 0.2, 0.1125);
const gris = forme('gris', '#909090', 0.5, 0.85, 0.3, 0.1);

test('bloom : seule une zone claire rayonne, autour d’elle', async () => {
  const sans = await image(await scene([lampe, gris]));
  const avec = await image(await scene([lampe, gris], { effets: { bloom: {} } }));
  // Juste à droite du carré blanc (bord à 0,6) : éclairci, et de moins en moins en s'éloignant.
  const pres = avec.en(0.62, 0.5)[0]!, loin = avec.en(0.66, 0.5)[0]!;
  assert.ok(pres > sans.en(0.62, 0.5)[0]! + 15, `halo absent : ${pres}`);
  assert.ok(pres > loin, `halo sans décroissance : ${pres} puis ${loin}`);
  for (const [x, y] of [[0.05, 0.05], [0.5, 0.85], [0.95, 0.5]] as const) assert.deepEqual(avec.en(x, y), sans.en(x, y), `zone ${x},${y} modifiée`);
  // Sans rien de clair, l'image ne bouge pas d'un niveau.
  const terne = await image(await scene([gris]));
  assert.ok(terne.brut.equals((await image(await scene([gris], { effets: { bloom: { force: 2 } } }))).brut));
});

test('bloom : sur un fond clair, le sombre reste sombre', async () => {
  const encre = forme('encre', '#202020', 0.5, 0.5, 0.1, 0.03);
  const avec = await image(await scene([encre], { fond: '#ffffff', effets: { bloom: {} } }));
  assert.ok(avec.en(0.5, 0.5)[0]! < 32 + 30, `encre voilée : ${avec.en(0.5, 0.5)[0]}`);
});

test('bloom : le brouillon garde le même aspect', async () => {
  const plein = await image(await scene([lampe], { effets: { bloom: {} } }));
  const reduit = await image(await scene([lampe], { effets: { bloom: {} } }, { brouillon: true }));
  for (const x of [0.62, 0.65, 0.7]) assert.ok(Math.abs(plein.en(x, 0.5)[0]! - reduit.en(x, 0.5)[0]!) <= 6, `écart à ${x} : ${plein.en(x, 0.5)[0]} / ${reduit.en(x, 0.5)[0]}`);
});

test('vignette : bords assombris, centre intact, force qui change avec le temps', async () => {
  const s = await scene([], { fond: '#c0c0c0', duree: 2, effets: { vignette: [{ t: 0, v: 0 }, { t: 1, v: 1 }] } });
  const debut = await image(s, 0), milieu = await image(s, 15), fin = await image(s, 30);
  assert.deepEqual(debut.en(0, 0), [192, 192, 192]);
  assert.deepEqual(fin.en(0.5, 0.5), [192, 192, 192]);
  assert.ok(fin.en(0, 0)[0]! < 70, `coin ${fin.en(0, 0)[0]}`);
  assert.ok(milieu.en(0, 0)[0]! > fin.en(0, 0)[0]! + 40 && milieu.en(0, 0)[0]! < 160);
});

test('effets absents ou à zéro : image identique ; les sous-titres ne sont pas touchés', async () => {
  const sans = await image(await scene([lampe, gris]));
  for (const effets of [{}, { vignette: 0 }, { bloom: { force: 0 } }]) {
    assert.ok(sans.brut.equals((await image(await scene([lampe, gris], { effets }))).brut), JSON.stringify(effets));
  }
  const sousTitres = { fichier: 'st.json' };
  const texte = await image(await scene([], { sousTitres, duree: 2 }));
  assert.ok(texte.brut.equals((await image(await scene([], { sousTitres, duree: 2, effets: { bloom: { force: 2 } } }))).brut), 'sous-titres touchés par le bloom');
});

test('effets : le résultat ne dépend que du temps', async () => {
  const mobile: Calque = { ...lampe, cles: { x: [{ t: 0, v: 0.1 }, { t: 2, v: 0.9 }] } };
  const effets = { bloom: { force: [{ t: 0, v: 0 }, { t: 2, v: 1.5 }] }, vignette: 0.6 };
  const s = await scene([mobile], { effets });
  const direct = await image(s, 20);
  await image(s, 45);
  await image(s, 2);
  assert.ok(direct.brut.equals((await image(s, 20)).brut));
  assert.ok(direct.brut.equals((await image(await scene([mobile], { effets }), 20)).brut));
});

test('effets : validation stricte', () => {
  const p = (effets: unknown) => erreursDe({ version: 1, nom: 'a', titre: 'a', langue: 'fr', format: { largeur: 320, hauteur: 568, ips: 30 }, calques: [], sons: [], effets });
  assert.deepEqual(p({ bloom: { force: [{ t: 0, v: 2, courbe: 'douce' }], seuil: 0.5, rayon: 0.1 }, vignette: 1 }), []);
  assert.deepEqual(p({ bloom: {} }), []);
  for (const faux of [{ bloom: { force: 3 } }, { bloom: { seuil: 2 } }, { bloom: { rayon: 30 } }, { bloom: { intensite: 1 } }, { bloom: true }, { vignette: 2 }, { vignette: [] }, { vignette: [{ t: 0, v: 2 }] }, { grain: 1 }]) {
    assert.equal(p(faux).length, 1, JSON.stringify(faux));
  }
});

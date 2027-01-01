import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';

const dossier = mkdtempSync(join(tmpdir(), 'rude-icones-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { catalogueIcones, chercherIcones, motsSansIcone, dessinerIcone, ICONES, lireTraces, STYLES_ICONE } = await import('../src/rendu/icones.ts');
const { infographie } = await import('../src/rendu/infographie.ts');
const { enPourcents } = await import('../src/rendu/blocs.ts');
const { preparerHabillage } = await import('../src/rendu/habillage.ts');
const { chargerPolices } = await import('../src/rendu/polices.ts');
const { creerProjet } = await import('../src/noyau/projet.ts');
chargerPolices();
creerProjet('essai', 'essai', 'short');

const toile = createCanvas(200, 200);
const ctx = toile.getContext('2d');
function icone(nom: string, options: Partial<Parameters<typeof dessinerIcone>[2]> = {}) {
  ctx.reset();
  ctx.translate(100, 100);
  dessinerIcone(ctx, nom, { taille: 192, ...options });
  return Buffer.from(toile.data());
}
const opaques = (p: Buffer) => p.reduce((n, v, i) => n + (i % 4 === 3 && v > 200 ? 1 : 0), 0);
const compte = (p: Buffer, test: (r: number, v: number, b: number) => boolean) => {
  let n = 0;
  for (let i = 0; i < p.length; i += 4) if (p[i + 3]! > 200 && test(p[i]!, p[i + 1]!, p[i + 2]!)) n++;
  return n;
};

test('chaque icône tient dans sa grille, se voit dans les trois rendus et se trace', () => {
  assert.ok(Object.keys(ICONES).length >= 80);
  for (const [nom, i] of Object.entries(ICONES)) {
    assert.match(nom, /^[a-z]+(-[a-z]+)*$/);
    for (const s of lireTraces(`${i.f ?? ''} ${i.t ?? ''}`)) {
      for (const [x, y] of s.points) assert.ok(x >= 2 && x <= 46 && y >= 2 && y <= 46, `${nom} sort de la grille : ${x}, ${y}`);
    }
    for (const style of STYLES_ICONE) assert.ok(opaques(icone(nom, { style })) > 700, `${nom} en ${style} : presque rien`);
    const [rien, moitie, tout] = [0, 0.5, 1].map((trace) => opaques(icone(nom, { trace })));
    assert.ok(rien! < 30 && moitie! > rien! && moitie! < tout!, `${nom} : tracé ${rien}, ${moitie}, ${tout}`);
  }
});

test('plein : le corps est rempli et ses détails sont évidés ; les traits du dehors gardent leur couleur', () => {
  const sombres = (p: Buffer) => compte(p, (r, v, b) => r < 60 && v < 60 && b < 90);
  const plein = icone('validation', { style: 'plein' });
  assert.ok(opaques(plein) > 2.5 * opaques(icone('validation')));
  assert.ok(sombres(plein) > 300, 'la coche est évidée');
  // Sur une couleur sombre, l'évidement est clair.
  assert.ok(compte(icone('validation', { style: 'plein', couleur: '#14306b' }), (r, v, b) => r > 230 && v > 230 && b > 230) > 300);
  // L'anse de la tasse est hors du corps : aucun point sombre à son raccord.
  assert.equal(sombres(icone('tasse', { style: 'plein' })), 0);
});

test('tuile : un fond en couleur sous la figure, réglable', () => {
  const orange = (p: Buffer) => compte(p, (r, v, b) => r > 200 && v > 60 && v < 200 && b < 120);
  const vert = (p: Buffer) => compte(p, (r, v, b) => v > r * 1.4 && v > b);
  assert.ok(orange(icone('coeur', { style: 'tuile' })) > 15000);
  assert.ok(vert(icone('coeur', { style: 'tuile', accent: '#23b169' })) > 15000);
});

test('recherche par mots : accents, pluriels, plusieurs mots, et rien quand rien', () => {
  assert.ok(['billet', 'piece', 'euro'].every((n) => chercherIcones(['argent']).includes(n)));
  assert.deepEqual(chercherIcones(['Idées']), ['ampoule']);
  assert.equal(chercherIcones(['cadenas'])[0], 'cadenas');
  // Plusieurs mots : l'union, celles qui en ont le plus d'abord ; les mots sans résultat sont nommés.
  assert.deepEqual(chercherIcones(['argent', 'banque']).slice(0, 2), ['tirelire', 'carte-bancaire']);
  assert.ok(chercherIcones(['argent', 'banque']).includes('billet'));
  const union = catalogueIcones(['cuisine', 'sel', 'coeur', 'licorne']);
  assert.ok(['sel', 'coeur', 'couverts', 'four'].every((n) => union.icones.includes(n)));
  assert.equal(union.icones[0], 'sel');
  assert.deepEqual(union.motsSansResultat, ['licorne']);
  assert.deepEqual(motsSansIcone(['le', 'chat', 'de', 'la', 'maison']), []);
  for (const mot of ['pain', 'blé', 'four', 'chien', 'chat', 'sel', 'main', 'coché', 'lit', 'sport']) assert.ok(chercherIcones([mot]).length, mot);
  assert.deepEqual(chercherIcones(['zzz']), []);
  assert.throws(() => icone('cadena'), (e: Error & { aide?: string }) => e.name === 'ErreurRude' && /Proches : cadenas/.test(e.aide!));
  const c = catalogueIcones(['météo'], 'tuile');
  assert.ok(c.icones.includes('soleil') && existsSync(c.planche));
  assert.throws(() => catalogueIcones(['zzz']), /aucune icône/);
});

// ── Dans l'infographie et en habillage ──────────────────────────────────────

const url = pathToFileURL(join(dossier, 'module.mjs')).href;
const infos = (t: number, largeur: number, hauteur: number) => ({ t, p: t / 8, duree: 8, largeur, hauteur, parametres: {} });
async function bloc(element: Record<string, unknown>) {
  const scene = infographie(url, { fond: false, elements: [{ entree: 'aucune', ...element } as unknown as { type: string }] });
  const c = createCanvas(1080, 1080), x = c.getContext('2d');
  return async (t: number) => {
    x.reset();
    await scene(x, infos(t, 1080, 1080));
    return Buffer.from(c.data());
  };
}
/** Étendue des pixels qui passent le test. */
function etendue(p: Buffer, test: (r: number, v: number, b: number) => boolean = () => true) {
  let x0 = Infinity, x1 = -1, y0 = Infinity, y1 = -1;
  for (let i = 0; i < p.length; i += 4) {
    if (p[i + 3]! < 200 || !test(p[i]!, p[i + 1]!, p[i + 2]!)) continue;
    const x = (i / 4) % 1080, y = Math.floor(i / 4 / 1080);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return { x0, x1, y0, y1, l: x1 - x0, h: y1 - y0 };
}
const orange = (r: number, v: number, b: number) => r > 200 && v > 60 && v < 200 && b < 110;
const rouge = (r: number, v: number, b: number) => r > 200 && v > 60 && v < 110 && b > 60 && b < 110;

test('l’élément icône se trace seul, `trace` le règle, et une description fausse est refusée', async () => {
  const seul = await bloc({ type: 'icone', nom: 'fusee', taille: 600 });
  assert.equal(opaques(await seul(0.05)), 0);
  const milieu = opaques(await seul(0.6)), fin = opaques(await seul(3));
  assert.ok(milieu > 500 && milieu < fin * 0.8, `${milieu} / ${fin}`);
  const regle = await bloc({ type: 'icone', nom: 'fusee', taille: 600, trace: 0, etats: [{ t: 2, duree: 0.5, trace: 1 }] });
  assert.equal(opaques(await regle(1.5)), 0);
  assert.equal(opaques(await regle(3)), fin);
  const essai = (e: Record<string, unknown>, motif: RegExp) => assert.throws(() => infographie(url, { elements: [e as { type: string }] }), motif);
  essai({ type: 'icone' }, /« nom ».*« source »/);
  essai({ type: 'icone', nom: 'fusee', source: 'a.png' }, /pas les deux/);
  essai({ type: 'icone', nom: 'licorne' }, /icône inconnue/);
  essai({ type: 'icone', nom: 'fusee', rendu: 'neon' }, /rendu inconnu/);
});

test('habillage `icone` : posé sans module, légende comprise, dans la zone sûre', async () => {
  const c = createCanvas(1080, 1920), x = c.getContext('2d');
  const vue = async (parametres: Record<string, unknown>, t: number) => {
    x.reset();
    await (await preparerHabillage('essai', 'rude:habillage/icone', parametres))(x, infos(t, 1080, 1920));
    return Buffer.from(c.data());
  };
  for (const style of STYLES_ICONE) {
    const p = await vue({ nom: 'cadenas', style, legende: 'Vos données restent chez vous, et nulle part ailleurs' }, 4);
    let y0 = Infinity, y1 = -1, x0 = Infinity, x1 = -1;
    for (let i = 3; i < p.length; i += 4) {
      if (p[i]! < 230) continue;
      const px = (i >> 2) % 1080, py = Math.floor((i >> 2) / 1080);
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    assert.ok(x0 > 30 && x1 < 1050 && y0 > 0.12 * 1920 && y1 < 0.8 * 1920 && y1 - y0 > 450, `${style} : ${[x0, x1, y0, y1]}`);
    assert.ok(!(await vue({ nom: 'cadenas', style }, 0.3)).equals(await vue({ nom: 'cadenas', style }, 2)));
  }
  await assert.rejects(preparerHabillage('essai', 'rude:habillage/icone', { nom: 'licorne' }), /icône inconnue/);
  await assert.rejects(preparerHabillage('essai', 'rude:habillage/icone', { style: 'neon' }), /style inconnu/);
});

// ── Graphiques ──────────────────────────────────────────────────────────────

test('camembert : parts à l’échelle, pourcentages de somme 100, zéro admis', async () => {
  assert.deepEqual(enPourcents([1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(enPourcents([0, 0]), [0, 0]);
  const p = await (await bloc({ type: 'camembert', parts: [{ nom: 'a', valeur: 3, couleur: '#00ff00' }, { nom: 'b', valeur: 1, couleur: '#0000ff' }, { nom: 'c', valeur: 0 }] }))(5);
  const verts = compte(p, (r, v, b) => r < 60 && v > 200 && b < 60), bleus = compte(p, (r, v, b) => r < 60 && v < 60 && b > 200);
  assert.ok(verts / bleus > 2.6 && verts / bleus < 3.4, `${verts} / ${bleus}`);
  await (await bloc({ type: 'camembert', parts: [{ nom: 'vide', valeur: 0 }] }))(5);
});

test('classement : le dernier passe devant avec le temps, négatifs à gauche, valeurs extrêmes', async () => {
  const course = await bloc({ type: 'classement', periodes: [2024, 2025], items: [{ nom: 'a', valeurs: [90, 20], couleur: '#00ff00' }, { nom: 'b', valeurs: [10, 80], couleur: '#0000ff' }] });
  const vert = (r: number, v: number, b: number) => r < 60 && v > 200 && b < 60;
  const bleu = (r: number, v: number, b: number) => r < 60 && v < 60 && b > 200;
  const avant = await course(0.75), fin = await course(6);
  assert.ok(etendue(avant, vert).y0 < etendue(avant, bleu).y0, 'a mène au départ');
  assert.ok(etendue(fin, bleu).y0 < etendue(fin, vert).y0, 'b mène à la fin');
  assert.ok(etendue(fin, bleu).l > 3 * etendue(fin, vert).l);
  const signes = await (await bloc({ type: 'classement', items: [{ nom: 'gain', valeur: 30, couleur: '#00ff00' }, { nom: 'perte', valeur: -30 }, { nom: 'rien', valeur: 0 }] }))(5);
  assert.ok(etendue(signes, rouge).x1 <= etendue(signes, vert).x0 + 2, 'la perte part à gauche du zéro');
  await (await bloc({ type: 'classement', items: [{ nom: 'seul', valeur: 0 }] }))(5);
  await (await bloc({ type: 'classement', nombre: 1, items: [{ nom: 'a', valeur: 1e12 }, { nom: 'b', valeur: 2 }] }))(5);
});

test('comparaison : barres à l’échelle, négatif en rouge, zéro sans barre', async () => {
  const p = await (await bloc({ type: 'comparaison', noms: ['a', 'b'], valeurs: [-50, 100], couleur: '#00ff00', rapport: false }))(5);
  const vert = etendue(p, (r, v, b) => r < 60 && v > 200 && b < 60), moins = etendue(p, rouge);
  assert.ok(Math.abs(moins.l / vert.l - 0.5) < 0.05, `${moins.l} / ${vert.l}`);
  const zero = await (await bloc({ type: 'comparaison', noms: ['a', 'b'], valeurs: [0, 987654321012], couleur: '#00ff00' }))(5);
  assert.equal(compte(zero, orange), 0, 'pas de « × » contre zéro');
  const rapport = await (await bloc({ type: 'comparaison', noms: ['a', 'b'], valeurs: [1, 3], couleur: '#00ff00' }))(5);
  assert.ok(compte(rapport, orange) > 3000, 'pastille « × 3 »');
  assert.throws(() => infographie(url, { elements: [{ type: 'comparaison', noms: ['a'], valeurs: [1] }] }), /exactement deux/);
});

test('barres : une valeur négative descend sous le zéro, en rouge', async () => {
  const p = await (await bloc({ type: 'barres', valeurs: [10, -10, 0], couleur: '#00ff00' }))(5);
  const vert = etendue(p, (r, v, b) => r < 60 && v > 200 && b < 60), bas = etendue(p, rouge);
  assert.ok(Math.abs(vert.y1 - bas.y0) <= 2, `zéro commun : ${vert.y1} / ${bas.y0}`);
  assert.ok(Math.abs(vert.h - bas.h) <= 2);
  assert.ok(bas.x0 > vert.x1);
});

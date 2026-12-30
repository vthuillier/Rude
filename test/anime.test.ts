import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';

const dossier = mkdtempSync(join(tmpdir(), 'rude-anime-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { animer, spring, stagger } = await import('../src/rendu/anime.ts');
const { creerProjet, ecrireProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { charger } = await import('../src/rendu/montage.ts');
const { Scene } = await import('../src/rendu/scene.ts');

const trois = () => Array.from({ length: 3 }, () => ({ v: 0 }));
// anime.js pose des symboles sur les cibles : seules leurs valeurs sont comparées.
const valeurs = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;

/** Tous les cas délicats d'un coup : cascade, ressort, clés, boucle alternée, couleur, valeur relative. */
const complexe = () => animer({ lettres: trois(), x: { a: 0 }, b: { a: 0 }, c: { teinte: '#ff0000' } }, (tl, o) => {
  tl.add(o.lettres, { v: 1, duration: 0.4, ease: spring({ bounce: 0.5, duration: 0.4 }), delay: stagger(0.1) }, 0.1)
    .add(o.x, { a: [{ to: 10, duration: 0.3 }, { to: -5, duration: 0.3, delay: 0.1 }] }, 0.2)
    .add(o.b, { a: 8, duration: 0.3, loop: 3, alternate: true }, 0.5)
    .add(o.c, { teinte: '#0000ff', duration: 0.5 }, 0.8)
    .add(o.x, { a: '+=20', duration: 0.4 }, 1.4);
});

test('une même seconde donne les mêmes valeurs, quels que soient les sauts précédents', () => {
  // Du début d'avant au-delà de la fin, dans le désordre et avec des retours en arrière.
  const temps = Array.from({ length: 80 }, (_, i) => ((i * 37) % 80) / 25 - 0.4);
  const voulu = temps.map((t) => valeurs(complexe()(t)));
  const vivant = complexe();
  for (const serie of [temps, temps.toReversed(), temps]) {
    for (const t of serie) assert.deepEqual(valeurs(vivant(t)), voulu[temps.indexOf(t)], `t=${t}`);
  }
});

test('les temps sont des secondes ; avant le début, l’état de départ ; après la fin, l’état final', () => {
  const a = animer({ x: 0 }, (tl, o) => tl.add(o, { x: 10, duration: 2, ease: 'linear' }, 1));
  assert.deepEqual([99, -5, 0, 1, 2, 3, 99, 0.5].map((t) => a(t).x), [10, 0, 0, 0, 5, 10, 10, 0]);
  // La durée par défaut suit l'unité : une seconde, pas mille.
  assert.equal(animer({ x: 0 }, (tl, o) => tl.add(o, { x: 10, ease: 'linear' }))(0.5).x, 5);
});

test('la cascade décale chaque cible', () => {
  const a = animer(trois(), (tl, o) => tl.add(o, { v: 1, duration: 0.2, ease: 'linear', delay: stagger(0.5) }));
  assert.deepEqual(a(0.1).map((o) => o.v), [0.5, 0, 0]);
  assert.deepEqual(a(0.6).map((o) => o.v), [1, 0.5, 0]);
  assert.deepEqual(a(1.2).map((o) => o.v), [1, 1, 1]);
});

test('une boucle sans fin n’empêche pas le processus de finir', async () => {
  const anime = resolve(import.meta.dirname, '../src/rendu/anime.ts');
  const code = `const { animate, createTimer } = await import(${JSON.stringify(anime)});
    createTimer({ loop: true, autoplay: true }); animate({ x: 0 }, { x: 1, loop: true, autoplay: true }); console.log('fini');`;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code], { timeout: 10_000 });
  assert.equal(stdout, 'fini\n');
});

/** Pixels de chaque instant, chacun d'un montage qui n'a rien dessiné d'autre s'il est seul. */
async function images(nom: string, rangs: number[]): Promise<Buffer[]> {
  const scene = new Scene(await charger(nom));
  const vues: Buffer[] = [];
  for (const n of rangs) vues.push(Buffer.from((await scene.image(n)).data()));
  scene.liberer();
  return vues;
}

function projet(nom: string, module: string, preparer: (dossier: string) => void): void {
  const p = creerProjet(nom, nom, 'short');
  preparer(dossierDe(nom));
  ecrireProjet({ ...p, format: { largeur: 180, hauteur: 320, ips: 30 }, calques: [{ id: 'c', type: 'code', module, debut: 0, duree: 4 }] });
}

test('un module de projet, hors du dépôt, importe « rude/anime »', async () => {
  projet('alias', 'barre.mjs', (d) => writeFileSync(join(d, 'barre.mjs'), `
    import { animer } from 'rude/anime';
    const a = animer({ l: 0 }, (tl, o) => tl.add(o, { l: 1, duration: 2, ease: 'linear' }));
    export function dessiner(ctx, { t, largeur, hauteur }) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, largeur * a(t).l, hauteur); }`));
  const [image] = await images('alias', [30]);
  // À 1 s, la barre couvre la moitié gauche.
  const rouge = (x: number) => image![(160 * 180 + x) * 4];
  assert.deepEqual([rouge(80), rouge(100)], [255, 0]);
});

test('l’exemple en cascade se rend, et ses images ne dépendent pas de l’ordre', async () => {
  projet('cascade', 'cascade.mjs', (d) => copyFileSync(resolve(import.meta.dirname, '../exemples/cascade.mjs'), join(d, 'cascade.mjs')));
  const rangs = [0, 8, 20, 40, 60, 90, 112, 119];
  const enOrdre = await images('cascade', rangs);
  const aRebours = await images('cascade', rangs.toReversed());
  rangs.forEach((n, i) => assert.ok(enOrdre[i]!.equals(aRebours[rangs.length - 1 - i]!), `image ${n}`));
  assert.ok(!enOrdre[2]!.equals(enOrdre[4]!), 'l’animation avance');
});

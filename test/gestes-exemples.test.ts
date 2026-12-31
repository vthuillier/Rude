// Les gestes prêts à l'emploi (exemples/geste-*.mjs) : os connus, instants indépendants, et le mouvement annoncé.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dossier = mkdtempSync(join(tmpdir(), 'rude-gestes-exemples-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { calculerGestes } = await import('../src/generation/gestes.ts');
const { creerProjet, dossierDe } = await import('../src/noyau/projet.ts');
const EXEMPLES = join(import.meta.dirname, '../exemples');
const OS = Object.keys(JSON.parse(readFileSync(join(EXEMPLES, 'squelette-renard.json'), 'utf8')).os);
creerProjet('g', 'g', 'short');
for (const n of ['saluer', 'marcher', 'pointer']) copyFileSync(join(EXEMPLES, `geste-${n}.mjs`), join(dossierDe('g'), `geste-${n}.mjs`));

/** Les poses d'un geste, à 20 images par seconde pendant 3 s. */
async function poses(nom: string, parametres: Record<string, unknown> = {}) {
  const g = await calculerGestes('g', { gestes: `geste-${nom}.mjs`, parametres }, 60, 20);
  assert.deepEqual(g.ancres, ['pied.G', 'pied.D']);
  for (const pose of g.poses) for (const os of Object.keys(pose)) assert.ok(OS.includes(os), `${nom} : os inconnu ${os}`);
  return g.poses;
}
const a = (p: Awaited<ReturnType<typeof poses>>, s: number) => p[Math.round(s * 20)]!;

test('saluer : la main monte, va et vient, puis redescend ; en miroir à droite', async () => {
  const p = await poses('saluer'), d = await poses('saluer', { bras: 'droit' });
  assert.equal(Math.abs(a(p, 0)['bras.G']!.y!), 0);
  assert.ok(a(p, 1.5)['bras.G']!.y! < -70);
  const main = [1, 1.1, 1.2, 1.3, 1.4, 1.5].map((s) => a(p, s)['avantbras.G']!.y!);
  assert.ok(Math.max(...main) - Math.min(...main) > 25, `va-et-vient ${main}`);
  assert.ok(Math.abs(a(p, 2.95)['bras.G']!.y!) < 15);
  assert.equal(a(d, 1.5)['bras.D']!.y!, -a(p, 1.5)['bras.G']!.y!);
  assert.equal(a(d, 1.5)['bras.G'], undefined);
});

test('marcher : les pieds se lèvent à tour de rôle, jamais ensemble', async () => {
  const p = await poses('marcher', { cadence: 2 });
  for (const pose of p) assert.ok(Math.min(pose['pied.G']!.dz!, pose['pied.D']!.dz!) < 1e-9);
  assert.ok(a(p, 0.25)['pied.G']!.dz! > 0.12 && a(p, 0.75)['pied.D']!.dz! > 0.12);
  assert.ok(a(p, 0.25)['bras.G']!.x! * a(p, 0.25)['bras.D']!.x! < 0, 'bras opposés');
});

test('pointer : le bras part vers son côté, à la hauteur demandée', async () => {
  const haut = await poses('pointer', { hauteur: 30 }), bas = await poses('pointer', { hauteur: -10, bras: 'droit' });
  assert.ok(a(haut, 2)['bras.G']!.y! < -90);
  assert.ok(a(bas, 2)['bras.D']!.y! > 50 && a(bas, 2)['bras.D']!.y! < 65);
  assert.ok(a(haut, 2).tete!.z! > 10 && a(bas, 2).tete!.z! < -10, 'la tête suit');
});

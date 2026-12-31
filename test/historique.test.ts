import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { loadImage } from '@napi-rs/canvas';

const dossier = mkdtempSync(join(tmpdir(), 'rude-historique-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, dossierDe, ecrireProjet, lireProjet, ecrireJson } = await import('../src/noyau/projet.ts');
const { historique, revenir, instantaner } = await import('../src/noyau/historique.ts');
const { chronologie, decaler, dupliquer } = await import('../src/noyau/chronologie.ts');
const { verifier } = await import('../src/controle/verifier.ts');

const carre = (id: string, debut: number, duree = 1) => ({ id, type: 'forme' as const, forme: 'rectangle' as const, largeur: 1, hauteur: 1, debut, duree });
const versions = (nom: string) => readdirSync(join(dossierDe(nom), '.historique')).sort();

test('chaque écriture garde l’état précédent, et revenir le rend', () => {
  const p = creerProjet('h', 'h', 'short');
  const d = dossierDe('h');
  ecrireProjet({ ...p, calques: [carre('a', 0)] });
  ecrireProjet({ ...p, calques: [carre('a', 0), carre('b', 1)] });
  assert.equal(versions('h').length, 2);
  // Écriture à la main par Claude, puis instantané : gardée une fois, pas deux.
  const main = { ...lireProjet('h'), titre: 'à la main', calques: [carre('b', 2)] };
  ecrireJson(join(d, 'projet.json'), main);
  instantaner(d);
  instantaner(d);
  assert.equal(versions('h').length, 3);
  const h = historique(d);
  assert.deepEqual(h.versions.map((v) => v.version), [3, 2, 1]);
  assert.deepEqual(h.versions[2]!.ensuite, ['calques ajoutés : a']);
  assert.deepEqual(h.versions[1]!.ensuite, ['calques ajoutés : b', 'calques retirés : a', 'réglages modifiés : titre']);
  assert.ok(h.versions[0]!.ensuite.length === 0);

  ecrireJson(join(d, 'projet.json'), { ...main, calques: [] });
  const r = revenir(d, 2);
  assert.deepEqual(lireProjet('h').calques.map((c) => c.id), ['a']);
  assert.ok(r.changements.includes('calques ajoutés : a'), r.changements.join());
  // L'état d'avant le retour est gardé aussi.
  assert.equal(JSON.parse(readFileSync(join(d, '.historique', versions('h').at(-1)!), 'utf8')).calques.length, 0);
  assert.throws(() => revenir(d, 99), /introuvable/);
});

test('cinquante versions au plus, les plus récentes', () => {
  const p = creerProjet('n', 'n', 'short');
  for (let i = 0; i < 60; i++) ecrireProjet({ ...p, titre: `t${i}` });
  const v = versions('n');
  assert.equal(v.length, 50);
  assert.equal(historique(dossierDe('n')).versions[0]!.version, 60);
});

test('decaler insère et retire du temps, --groupe compris', () => {
  const p = creerProjet('d', 'd', 'short');
  ecrireProjet({
    ...p, duree: 10, effets: { vignette: [{ t: 0, v: 0 }, { t: 5, v: 1 }], flash: { force: [{ t: 3, v: 1 }] } },
    sousTitres: { fichier: 'soustitres/fr.json', style: { positions: [{ de: 1, a: 3, y: 0.3 }, { de: 4, a: 5, y: 0.4 }] } },
    calques: [carre('avant', 0, 3), carre('mt_a', 3), carre('mt_b', 5)],
    sons: [{ id: 's', role: 'effet', source: 'medias/x.wav', debut: 4 }],
  });
  const r = decaler('d', { aPartir: 2, de: 1.2 });
  const q = lireProjet('d');
  assert.deepEqual([...q.calques, ...q.sons].map((c) => c.debut), [0, 4.2, 6.2, 5.2]);
  assert.equal(q.duree, 11.2);
  assert.deepEqual(q.effets!.vignette, [{ t: 0, v: 0 }, { t: 6.2, v: 1 }]);
  assert.deepEqual(q.effets!.flash!.force, [{ t: 4.2, v: 1 }]);
  assert.deepEqual(q.sousTitres!.style!.positions, [{ de: 1, a: 4.2, y: 0.3 }, { de: 5.2, a: 6.2, y: 0.4 }]);
  assert.match(r.avertissements!.join(), /à cheval.*avant/);
  assert.match(decaler('d', { aPartir: 4, de: -1.2, groupe: 'mt_' }).avertissements!.join(), /n’ont pas bougé/);
  assert.deepEqual(lireProjet('d').sousTitres!.style!.positions, q.sousTitres!.style!.positions);
  assert.deepEqual([...lireProjet('d').calques, ...lireProjet('d').sons].map((c) => c.debut), [0, 3, 5, 5.2]);
  assert.throws(() => decaler('d', { aPartir: 0, de: -1 }), /avant 0/);
  assert.throws(() => decaler('d', { aPartir: 50, de: 1 }), /Rien/);
});

test('decaler avertit de ce que la « duree » explicite fait disparaître', () => {
  const p = creerProjet('fin', 'f', 'short');
  ecrireProjet({ ...p, duree: 6, calques: [carre('mt_a', 3), carre('mt_b', 5)] });
  const r = decaler('fin', { aPartir: 2, de: 2.5, groupe: 'mt_' });
  assert.match(r.avertissements!.join('\n'), /jamais vus ni entendus : mt_b/);
  assert.match(r.avertissements!.join('\n'), /coupés par la fin \(duree 6 s\) : mt_a/);
});

test('historique et revenir marchent avec un projet.json illisible, qui reste gardé', () => {
  const p = creerProjet('casse', 'c', 'short');
  const d = dossierDe('casse');
  ecrireProjet({ ...p, calques: [carre('a', 0)] });
  ecrireProjet({ ...p, calques: [carre('b', 0)] });
  writeFileSync(join(d, 'projet.json'), '{ cassé');
  const rude = (...args: string[]) => JSON.parse(execFileSync(resolve(import.meta.dirname, '../bin/rude'), args, { encoding: 'utf8', env: process.env }));
  assert.equal(rude('historique', 'casse').versions.length, 2);
  rude('revenir', 'casse', '--version', '2');
  assert.deepEqual(lireProjet('casse').calques.map((c) => c.id), ['a']);
  assert.equal(readFileSync(join(d, '.historique', versions('casse').at(-1)!), 'utf8'), '{ cassé');
  assert.throws(() => historique(dossierDe('jamais')), /introuvable/);
});

test('un nombre négatif suit son option', () => {
  const rude = (...args: string[]) => JSON.parse(execFileSync(resolve(import.meta.dirname, '../bin/rude'), args, { encoding: 'utf8', env: process.env }));
  const p = creerProjet('moins', 'm', 'short');
  ecrireProjet({ ...p, calques: [carre('a', 3)] });
  assert.equal(rude('decaler', 'moins', '--a-partir', '2', '--de', '-1.2').deplaces, 1);
  assert.equal(lireProjet('moins').calques[0]!.debut, 1.8);
});

test('dupliquer copie tout sauf rendus et historique', () => {
  const p = creerProjet('source', 's', 'short');
  ecrireProjet({ ...p, calques: [carre('a', 0)], sousTitres: { fichier: 'soustitres/fr.json' } });
  writeFileSync(join(dossierDe('source'), 'medias/m.txt'), 'média');
  writeFileSync(join(dossierDe('source'), 'rendus/r.mp4'), 'x');
  const r = dupliquer('source', { vers: 'copie', format: 'youtube' });
  assert.equal(lireProjet('copie').nom, 'copie');
  assert.equal(lireProjet('copie').format.largeur, 1920);
  assert.equal(readFileSync(join(dossierDe('copie'), 'medias/m.txt'), 'utf8'), 'média');
  assert.ok(!existsSync(join(dossierDe('copie'), 'rendus/r.mp4')) && !existsSync(join(dossierDe('copie'), '.historique')));
  assert.match(r.avertissements!.join(), /soustitrer copie/);
  assert.equal(lireProjet('source').format.largeur, 1080);
  assert.throws(() => dupliquer('source', { vers: 'copie' }), /existe déjà/);
});

test('la copie d’un projet à l’écoute d’un son reste vérifiable : le rythme n’est pas périmé', async () => {
  const p = creerProjet('ecoute', 'e', 'short');
  const d = dossierDe('ecoute');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2', join(d, 'medias/musique.wav')]);
  writeFileSync(join(d, 'onde.mjs'), 'export function dessiner() {}');
  ecrireProjet({ ...p, calques: [{ id: 'onde', type: 'code', module: 'onde.mjs', son: 'm', debut: 0, duree: 2 }], sons: [{ id: 'm', role: 'musique', source: 'medias/musique.wav', debut: 0, fonduSortie: 0.5 }] });
  // Une analyse telle que `rude rythme` l'écrit, sans lancer Python.
  const { size, mtimeMs } = statSync(join(d, 'medias/musique.wav'));
  mkdirSync(join(d, 'analyses'));
  ecrireJson(join(d, 'analyses/musique.rythme.json'), { version: 1, source: 'medias/musique.wav', taille: size, modifie: mtimeMs, duree: 2, tempo: 0, temps: [], attaques: [], cadence: 10, enveloppes: { volume: [], graves: [], mediums: [], aigus: [] } });
  await verifier('ecoute');
  await new Promise((ok) => setTimeout(ok, 30));
  dupliquer('ecoute', { vers: 'ecoute-bis' });
  assert.equal((await verifier('ecoute-bis')).ok, true);
});

test('chronologie : une image et une ligne par élément, 80 calques compris', async () => {
  const p = creerProjet('c', 'c', 'short');
  ecrireProjet({ ...p, calques: Array.from({ length: 80 }, (_, i) => carre(`plan_${i}`, i * 0.5, 0.6)), sons: [{ id: 'm', role: 'musique', source: 'medias/absent.wav', debut: 0 }] });
  const r = await chronologie('c');
  assert.equal(r.lignes.length, 81);
  assert.match(r.lignes[2]!, /^0\.50–1\.10 {2}forme {2}plan_1 /);
  assert.equal(readFileSync(r.texte, 'utf8').trim().split('\n').length, 81);
  const image = await loadImage(r.fichier);
  assert.equal(image.width, 1800);
  assert.ok(image.height > 100 && image.height < 900, `${image.height}`);
});

test('les commandes passent par la ligne de commande', () => {
  const rude = (...args: string[]) => JSON.parse(execFileSync(resolve(import.meta.dirname, '../bin/rude'), args, { encoding: 'utf8', env: process.env }));
  creerProjet('cli', 'cli', 'short');
  ecrireJson(join(dossierDe('cli'), 'projet.json'), { ...lireProjet('cli'), calques: [carre('a', 0)] });
  assert.ok(Array.isArray(rude('verifier', 'cli').conseils));
  assert.equal(rude('decaler', 'cli', '--a-partir', '0', '--de', '1').deplaces, 1);
  assert.equal(rude('historique', 'cli').versions.length, 1);
  rude('revenir', 'cli', '--version', '1');
  assert.equal(lireProjet('cli').calques[0]!.debut, 0);
  assert.equal(rude('dupliquer', 'cli', '--vers', 'cli-bis').projet, 'cli-bis');
});

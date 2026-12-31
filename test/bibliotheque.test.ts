import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dossier = mkdtempSync(join(tmpdir(), 'rude-biblio-test-'));
const biblio = join(dossier, 'bibliotheque');
process.env.RUDE_PROJETS = join(dossier, 'projets');
process.env.RUDE_BIBLIOTHEQUE = biblio;
after(() => rmSync(dossier, { recursive: true, force: true }));

const { chercher, prendre, ranger } = await import('../src/noyau/bibliotheque.ts');
const { cheminMedia, creerProjet, lireFiche } = await import('../src/noyau/projet.ts');
creerProjet('a', 'A', 'short');
creerProjet('b', 'B', 'short');
const poser = (f: string, contenu = f) => writeFileSync(cheminMedia('a', f), contenu);
for (const f of ['medias/perso.glb', 'medias/face.png', 'medias/source.png', 'squelette.json']) poser(f);
poser('medias/perso.glb.json', JSON.stringify({ fichier: 'medias/perso.glb', outil: 'test', cree: '', graine: 7, demande: { image: 'x' } }));
const demande = { source: 'medias/perso.glb', nom: 'cire', description: 'Personnage au ciré jaune', mots: ['pluie'], conseils: 'Pas de gros plan', apercu: 'medias/face.png', avec: ['medias/source.png', 'squelette.json'] };

test('une bibliothèque absente est vide', () => assert.deepEqual(chercher(), []));

test('ranger, chercher, puis prendre dans un autre projet', () => {
  ranger('a', demande);
  assert.deepEqual(chercher(['cire', 'PLUIE']).map((e) => e.nom), ['cire']);
  assert.deepEqual(chercher(['chat']), []);
  assert.ok(existsSync(chercher()[0]!.apercu!));
  const pris = prendre('b', 'cire');
  assert.equal(pris.source, 'medias/cire.glb');
  assert.equal(readFileSync(pris.chemin, 'utf8'), 'medias/perso.glb');
  assert.deepEqual(pris.joints, { 'source.png': 'medias/source.png', 'squelette.json': 'medias/squelette.json' });
  assert.equal(pris.conseils, 'Pas de gros plan');
  const fiche = lireFiche(pris.chemin)!;
  assert.equal(fiche.fichier, 'medias/cire.glb');
  assert.equal(fiche.graine, 7);
  assert.deepEqual(fiche.demande, { image: 'x', bibliotheque: 'cire' });
  // Une seconde prise ne remplace rien.
  assert.equal(prendre('b', 'cire').source, 'medias/cire-2.glb');
});

test('les demandes fautives sont refusées sans rien laisser', () => {
  poser('module.mjs', "import { x } from './voisin.mjs';");
  poser('notes.txt');
  const refus: [Partial<typeof demande>, RegExp][] = [
    [{}, /déjà/], [{ nom: '../x' }, /invalide/], [{ nom: 'n', source: 'medias/rien.glb' }, /introuvable/], [{ nom: 'n', apercu: undefined }, /aperçu/],
    [{ nom: 'n', source: 'notes.txt' }, /non pris en charge/], [{ nom: 'n', source: 'module.mjs' }, /voisin/], [{ nom: 'n', avec: ['medias/source.png', 'medias/source.png'] }, /même nom/],
  ];
  for (const [d, message] of refus) assert.throws(() => ranger('a', { ...demande, ...d } as typeof demande), message);
  assert.throws(() => prendre('b', 'absent'), /introuvable/);
  assert.deepEqual(readdirSync(biblio), ['cire']);
});

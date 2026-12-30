import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dossier = mkdtempSync(join(tmpdir(), 'rude-noyau-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, lireProjet, ecrireProjet, cheminMedia, nouveauMedia, dureeProjet } = await import('../src/noyau/projet.ts');
const { erreursDe } = await import('../src/noyau/validation.ts');
const { avecVerrou } = await import('../src/noyau/verrou.ts');
const { lancer } = await import('../src/noyau/processus.ts');
const { choisirAtelier } = await import('../src/noyau/config.ts');

test('Atelier : le voisin passe avant le sous-module, un dossier vide est ignoré', () => {
  const [voisin, module] = [join(dossier, 'voisin'), join(dossier, 'module')];
  mkdirSync(voisin, { recursive: true });
  assert.equal(choisirAtelier([voisin, module]), module);
  mkdirSync(join(voisin, 'src/providers/drawthings'), { recursive: true });
  writeFileSync(join(voisin, 'src/providers/drawthings/client.ts'), '');
  assert.equal(choisirAtelier([voisin, module]), voisin);
});

test('un projet créé se relit à l’identique', () => {
  const p = creerProjet('essai', 'Essai', 'short');
  assert.deepEqual(lireProjet('essai'), p);
  assert.throws(() => creerProjet('essai', 'Encore', 'short'), /existe déjà/);
  assert.throws(() => creerProjet('../fuite', 'x', 'short'), /invalide/);
  assert.throws(() => creerProjet('autre', 'x', 'cinema'), /Format inconnu/);
});

test('la durée suit le dernier calque, sauf si elle est fixée', () => {
  const p = lireProjet('essai');
  p.calques.push({ id: 'a', type: 'texte', texte: 'Bonjour', debut: 1, duree: 2 });
  ecrireProjet(p);
  assert.equal(dureeProjet(lireProjet('essai')), 3);
  assert.equal(dureeProjet({ ...p, duree: 10 }), 10);
});

test('la validation rend toutes les erreurs et repère les fautes de frappe', () => {
  const p = lireProjet('essai');
  const erreurs = erreursDe({ ...p, calques: [
    { id: 'a', type: 'texte', text: 'x', debut: 0, duree: 1 },
    { id: 'a', type: 'image', source: 'i.png', debut: -1, duree: 1 },
    { id: 'b', type: 'hologramme', debut: 0, duree: 1 },
  ] });
  assert.equal(erreurs.length, 4);
  assert.match(erreurs[0]!, /champ inconnu « text »/);
  assert.match(erreurs.join('\n'), /id déjà utilisé/);
  assert.match(erreurs.join('\n'), /type inconnu/);
});

test('un média ne sort pas du projet et n’en écrase pas un autre', () => {
  assert.throws(() => cheminMedia('essai', '../../secret'), /hors du projet/);
  const a = nouveauMedia('essai', 'Été à la Mer !', 'png');
  assert.equal(a.relatif, 'medias/ete-a-la-mer.png');
  writeFileSync(a.chemin, '');
  assert.equal(nouveauMedia('essai', 'Été à la Mer !', 'png').relatif, 'medias/ete-a-la-mer-2.png');
});

test('le verrou sérialise, se libère après une erreur et reprend celui d’un mort', async () => {
  let ensemble = 0, max = 0;
  const travail = () => avecVerrou('t', async () => {
    max = Math.max(max, ++ensemble);
    await new Promise((r) => setTimeout(r, 30));
    ensemble--;
  }, { garderOllama: true, dossier });
  await Promise.all([travail(), travail(), travail()]);
  assert.equal(max, 1);
  await assert.rejects(avecVerrou('t', async () => { throw new Error('panne'); }, { garderOllama: true, dossier }), /panne/);
  assert.equal(existsSync(join(dossier, 'verrou.json')), false);
  writeFileSync(join(dossier, 'verrou.json'), JSON.stringify({ pid: 999999, tache: 'mort' }));
  assert.equal(await avecVerrou('t', async () => 'ok', { garderOllama: true, dossier }), 'ok');
});

test('un programme qui échoue rend son message', async () => {
  await assert.rejects(lancer('sh', ['-c', 'echo raison >&2; exit 3']), /code 3.*raison/s);
  await assert.rejects(lancer('programme-absent', []), /introuvable/);
  await assert.rejects(lancer('sleep', ['5'], { delaiMs: 50 }), /délai/);
});

test('des pixels à la place d’une fraction sont refusés', () => {
  const p = lireProjet('essai');
  const contour = (epaisseur: number) => erreursDe({ ...p, calques: [{ id: 'a', type: 'texte', texte: 'x', debut: 0, duree: 1, contour: { couleur: '#000', epaisseur } }] });
  assert.match(contour(4)[0]!, /epaisseur : nombre attendu.*au plus 0.5/);
  assert.deepEqual(contour(0.004), []);
});

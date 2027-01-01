// Plusieurs vrais processus se disputent le verrou : ordre d'arrivée, un seul propriétaire, morts ignorés.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as attendre } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const racine = mkdtempSync(join(tmpdir(), 'rude-verrou-'));
after(() => rmSync(racine, { recursive: true, force: true }));
const MODULE = pathToFileURL(join(import.meta.dirname, '../src/noyau/verrou.ts')).href;

/** Un demandeur : note son entrée et sa sortie dans un journal commun. Avec `libere`, il garde le verrou jusqu'au fichier « libere » du dossier. */
function demandeur(dossier: string, nom: string, duree = 120, libere = false): ChildProcess {
  const attente = libere
    ? `for (let i = 0; i < 1200 && !existsSync(${JSON.stringify(join(dossier, 'libere'))}); i++) await new Promise((r) => setTimeout(r, 25));`
    : `await new Promise((r) => setTimeout(r, ${duree}));`;
  const code = `
    import { appendFileSync, existsSync } from 'node:fs';
    import { avecVerrou } from ${JSON.stringify(MODULE)};
    const noter = (quoi) => appendFileSync(${JSON.stringify(join(dossier, 'journal'))}, quoi + ' ${nom}\\n');
    await avecVerrou('${nom}', async () => { noter('entre'); ${attente} noter('sort'); },
      { garderOllama: true, dossier: ${JSON.stringify(dossier)} });
  `;
  return spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, RUDE_SILENCE: '1' } });
}
const journal = (d: string) => (existsSync(join(d, 'journal')) ? readFileSync(join(d, 'journal'), 'utf8').trim().split('\n') : []);
const tickets = (d: string) => (existsSync(join(d, 'file')) ? readdirSync(join(d, 'file')) : []);
async function jusqua(condition: () => boolean) {
  for (let i = 0; i < 1200 && !condition(); i++) await attendre(25);
  assert.ok(condition(), 'délai dépassé');
}
const neuf = (nom: string) => { const d = join(racine, nom); mkdirSync(d); return d; };

test('les processus sont servis dans leur ordre d’arrivée, un seul à la fois', async () => {
  const d = neuf('ordre');
  const premier = demandeur(d, 'p0', 0, true);
  await jusqua(() => journal(d).length === 1);
  const noms = ['p1', 'p2', 'p3', 'p4', 'p5'];
  const autres: ChildProcess[] = [];
  for (const [i, nom] of noms.entries()) {
    autres.push(demandeur(d, nom));
    await jusqua(() => tickets(d).length === i + 1); // il est arrivé : le suivant peut partir
  }
  writeFileSync(join(d, 'libere'), ''); // les cinq tickets sont posés : p0 peut rendre le verrou
  await Promise.all([premier, ...autres].map((p) => once(p, 'close')));
  assert.deepEqual(journal(d), ['p0', ...noms].flatMap((n) => [`entre ${n}`, `sort ${n}`]));
  assert.deepEqual(tickets(d), []);
  assert.equal(existsSync(join(d, 'verrou.json')), false);
});

test('un demandeur tué dans la file ou avec le verrou ne bloque personne ; interrompu, il rend son ticket', async () => {
  const d = neuf('morts');
  const tenant = demandeur(d, 'tenant', 60_000);
  await jusqua(() => journal(d).length === 1);
  const tue = demandeur(d, 'tue');
  await jusqua(() => tickets(d).length === 1);
  const interrompu = demandeur(d, 'interrompu');
  await jusqua(() => tickets(d).length === 2);
  const suivant = demandeur(d, 'suivant');
  await jusqua(() => tickets(d).length === 3);
  interrompu.kill('SIGINT');
  const [code] = await once(interrompu, 'close');
  assert.equal(code, 130);
  assert.equal(tickets(d).length, 2);
  tue.kill('SIGKILL'); // son ticket reste : il doit être ignoré
  await once(tue, 'close');
  tenant.kill('SIGKILL'); // meurt avec le verrou
  await once(suivant, 'close');
  assert.deepEqual(journal(d), ['entre tenant', 'entre suivant', 'sort suivant']);
  assert.deepEqual(tickets(d), []);
});

test('douze processus lâchés ensemble sur le verrou d’un mort : jamais deux propriétaires', async () => {
  const d = neuf('meute');
  writeFileSync(join(d, 'verrou.json'), JSON.stringify({ pid: 999999, tache: 'mort' }));
  const tous = Array.from({ length: 12 }, (_, i) => demandeur(d, `m${i}`, 30));
  await Promise.all(tous.map((p) => once(p, 'close')));
  const lignes = journal(d);
  assert.equal(lignes.length, 24);
  for (let i = 0; i < lignes.length; i += 2) assert.equal(lignes[i + 1], lignes[i]!.replace('entre', 'sort'));
});

/** Lance un demandeur et attend qu'il ait fini : un blocage fait échouer le test au lieu de le pendre. */
async function servi(d: string, nom: string) {
  const p = demandeur(d, nom, 20);
  const garde = setTimeout(() => p.kill('SIGKILL'), 8000);
  const [code] = await once(p, 'close');
  clearTimeout(garde);
  assert.equal(code, 0, `${nom} est resté bloqué`);
}
const vieillir = (f: string) => utimesSync(f, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));

test('un ticket sans signe de vie, au pid repris par un autre programme, est retiré', async () => {
  const d = neuf('ticket-perime');
  mkdirSync(join(d, 'file'));
  const fantome = join(d, 'file', `000000000000001-${process.pid}-000000`); // ce test est bien vivant
  writeFileSync(fantome, '');
  vieillir(fantome);
  await servi(d, 'a');
  assert.deepEqual(tickets(d), []);
});

test('un demandeur vivant dont le ticket disparaît (veille) le repose et passe une seule fois, après le propriétaire', async () => {
  const d = neuf('veille');
  const tenant = demandeur(d, 'tenant', 0, true);
  await jusqua(() => journal(d).length === 1);
  const attend = demandeur(d, 'attend', 20);
  await jusqua(() => tickets(d).length === 1);
  const [ticket] = tickets(d);
  rmSync(join(d, 'file', ticket!));
  await jusqua(() => tickets(d).includes(ticket!));
  writeFileSync(join(d, 'libere'), '');
  await Promise.all([tenant, attend].map((p) => once(p, 'close')));
  assert.deepEqual(journal(d), ['entre tenant', 'sort tenant', 'entre attend', 'sort attend']);
});

test('verrou d’un pid repris : l’heure de démarrage le démasque ; l’ancien format reste respecté', async () => {
  const d = neuf('pid-repris');
  writeFileSync(join(d, 'verrou.json'), JSON.stringify({ pid: process.pid, tache: 'fantôme', depart: 'Thu Jan  1 00:00:00 1970' }));
  await servi(d, 'a');
  writeFileSync(join(d, 'verrou.json'), JSON.stringify({ pid: process.pid, tache: 'ancien' }));
  const b = demandeur(d, 'b', 20);
  await jusqua(() => tickets(d).length === 1);
  await attendre(900);
  assert.equal(journal(d).length, 2, 'b attend toujours');
  rmSync(join(d, 'verrou.json'));
  await once(b, 'close');
  assert.equal(journal(d).length, 4);
});

test('verrou vide ou tronqué : attendu dix secondes, puis repris', async () => {
  for (const [i, contenu] of ['', '{"pid":12', '{}'].entries()) {
    const d = neuf(`illisible${i}`);
    writeFileSync(join(d, 'verrou.json'), contenu);
    vieillir(join(d, 'verrou.json'));
    await servi(d, 'a');
  }
  const d = neuf('illisible-recent');
  writeFileSync(join(d, 'verrou.json'), ''); // peut-être en cours d'écriture : on patiente
  const p = demandeur(d, 'a', 20);
  await jusqua(() => tickets(d).length === 1);
  await attendre(900);
  assert.deepEqual(journal(d), []);
  p.kill('SIGKILL');
  await once(p, 'close');
});

test('l’attente dit la tâche, son âge et les demandes devant, à intervalle réglé ; l’erreur de délai aussi', async () => {
  const d = neuf('annonce');
  writeFileSync(join(d, 'verrou.json'), JSON.stringify({ pid: process.pid, tache: 'effet confettis', depuis: Date.now() - 125_000 }));
  mkdirSync(join(d, 'file'));
  writeFileSync(join(d, 'file', `000000000000001-${process.pid}-000000`), ''); // une demande arrivée avant
  const code = `
    import { avecVerrou } from ${JSON.stringify(MODULE)};
    try { await avecVerrou('moi', async () => {}, { garderOllama: true, dossier: ${JSON.stringify(d)}, attenteMaxMs: 1600, annonceMs: 900 }); }
    catch (e) { console.error(e.message); }
  `;
  const env = { ...process.env };
  delete env.RUDE_SILENCE;
  const p = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'ignore', 'pipe'], env });
  let sortie = '';
  p.stderr!.setEncoding('utf8').on('data', (x: string) => (sortie += x));
  await once(p, 'close');
  const [un, deux, erreur, ...reste] = sortie.trim().split('\n');
  const attendu = /effet confettis, en cours depuis 2 min 0\d s ; 1 demande devant$/;
  assert.deepEqual(reste, [], sortie); // six tours d'attente, deux annonces
  for (const ligne of [un, deux]) { assert.match(ligne!, /^· en attente : /); assert.match(ligne!, attendu); }
  assert.match(erreur!, /^Une autre génération occupe la machine : /);
  assert.match(erreur!, attendu);
});

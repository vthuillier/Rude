import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { loadImage, createCanvas } from '@napi-rs/canvas';

const dossier = mkdtempSync(join(tmpdir(), 'rude-effet-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { effet, effetInstalle, preparerEffet } = await import('../src/generation/effet.ts');
const { creerProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { sonder } = await import('../src/noyau/processus.ts');

// Rendu réel : il faut un Mac avec three.js et webgpu installés.
const sansGpu = effetInstalle() && process.platform === 'darwin' ? false : 'three.js ou GPU absent';
const petit = { largeur: 180, hauteur: 320, ips: 10 };

creerProjet('e', 'e', 'short');
const ecrire = (nom: string, code: string) => writeFileSync(join(dossierDe('e'), nom), code);
/** Un carré blanc qui avance avec `temps`, centré sur le quart gauche à t = 0. */
ecrire('carre.mjs', `import * as THREE from 'three/webgpu';
import { positionLocal, vec3 } from 'three/tsl';
export function creer({ temps, largeur, hauteur }) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(90, largeur / hauteur, 0.1, 10);
  camera.position.z = 1;
  const m = new THREE.MeshBasicNodeMaterial({ color: '#ffffff' });
  m.positionNode = positionLocal.add(vec3(temps.mul(0.5).sub(0.28), 0, 0));
  const o = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), m);
  o.frustumCulled = false;
  scene.add(o);
  return { scene, camera, fond: '#0000ff' };
}`);

test('les demandes impossibles sont refusées avant tout calcul', () => {
  const base = { script: 'carre.mjs', duree: 1 };
  assert.throws(() => preparerEffet('e', { ...base, duree: 0 }), /Durée invalide/);
  assert.throws(() => preparerEffet('e', { ...base, largeur: 101 }), /largeur invalide/);
  assert.throws(() => preparerEffet('e', { ...base, script: 'absent.mjs' }), /Script introuvable/);
  assert.throws(() => preparerEffet('e', { ...base, son: 'rien' }), /Aucune piste « rien »/);
  assert.throws(() => preparerEffet('e', { ...base, debut: 2 }), /--debut/);
  assert.throws(() => preparerEffet('e', { ...base, instants: [3] }), /Instants invalides/);
  assert.equal(preparerEffet('e', { ...base, ips: 10 }).images, 10);
});

async function pixels(fichier: string) {
  const i = await loadImage(fichier);
  const x = createCanvas(i.width, i.height).getContext('2d');
  x.drawImage(i, 0, 0);
  const { data } = x.getImageData(0, 0, i.width, i.height);
  return (px: number, py: number) => [...data.slice((py * i.width + px) * 4, (py * i.width + px) * 4 + 3)];
}

test('le temps imposé fait avancer la scène, sur un fond uni', { skip: sansGpu }, async () => {
  const lire = async (t: number) => pixels((await effet('e', { ...petit, script: 'carre.mjs', duree: 2, instants: [t] }) as { fichier: string }).fichier);
  const avant = await lire(0), apres = await lire(1);
  // La courbe de tons adoucit les couleurs extrêmes : on distingue le carré du fond par son rouge.
  const blanc = (c: number[]) => c[0]! > 200;
  assert.deepEqual([avant(45, 160), avant(125, 160)].map(blanc), [true, false]);
  assert.deepEqual([apres(45, 160), apres(125, 160)].map(blanc), [false, true]);
});

test('une vidéo transparente garde sa transparence, avec sa fiche', { skip: sansGpu }, async () => {
  const m = await effet('e', { ...petit, script: 'carre.mjs', duree: 1, transparent: true, fichier: 'habillage' }) as { source: string; chemin: string };
  assert.equal(m.source, 'medias/habillage.mov');
  const { video, duree } = await sonder(m.chemin);
  assert.deepEqual([video?.alpha, video?.largeur, duree], [true, 180, 1]);
  assert.match(readFileSync(`${m.chemin}.json`, 'utf8'), /three\.js/);
});

test('image figée, module fautif et shader invalide : erreur claire, aucun fichier laissé', { skip: sansGpu }, async () => {
  const corps = (mat: string) => `import * as THREE from 'three/webgpu'; import { wgslFn } from 'three/tsl';
    export function creer() { const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(); camera.position.z = 2;
    const m = new THREE.MeshBasicNodeMaterial(); ${mat} scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m)); return { scene, camera }; }`;
  ecrire('fige.mjs', corps(''));
  ecrire('faux.mjs', 'export const rien = 1;');
  ecrire('shader.mjs', corps("m.colorNode = wgslFn('fn f() -> vec3f { return inconnu; }')();"));
  const demander = (script: string) => effet('e', { ...petit, script, duree: 0.5, fichier: 'rate' });
  await assert.rejects(demander('fige.mjs'), /identiques/);
  await assert.rejects(demander('faux.mjs'), /creer\(contexte\)/);
  await assert.rejects(demander('shader.mjs'), /inconnu/);
  assert.deepEqual(readdirSync(join(dossierDe('e'), 'medias')).filter((f) => f.startsWith('rate')), []);
});

test('l’exemple de particules se rend, et une image ne dépend pas des précédentes', { skip: sansGpu }, async () => {
  copyFileSync(resolve(import.meta.dirname, '../exemples/particules.mjs'), join(dossierDe('e'), 'particules.mjs'));
  const demande = { ...petit, script: 'particules.mjs', duree: 4, parametres: { mot: 'OK', eclat: 0.5, assemble: 1.5, nombre: 20_000 } };
  const lire = async (instants: number[], fichier: string) => pixels((await effet('e', { ...demande, instants, fichier }) as { fichier: string }).fichier);
  const seule = await lire([3], 'seule'), suivie = await lire([1, 0, 3], 'suivie');
  assert.ok(existsSync(join(dossierDe('e'), 'rendus/effet-seule.png')));
  let ecart = 0, somme = 0;
  for (let y = 0; y < 320; y += 3) for (let x = 0; x < 180; x += 3) {
    const a = seule(x, y), b = suivie(360 + x, y);
    a.forEach((v, k) => { ecart = Math.max(ecart, Math.abs(v - b[k]!)); somme += v; });
  }
  assert.ok(ecart <= 2, `écart ${ecart}`);
  assert.ok(somme > 0);
});

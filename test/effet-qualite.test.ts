// Flou de mouvement par sous-images et ombres de contact de `rude effet` : rendus réels, lus au pixel.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const dossier = mkdtempSync(join(tmpdir(), 'rude-effet-qualite-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { effet, effetInstalle, preparerEffet } = await import('../src/generation/effet.ts');
const { creerProjet, dossierDe } = await import('../src/noyau/projet.ts');
const sansGpu = effetInstalle() && process.platform === 'darwin' ? false : 'three.js ou GPU absent';
const petit = { largeur: 200, hauteur: 200, ips: 10, duree: 2 };

creerProjet('q', 'q', 'carre');
const ecrire = (nom: string, code: string) => writeFileSync(join(dossierDe('q'), nom), code);
/** Carré blanc en haut à gauche ; avec `vitesse`, il file vers la droite. Coins de couleurs : un retournement se verrait. */
ecrire('file.mjs', `import * as THREE from 'three/webgpu';
import { positionLocal, vec3 } from 'three/tsl';
export function creer({ temps, parametres }) {
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 1;
  const carre = (couleur, x, y, c = 0.4) => { const m = new THREE.MeshBasicNodeMaterial({ color: couleur });
    const o = new THREE.Mesh(new THREE.PlaneGeometry(c, c), m); o.position.set(x, y, 0); o.frustumCulled = false; scene.add(o); return m; };
  const blanc = carre('#ffffff', -0.5, 0.3);
  blanc.positionNode = positionLocal.add(vec3(temps.mul(parametres.vitesse ?? 0), 0, 0));
  carre('#c02010', 0.6, -0.6);
  return { scene, camera, fond: '#203040' };
}`);

async function pixels(fichier: string) {
  const i = await loadImage(fichier);
  const x = createCanvas(i.width, i.height).getContext('2d');
  x.drawImage(i, 0, 0);
  return { data: x.getImageData(0, 0, i.width, i.height).data, l: i.width };
}
const rouge = (p: { data: Uint8ClampedArray; l: number }, x: number, y: number) => p.data[(y * p.l + x) * 4]!;
const apercu = async (script: string, o: Record<string, unknown> = {}) =>
  pixels((await effet('q', { ...petit, script, instants: [0], ...o }) as { fichier: string }).fichier);
const ecartMax = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i]!)), 0);

test('nombre de sous-images hors limites refusé', () => {
  for (const echantillons of [0, 65, 2.5]) assert.throws(() => preparerEffet('q', { ...petit, script: 'file.mjs', echantillons }), /Échantillons invalides/);
  assert.equal(preparerEffet('q', { ...petit, script: 'file.mjs' }).echantillons, undefined);
});

test('scène immobile : les sous-images ne changent rien, ni les couleurs ni le sens de l’image', { skip: sansGpu }, async () => {
  for (const transparent of [false, true]) {
    const net = await apercu('file.mjs', { transparent }), moyen = await apercu('file.mjs', { transparent, echantillons: 16 });
    assert.ok(ecartMax(net.data, moyen.data) <= 2, `écart ${ecartMax(net.data, moyen.data)}, transparent : ${transparent}`);
    assert.ok(rouge(net, 50, 70) > 200);
  }
});

test('un objet rapide laisse une traînée en dégradé, sur la durée d’un obturateur à 180°', { skip: sansGpu }, async () => {
  // 4 unités par seconde, soit 40 pixels par image : la traînée en couvre la moitié.
  const parametres = { vitesse: 4 };
  const net = await apercu('file.mjs', { parametres }), flou = await apercu('file.mjs', { parametres, echantillons: 32 });
  const ligne = (p: typeof net) => Array.from({ length: 80 }, (_, i) => rouge(p, 20 + i, 70));
  const entre = (v: number) => v > 60 && v < 225;
  assert.ok(ligne(net).filter(entre).length <= 2, `bord net : ${ligne(net).filter(entre).length}`);
  assert.ok(ligne(flou).filter(entre).length >= 20, `traînée : ${ligne(flou).filter(entre).length}`);
  assert.ok(rouge(flou, 58, 70) > 230, 'le cœur reste plein');
});

/** Deux blocs invisibles vus de dessus : seul celui qui a `castShadow` marque le sol, à sa place. */
ecrire('sol.mjs', `import * as THREE from 'three/webgpu';
export function creer({ ombreContact, parametres }) {
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-2, 2, 2, -2, 0.1, 20);
  camera.position.set(0, 8, 0); camera.up.set(0, 0, -1); camera.lookAt(0, 0, 0);
  scene.add(ombreContact({ taille: 4, hauteur: 1, force: 0.9, flou: 0.02 }));
  const bloc = (x, z, ombre) => { const o = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.4, 0.8), new THREE.MeshBasicNodeMaterial({ colorWrite: false, depthWrite: false }));
    o.position.set(x, parametres.y ?? 0.2, z); o.castShadow = ombre; scene.add(o); };
  bloc(1, 0.8, true);
  bloc(-1, -0.8, false);
  return { scene, camera, fond: '#ffffff' };
}`);

test('ombre de contact : sous l’objet seulement, et elle s’efface quand il s’élève', { skip: sansGpu }, async () => {
  // Image de 4 unités : x vers la droite, z vers le bas.
  const au = (p: Awaited<ReturnType<typeof apercu>>, x: number, z: number) => rouge(p, Math.round(100 + x * 50), Math.round(100 + z * 50));
  const pose = await apercu('sol.mjs'), haut = await apercu('sol.mjs', { parametres: { y: 0.8 } });
  const clair = au(pose, -1.8, 1.8);
  assert.ok(clair > 230, `sol nu ${clair}`);
  assert.ok(au(pose, 1, 0.8) < 110, `sous le bloc ${au(pose, 1, 0.8)}`);
  for (const [x, z] of [[-1, 0.8], [1, -0.8], [-1, -0.8]] as const) assert.equal(au(pose, x, z), clair, `rien en ${x}, ${z}`);
  const bord = au(pose, 1.4, 0.8);
  assert.ok(bord > au(pose, 1, 0.8) + 20 && bord < clair - 20, `bord doux ${bord}`);
  assert.ok(au(haut, 1, 0.8) > au(pose, 1, 0.8) + 60, `élevé ${au(haut, 1, 0.8)}`);
});

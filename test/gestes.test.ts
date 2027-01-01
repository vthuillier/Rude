import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

const racine = mkdtempSync(join(tmpdir(), 'rude-test-gestes-'));
process.env.RUDE_PROJETS = racine;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(racine, { recursive: true, force: true }));

const { lireConfig, RACINE } = await import('../src/noyau/config.ts');
const { ffmpeg, lancer } = await import('../src/noyau/processus.ts');
const { creerProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { articuler, preparerScene, scene3d, verifierSquelette } = await import('../src/generation/trois_d.ts');
const { calculerGestes } = await import('../src/generation/gestes.ts');

creerProjet('essai', 'Essai', 'carre');
const dossier = dossierDe('essai');
const module = (nom: string, code: string) => { writeFileSync(join(dossier, nom), code); return nom; };

describe('squelette', () => {
  const os = { tronc: { de: [0, 0, 0], a: [0, 0, 1] }, bras: { de: [0.3, 0, 0.9], a: [0.3, 0, 0.5], parent: 'tronc' } };
  test('accepté', () => {
    verifierSquelette({ os });
    verifierSquelette({ os, membres: [{ os: ['bras'], rayon: 0.1 }] });
  });
  test('refusé avant tout calcul', () => {
    const refus = (s: unknown, motif: RegExp) => assert.throws(() => verifierSquelette(s), motif);
    refus(null, /absent/);
    refus({ os: {} }, /vide/);
    refus({ os: { a: { de: [0, 0], a: [0, 0, 1] } } }, /trois nombres/);
    refus({ os: { a: { de: [0, 0, 0], a: [0, 0, 0] } } }, /longueur nulle/);
    refus({ os: { ...os, x: { de: [0, 0, 0], a: [0, 0, 1], parent: 'absent' } } }, /parent inconnu/);
    refus({ os: { a: { de: [0, 0, 0], a: [0, 0, 1], parent: 'b' }, b: { de: [0, 0, 0], a: [0, 0, 1], parent: 'a' } } }, /tournent en rond/);
    refus({ os: { ...os, x: { de: [0, 0, 0], a: [0, 0, 1] } } }, /un seul os sans parent/);
    refus({ os, membres: [{ os: ['bras'], rayon: 0 }] }, /rayon/);
    refus({ os, membres: [{ os: ['absent'], rayon: 0.1 }] }, /os inconnu/);
    refus({ os, membres: [{ os: ['tronc'], rayon: 0.1 }] }, /tenir au corps/);
    refus({ os, membres: [{ os: ['bras'], rayon: 0.1 }, { os: ['bras'], rayon: 0.1 }] }, /deux membres/);
  });
});

describe('gestes', () => {
  test('une pose par image, avec le temps et les paramètres', async () => {
    const gestes = module('a.mjs', "export const ancres = ['pied'];\nexport const pose = ({ t, p, duree, parametres }) => ({ tete: { x: t * parametres.v, y: p, dz: duree } });\n");
    const g = await calculerGestes('essai', { gestes, parametres: { v: 10 } }, 3, 10);
    assert.deepEqual(g, { ancres: ['pied'], appuis: [['pied'], ['pied'], ['pied']], poses: [0, 1, 2].map((i) => ({ tete: { x: (i / 10) * 10, y: i / 2, dz: 0.3 } })) });
  });
  test('erreurs lisibles', async () => {
    const refus = (code: string, motif: RegExp, nom: string) => assert.rejects(calculerGestes('essai', { gestes: module(nom, code) }, 2, 10), motif);
    await refus('export const x = 1;\n', /exporter une fonction/, 'b.mjs');
    await refus('export const pose = () => ({ tete: { x: NaN } });\n', /tete\.x = NaN/, 'c.mjs');
    await refus('export const pose = () => ({ tete: { angle: 3 } });\n', /tete\.angle/, 'd.mjs');
    await assert.rejects(calculerGestes('essai', { gestes: 'absent.mjs' }, 2, 10), /introuvables/);
    await assert.rejects(calculerGestes('essai', { gestes: 'a.mjs', debut: 1 }, 2, 10), /--son/);
    await assert.rejects(calculerGestes('essai', { gestes: 'a.mjs', son: 'absente' }, 2, 10), /Aucune piste/);
  });
  test('options de scene3d', () => {
    writeFileSync(join(dossier, 'medias/vide.glb'), '');
    const s = (d: object) => preparerScene('essai', { duree: 1, ...d });
    assert.equal(s({ glb: 'medias/vide.glb', gestes: 'a.mjs' }).mouvement, 'fixe');
    assert.throws(() => s({ texte: 'a', gestes: 'a.mjs' }), /modèle articulé/);
    assert.throws(() => s({ glb: 'medias/vide.glb', son: 'x' }), /--gestes/);
    assert.throws(() => s({ texte: 'a', instants: [2] }), /Instants/);
  });
});

const python = join(RACINE, 'python/trois_d/.venv/bin/python');
describe('articuler', { skip: (!existsSync(lireConfig().blender) || !existsSync(python)) && 'Blender ou python/trois_d absent' }, () => {
  test('un bras soudé au corps se détache, se lève, et le corps ne bouge pas', async () => {
    // Un tronc et un bras fondus dans une seule surface, comme les donne la 3D générée ; le .glb a l'axe y vers le haut.
    await lancer(python, ['-I', '-c', `
import sys, numpy as np, trimesh
from skimage.measure import marching_cubes
pas = .02
x, y, z = np.meshgrid(*[np.arange(a, b, pas) for a, b in ((-.5, .7), (-.4, .4), (-.1, 1.3))], indexing='ij')
def capsule(ax, z0, z1, r): return np.sqrt((x - ax) ** 2 + y ** 2 + (z - np.clip(z, z0, z1)) ** 2) - r
v, f, _, _ = marching_cubes(np.minimum(capsule(0, .3, .9, .28), capsule(.35, .5, .85, .1)), 0, spacing=(pas,) * 3)
v += (-.5, -.4, -.1)
trimesh.Trimesh(v[:, [0, 2, 1]] * (1, 1, -1), f, visual=trimesh.visual.TextureVisuals(uv=np.zeros((len(v), 2)))).export(sys.argv[1])
`, join(dossier, 'medias/bonhomme.glb')]);
    writeFileSync(join(dossier, 'squelette.json'), JSON.stringify({
      os: { tronc: { de: [0, 0, 0.1], a: [0, 0, 1.1] }, bras: { de: [0.35, 0, 0.85], a: [0.35, 0, 0.42], parent: 'tronc' } },
      membres: [{ os: ['bras'], rayon: 0.1 }],
    }));
    const vues = await articuler('essai', { glb: 'medias/bonhomme.glb' });
    assert.ok('fichier' in vues && existsSync(vues.fichier));
    const m = await articuler('essai', { glb: 'medias/bonhomme.glb', squelette: 'squelette.json' });
    assert.ok('source' in m);
    if (!('source' in m)) return;
    const gestes = module('leve.mjs', 'export const pose = ({ p }) => ({ bras: { y: -90 * p } });\n');
    const scene = { glb: m.source, gestes, duree: 0.2, ips: 10, largeur: 320, hauteur: 320, qualite: 'rapide' as const, transparent: true };
    const video = await scene3d('essai', scene);
    const plein = async (image: number) => {
      const { sortie } = await ffmpeg(['-i', video.chemin, '-vf', `select=eq(n\\,${image})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
      return Array.from({ length: 320 }, (_, x) => Array.from({ length: 320 }, (_, y) => sortie[(y * 320 + x) * 4 + 3]!).filter((a) => a > 128).length);
    };
    const [repos, leve] = [await plein(0), await plein(1)];
    const bords = (c: number[]) => [c.findIndex((n) => n > 0), c.findLastIndex((n) => n > 0)] as const;
    assert.ok(Math.abs(bords(repos)[0] - bords(leve)[0]) <= 1, 'le tronc ne bouge pas');
    assert.ok(bords(leve)[1] > bords(repos)[1] + 25, `bras tendu sur le côté : ${bords(repos)[1]} puis ${bords(leve)[1]}`);
    await assert.rejects(articuler('essai', { glb: m.source, squelette: 'squelette.json' }), /déjà un squelette/);
    module('inconnu.mjs', 'export const pose = () => ({ aile: { x: 1 } });\n');
    await assert.rejects(scene3d('essai', { ...scene, gestes: 'inconnu.mjs' }), /Os inconnus : aile/);
  });
});

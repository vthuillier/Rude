// Personnages : pieds qui ne glissent pas, enchaînements, mains visées, clignements et bouche.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

const racine = mkdtempSync(join(tmpdir(), 'rude-test-personnages-'));
process.env.RUDE_PROJETS = racine;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(racine, { recursive: true, force: true }));

const { lireConfig, RACINE } = await import('../src/noyau/config.ts');
const { ffmpeg, lancer } = await import('../src/noyau/processus.ts');
const { creerProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { calculerGestes, lireOs, lireSuite, mesurerCorps } = await import('../src/generation/gestes.ts');
const { articulationBouche, calculerVisage, clignement, verifierVisage } = await import('../src/generation/visage.ts');
const { articuler, preparerScene, scene3d } = await import('../src/generation/trois_d.ts');

creerProjet('p', 'Personnages', 'carre');
const dossier = dossierDe('p');
const NOMS = ['marcher', 'courir', 'sauter', 'accroupir', 'applaudir', 'hausser', 'reflechir', 'repondre', 'attendre', 'saluer', 'pointer'];
for (const n of NOMS) copyFileSync(join(RACINE, `exemples/geste-${n}.mjs`), join(dossier, `geste-${n}.mjs`));
const gestes = (fichiers: string, secondes: number, parametres: Record<string, unknown> = {}, glb?: string) =>
  calculerGestes('p', { gestes: fichiers, parametres, ...(glb ? { glb } : {}) }, secondes * 30, 30);
type G = Awaited<ReturnType<typeof gestes>>;

/** Plus grand déplacement d'un pied au sol entre le moment où il se pose et celui où il repart. */
function glissement(g: G): number {
  let pire = 0;
  for (const n of ['pied.G', 'pied.D']) {
    let pose: [number, number] | undefined;
    g.poses.forEach((p, i) => {
      if (!g.appuis[i]!.includes(n)) { pose = undefined; return; }
      const [ax, ay] = g.avance?.[i] ?? [0, 0];
      const monde: [number, number] = [(p[n]?.dx ?? 0) + ax, (p[n]?.dy ?? 0) + ay];
      pose ??= monde;
      pire = Math.max(pire, Math.hypot(monde[0] - pose[0], monde[1] - pose[1]));
    });
  }
  return pire;
}

describe('pieds', () => {
  for (const n of ['marcher', 'courir']) {
    test(`${n} : le pied posé ne bouge pas, le corps avance vers son visage`, async () => {
      const g = await gestes(`geste-${n}.mjs`, 3);
      assert.ok(glissement(g) < 1e-9, `glissement ${glissement(g)}`);
      assert.ok(g.avance!.at(-1)![1] < -1, `avance ${g.avance!.at(-1)}`);
      // Sans déduire l'avance, le même pied traînerait d'autant.
      assert.ok(glissement({ ...g, avance: g.avance!.map(([x]) => [x, 0]) }) > 0.2);
      const surPlace = await gestes(`geste-${n}.mjs`, 3, { surPlace: true });
      assert.ok(Math.abs(surPlace.avance!.at(-1)![1]) < 1e-9);
    });
  }

  test('courir a un temps en l’air, pendant lequel le corps garde son élan', async () => {
    const g = await gestes('geste-courir.mjs', 2);
    const vols = g.appuis.flatMap((a, i) => (a.length || i < 10 ? [] : [i]));
    assert.ok(vols.length > 8, `${vols.length} images en l’air`);
    for (const i of vols) assert.ok(g.avance![i]![1] < g.avance![i - 1]![1]);
  });

  test('un grand fait de plus grands pas qu’un petit', async () => {
    const corps = mesurerCorps();
    assert.ok(Math.abs(corps.jambe - 0.47) < 0.02);
    const g = await gestes('geste-marcher.mjs', 2);
    assert.ok(Math.abs(g.avance!.at(-1)![1]) > corps.jambe);
  });
});

describe('enchaînement', () => {
  test('heures lues et refusées', () => {
    assert.deepEqual(lireSuite('a.mjs, b.mjs@2.5'), [{ fichier: 'a.mjs', debut: 0 }, { fichier: 'b.mjs', debut: 2.5 }]);
    for (const [s, motif] of [['a.mjs,b.mjs', /pas d’heure/], ['a.mjs@1', /invalide/], ['a.mjs,b.mjs@2,c.mjs@1', /invalide/]] as const) assert.throws(() => lireSuite(s), motif);
  });

  test('de la marche au salut : ni saut d’une image à l’autre, ni pied qui traîne', async () => {
    const g = await gestes('geste-marcher.mjs,geste-saluer.mjs@1.6', 4);
    assert.ok(glissement(g) < 1e-9, `glissement ${glissement(g)}`);
    for (let i = 1; i < g.poses.length; i++) {
      for (const [os, p] of Object.entries(g.poses[i]!)) {
        for (const [cle, v] of Object.entries(p)) {
          const saut = Math.abs(v - (g.poses[i - 1]![os]?.[cle as 'x'] ?? 0));
          assert.ok(saut < (cle.startsWith('d') ? 0.08 : 18), `${os}.${cle} saute de ${saut} à l’image ${i}`);
        }
      }
    }
    // Le salut commence à son entrée ; le corps s'est arrêté.
    assert.ok(g.poses[Math.round(2.8 * 30)]!['bras.G']!.y! < -70);
    assert.deepEqual(g.avance!.at(-1), g.avance![Math.round(2.3 * 30)]);
  });
});

describe('mains visées', () => {
  test('les angles rendus amènent le poignet sur la cible', () => {
    const corps = mesurerCorps();
    const [s, e, m] = ['bras.G', 'avantbras.G', 'main.G'].map((n) => corps.os[n]!);
    const cible: [number, number, number] = [0.03, -0.25, 1.1];
    const { bras, avantbras } = corps.viser('G', cible);
    // Même composition que blender/scene.py : x, puis y, puis z, autour des axes au repos, en plus du parent.
    const tourner = (g: { x?: number; y?: number; z?: number }, [x, y, z]: number[]) => {
      const [a, b, c] = [g.x!, g.y!, g.z!].map((d) => (d * Math.PI) / 180) as [number, number, number];
      [y, z] = [y! * Math.cos(a) - z! * Math.sin(a), y! * Math.sin(a) + z! * Math.cos(a)];
      [x, z] = [x! * Math.cos(b) + z * Math.sin(b), -x! * Math.sin(b) + z * Math.cos(b)];
      [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
      return [x, y, z!];
    };
    const d = (p: number[], q: number[]) => p.map((v, i) => v - q[i]!);
    const poignet = tourner(bras, d(e!, s!).map((v, i) => v + tourner(avantbras, d(m!, e!))[i]!)).map((v, i) => v + s![i]!);
    assert.ok(Math.hypot(...d(poignet, cible)) < 1e-6, `${poignet}`);
  });

  test('applaudir : les poignets se rapprochent au claquement, puis s’écartent', async () => {
    const g = await gestes('geste-applaudir.mjs', 3);
    const angle = (s: number) => g.poses[Math.round(s * 30)]!['bras.G']!;
    const T = 1 / 3.2;
    assert.notEqual(angle(0.2 + 3 * T).z!.toFixed(1), angle(0.2 + 3.6 * T).z!.toFixed(1));
  });

  test('les gestes prêts : os connus, instants indépendants', async () => {
    for (const n of NOMS) {
      const g = await gestes(`geste-${n}.mjs`, 3);
      for (const p of g.poses) for (const os of Object.keys(p)) assert.match(os, /^(bassin|dos|torse|tete|(bras|avantbras|main|pied)\.[GD])$/, `${n} : ${os}`);
      assert.deepEqual(g.poses, (await gestes(`geste-${n}.mjs`, 3)).poses);
    }
  });
});

describe('visage', () => {
  test('clignements : brefs, toutes les quelques secondes, les mêmes à chaque fois', () => {
    const f = Array.from({ length: 30 * 20 }, (_, i) => clignement(i / 30));
    const debuts = f.filter((v, i) => v > 0.5 && !(f[i - 1]! > 0.5)).length;
    assert.ok(debuts >= 5 && debuts <= 14, `${debuts} clignements en 20 s`);
    assert.ok(f.filter((v) => v > 0).length < f.length * 0.1);
    assert.equal(Math.max(...f), 1);
    assert.equal(clignement(7.3), clignement(7.3));
  });

  test('bouche : fermée dans le silence, ouverte avec la voix, resserrée sur « ou »', () => {
    // 1 s de silence, puis 1 s de son.
    const son = Float32Array.from({ length: 16000 }, (_, i) => (i < 8000 ? 0 : 0.4 * Math.sin(i / 3)));
    const b = articulationBouche(son, 8000, [{ texte: 'ouh', debut: 1, fin: 1.6 }], 0, 60, 30);
    assert.ok(b.ouverture.slice(0, 29).every((v) => v === 0));
    assert.ok(b.ouverture[36]! > 0.8);
    assert.ok(b.largeur[36]! < 0.75);
    // Hors des mots de la fiche, la bouche se referme même s'il reste du bruit.
    assert.ok(b.ouverture[59]! < 0.05, `${b.ouverture[59]}`);
  });

  test('refus avant tout calcul', async () => {
    assert.throws(() => verifierVisage({}), /ni « yeux »/);
    assert.throws(() => verifierVisage({ bouche: { x: 0, z: 1, rx: 0, rz: 1 } }), /positifs/);
    assert.throws(() => verifierVisage({ yeux: [{ x: 0, z: 1, rx: 1, rz: 1 }], peau: 'rose' }), /rrggbb/);
    await assert.rejects(calculerVisage('p', { visage: 'absent.json' }, 2, 10), /introuvable/);
    writeFileSync(join(dossier, 'yeux.json'), JSON.stringify({ yeux: [{ x: 0, z: 1, rx: 1, rz: 1 }] }));
    await assert.rejects(calculerVisage('p', { visage: 'yeux.json', voix: 'a.wav' }, 2, 10), /bouche/);
    writeFileSync(join(dossier, 'medias/vide.glb'), '');
    assert.throws(() => preparerScene('p', { glb: 'medias/vide.glb', duree: 1, voix: 'a.wav' }), /--visage/);
    assert.throws(() => preparerScene('p', { texte: 'a', duree: 1, visage: 'yeux.json' }), /demande un modèle/);
  });
});

/** Points d'un .glb articulé (repère de Blender) et la part qu'y prend un os. */
function peau(chemin: string, os: string): { points: number[][]; parts: number[] } {
  const b = readFileSync(chemin), long = b.readUInt32LE(12);
  const g = JSON.parse(b.toString('utf8', 20, 20 + long));
  const binaire = b.subarray(28 + long);
  const lire = (i: number, n: number): number[][] => {
    const a = g.accessors[i], vue = g.bufferViews[a.bufferView];
    const [taille, un] = a.componentType === 5126 ? [4, (p: number) => binaire.readFloatLE(p)] as const
      : a.componentType === 5123 ? [2, (p: number) => binaire.readUInt16LE(p)] as const : [1, (p: number) => binaire.readUInt8(p)] as const;
    const debut = (vue.byteOffset ?? 0) + (a.byteOffset ?? 0), pas = vue.byteStride ?? n * taille;
    return Array.from({ length: a.count }, (_, k) => Array.from({ length: n }, (_, j) => un(debut + k * pas + j * taille)));
  };
  const rang = g.skins[0].joints.findIndex((j: number) => g.nodes[j].name === os);
  const attributs = g.meshes[0].primitives[0].attributes;
  const joints = lire(attributs.JOINTS_0, 4), poids = lire(attributs.WEIGHTS_0, 4);
  return { points: lire(attributs.POSITION, 3).map(([x, y, z]) => [x!, -z!, y!]), parts: poids.map((w, i) => w.reduce((s, v, k) => s + (joints[i]![k] === rang ? v : 0), 0)) };
}

const python = join(RACINE, 'python/trois_d/.venv/bin/python');
describe('Blender', { skip: (!existsSync(lireConfig().blender) || !existsSync(python)) && 'Blender ou python/trois_d absent' }, () => {
  const petit = { largeur: 320, hauteur: 320, qualite: 'rapide' as const };

  test('sur la peau du modèle : les pieds posés ne glissent pas, et le corps avance', async () => {
    // Bassin et deux jambes fondus en une surface ; le .glb a l'axe y vers le haut.
    await lancer(python, ['-I', '-c', `
import sys, numpy as np, trimesh
from skimage.measure import marching_cubes
pas = .02
x, y, z = np.meshgrid(*[np.arange(a, b, pas) for a, b in ((-.5, .5), (-.4, .4), (-.1, 1.3))], indexing='ij')
def capsule(ax, z0, z1, r): return np.sqrt((x - ax) ** 2 + y ** 2 + (z - np.clip(z, z0, z1)) ** 2) - r
def semelle(ax): return np.maximum(np.maximum(np.abs(x - ax) - .09, np.abs(y + .03) - .27), np.abs(z - .04) - .05)
v, f, _, _ = marching_cubes(np.minimum.reduce([capsule(.15, .1, .55, .1), capsule(-.15, .1, .55, .1), capsule(0, .7, .95, .26), semelle(.15), semelle(-.15)]), 0, spacing=(pas,) * 3)
v += (-.5, -.4, -.1)
trimesh.Trimesh(v[:, [0, 2, 1]] * (1, 1, -1), f, visual=trimesh.visual.TextureVisuals(uv=np.zeros((len(v), 2)))).export(sys.argv[1])
`, join(dossier, 'medias/jambes.glb')]);
    const jambe = (c: string, x: number) => ({
      [`cuisse.${c}`]: { de: [x, 0, 0.6], a: [x, -0.02, 0.36], parent: 'bassin', zone: 0.15 },
      [`tibia.${c}`]: { de: [x, -0.02, 0.36], a: [x, 0, 0.13], parent: `cuisse.${c}` },
      [`pied.${c}`]: { de: [x, 0, 0.13], a: [x, -0.15, 0.05], parent: `tibia.${c}` },
    });
    writeFileSync(join(dossier, 'squelette.json'), JSON.stringify({
      os: { bassin: { de: [0, 0, 0.62], a: [0, 0, 0.78] }, torse: { de: [0, 0, 0.78], a: [0, 0, 1.2], parent: 'bassin' }, tete: { de: [0, 0, 1.2], a: [0, 0, 1.4], parent: 'torse' },
        ...Object.fromEntries(['bras', 'avantbras'].flatMap((n) => [['G', 0.3], ['D', -0.3]].map(([c, x]) => [`${n}.${c}`, { de: [x, 0, n === 'bras' ? 1 : 0.85], a: [x, 0, n === 'bras' ? 0.85 : 0.7], parent: n === 'bras' ? 'torse' : `bras.${c}` }]))),
        ...jambe('G', 0.15), ...jambe('D', -0.15) },
    }));
    const m = await articuler('p', { glb: 'medias/jambes.glb', squelette: 'squelette.json' });
    assert.ok('source' in m);
    if (!('source' in m)) return;
    const { os, hauteur } = lireOs(join(dossier, m.source));
    assert.ok(Math.abs(os['cuisse.G']![0] - 0.15) < 1e-3 && Math.abs(os['pied.G']![2] - 0.13) < 1e-3, `repère de Blender : ${os['pied.G']}`);
    assert.ok(hauteur > 1 && hauteur < 1.3, `hauteur ${hauteur}`);
    // Toute la semelle suit son pied, même hors de la « zone » : sinon un talon reste au bassin et s'étire en pointe.
    const { points, parts } = peau(join(dossier, m.source), 'pied.G');
    const semelle = points.flatMap((q, i) => (q[0]! > 0.05 && q[2]! < 0.06 ? [parts[i]!] : []));
    assert.ok(semelle.length > 50 && Math.min(...semelle) > 0.95, `semelle : ${semelle.length} points, part du pied ${Math.min(...semelle)}`);
    const r = await scene3d('p', { glb: m.source, gestes: 'geste-marcher.mjs', duree: 2, ips: 12, parametres: { cap: 90 }, ...petit, instants: [0, 1.9] });
    const { pieds } = r as { pieds?: { glissement: number; parcours: number } };
    assert.ok(pieds!.glissement < 0.004, `glissement mesuré ${pieds!.glissement}`);
    assert.ok(pieds!.parcours > 0.5);
  });

  test('les paupières se ferment et la bouche s’ouvre avec la voix', async () => {
    await lancer(python, ['-I', '-c', `
import sys, trimesh
m = trimesh.creation.icosphere(subdivisions=5, radius=.5)
m.apply_translation((0, .5, 0))
m.visual = trimesh.visual.TextureVisuals(uv=m.vertices[:, :2] * 0, material=trimesh.visual.material.PBRMaterial(baseColorFactor=[200, 200, 200, 255], metallicFactor=0.0, roughnessFactor=0.9))
m.export(sys.argv[1])
`, join(dossier, 'medias/tete.glb')]);
    writeFileSync(join(dossier, 'visage.json'), JSON.stringify({ yeux: [{ x: -0.16, z: 0.62, rx: 0.1, rz: 0.1 }, { x: 0.16, z: 0.62, rx: 0.1, rz: 0.1 }], bouche: { x: 0, z: 0.3, rx: 0.16, rz: 0.1 }, peau: '#10c020' }));
    await ffmpeg(['-f', 'lavfi', '-i', 'sine=f=200:d=4', '-af', "volume='if(gt(t,1),4,0)':eval=frame", join(dossier, 'medias/voix.wav')]);
    const ips = 30;
    const ferme = Array.from({ length: 4 * ips }, (_, i) => i).find((i) => clignement(i / ips) > 0.95)!;
    const video = await scene3d('p', { glb: 'medias/tete.glb', visage: 'visage.json', voix: 'medias/voix.wav', duree: 4, ips, mouvement: 'fixe', fond: '#000000', ...petit });
    const compter = async (image: number, choix: (r: number, v: number, b: number) => boolean) => {
      const { sortie } = await ffmpeg(['-i', video.chemin, '-vf', `select=eq(n\\,${image})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
      let n = 0;
      for (let i = 0; i < sortie.length; i += 3) if (choix(sortie[i]!, sortie[i + 1]!, sortie[i + 2]!)) n++;
      return n;
    };
    const vert = (r: number, v: number, b: number) => v > r + 60 && v > b + 60;
    const bouche = (r: number, v: number, b: number) => r > v * 1.8 && r > b * 1.6 && r > 25;
    assert.ok((await compter(2, vert)) < 40, 'yeux ouverts : pas de paupière');
    assert.ok((await compter(ferme, vert)) > 500, 'yeux fermés : la paupière couvre');
    assert.ok((await compter(10, bouche)) < 20, 'silence : bouche fermée');
    assert.ok((await compter(75, bouche)) > 200, 'voix : bouche ouverte');
  });
});

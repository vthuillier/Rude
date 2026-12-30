import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

const racine = mkdtempSync(join(tmpdir(), 'rude-test-3d-'));
process.env.RUDE_PROJETS = racine;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(racine, { recursive: true, force: true }));

const { lireConfig } = await import('../src/noyau/config.ts');
const { ffmpeg, sonder } = await import('../src/noyau/processus.ts');
const { creerProjet, dossierDe, lireFiche } = await import('../src/noyau/projet.ts');
const { aDeLaTransparence, modele3d, preparerScene, scene3d } = await import('../src/generation/trois_d.ts');
const { formatDe, genererClip, genererImage, TAILLES_CLIP, TAILLES_IMAGE } = await import('../src/generation/atelier.ts');

creerProjet('essai', 'Essai', 'short');
const medias = join(dossierDe('essai'), 'medias');

/** Une image du média, en RGBA brut. */
async function pixels(fichier: string, image: number): Promise<Buffer> {
  const { sortie } = await ffmpeg(['-i', fichier, '-vf', `select=eq(n\\,${image})`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
  return sortie;
}
const pixel = (p: Buffer, largeur: number, x: number, y: number) => [...p.subarray((y * largeur + x) * 4, (y * largeur + x) * 4 + 4)] as [number, number, number, number];

describe('demandes', () => {
  test('une scène veut un seul sujet et des valeurs sensées', () => {
    const refus = (d: Record<string, unknown>, motif: RegExp) => assert.throws(() => preparerScene('essai', { duree: 2, ...d } as never), motif);
    refus({}, /un seul sujet/);
    refus({ texte: 'a', glb: 'medias/a.glb' }, /un seul sujet/);
    refus({ texte: '  ' }, /Texte vide/);
    refus({ texte: 'a', duree: 0 }, /Durée/);
    refus({ texte: 'a', duree: Number.NaN }, /Durée/);
    refus({ texte: 'a', mouvement: 'saut' }, /Mouvement/);
    refus({ texte: 'a', ambiance: 'rose' }, /Ambiance/);
    refus({ texte: 'a', fond: 'bleu' }, /Fond/);
    refus({ texte: 'a', largeur: 321 }, /largeur/);
    refus({ texte: 'a', ips: 0 }, /ips/);
    refus({ glb: 'medias/absent.glb' }, /introuvable/);
    refus({ script: '../ailleurs.py' }, /hors du projet/);
  });

  test('les valeurs absentes viennent du projet', () => {
    const s = preparerScene('essai', { texte: 'Un\\nDeux', duree: 2 });
    assert.deepEqual([s.largeur, s.hauteur, s.ips, s.images, s.mouvement, s.ambiance, s.transparent], [1080, 1920, 30, 60, 'approche', 'studio', false]);
    assert.equal(s.texte, 'Un\nDeux');
  });

  test('modèle 3D et images : refus avant tout calcul', async () => {
    await assert.rejects(modele3d('essai', { image: 'medias/absente.png' }), /introuvable/);
    await assert.rejects(modele3d('essai', { image: 'medias/a.png', resolution: 4000 }), /Résolution/);
    await assert.rejects(genererImage('essai', { prompt: ' ', fichier: 'a' }), /Prompt vide/);
    await assert.rejects(genererClip('essai', { prompt: 'x', fichier: 'a', secondes: 0.2 }), /Durée/);
    await assert.rejects(genererClip('essai', { prompt: 'x', fichier: 'a', image: 'medias/absente.png' }), /introuvable/);
  });

  test('tailles par format', () => {
    assert.equal(formatDe('essai'), 'short');
    assert.equal(formatDe('essai', 'youtube'), 'youtube');
    assert.throws(() => formatDe('essai', 'cinema'), /Format inconnu/);
    for (const t of [...Object.values(TAILLES_IMAGE), ...Object.values(TAILLES_CLIP)]) assert.ok(t.every((c) => c % 64 === 0));
  });

  test('transparence réelle, pas seulement un canal alpha', async () => {
    const opaque = join(medias, 'opaque.png');
    const trouee = join(medias, 'trouee.png');
    await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=64x64,format=rgba', '-frames:v', '1', opaque]);
    await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=64x64,format=rgba,colorchannelmixer=aa=0', '-frames:v', '1', trouee]);
    assert.equal(await aDeLaTransparence(opaque), false);
    assert.equal(await aDeLaTransparence(trouee), true);
  });
});

describe('Blender', { skip: !existsSync(lireConfig().blender) && 'Blender absent' }, () => {
  const petit = { largeur: 320, hauteur: 180, ips: 10 };

  test('texte 3D : lettres lisibles sur le décor, MP4', async () => {
    const m = await scene3d('essai', { texte: 'OK', duree: 0.3, ambiance: 'clair', ...petit });
    const infos = await sonder(m.chemin);
    assert.deepEqual([infos.video?.largeur, infos.video?.hauteur, infos.video?.codec], [320, 180, 'h264']);
    assert.ok(Math.abs(infos.duree - 0.3) < 0.01);
    const p = await pixels(m.chemin, 2);
    let sombres = 0;
    for (let y = 45; y < 135; y++) for (let x = 60; x < 260; x++) if (pixel(p, 320, x, y)[0] < 90) sombres++;
    assert.ok(sombres > 800, `lettres sombres attendues au centre : ${sombres} pixels`);
    for (const [x, y] of [[3, 3], [316, 3], [3, 176], [316, 176]] as const) assert.ok(pixel(p, 320, x, y)[0] > 180, 'coins clairs');
    assert.equal(lireFiche(m.chemin)?.duree, 0.3);
  });

  test('fond transparent : ProRes 4444, coins vides et sujet opaque', async () => {
    const m = await scene3d('essai', { texte: 'OK', duree: 0.2, transparent: true, ...petit });
    assert.ok(m.source.endsWith('.mov'));
    const infos = await sonder(m.chemin);
    assert.equal(infos.video?.codec, 'prores');
    assert.equal(infos.video?.alpha, true);
    const p = await pixels(m.chemin, 1);
    let pleins = 0;
    let vides = 0;
    for (let i = 3; i < p.length; i += 4) { if (p[i]! > 250) pleins++; else if (p[i]! < 5) vides++; }
    assert.ok(pleins > 1000, `sujet : ${pleins} pixels opaques`);
    assert.ok(vides > 320 * 180 * 0.5, `fond : ${vides} pixels vides (sans sol)`);
    assert.equal(pixel(p, 320, 2, 2)[3], 0);
    assert.equal(pixel(p, 320, 2, 177)[3], 0);
  });

  test('script libre et fond uni', async () => {
    writeFileSync(join(dossierDe('essai'), 'cube.py'), 'bpy.ops.mesh.primitive_cube_add()\n');
    const m = await scene3d('essai', { script: 'cube.py', duree: 0.2, fond: '#00ff00', transparent: false, ...petit });
    const p = await pixels(m.chemin, 0);
    const [r, v, b] = pixel(p, 320, 3, 3);
    assert.ok(v > 220 && r < 40 && b < 40, `fond vert attendu : ${r},${v},${b}`);
    const centre = pixel(p, 320, 160, 90);
    assert.ok(!(centre[1] > 220 && centre[0] < 40), 'le cube doit occuper le centre');
  });

  test('un script fautif est signalé', async () => {
    writeFileSync(join(dossierDe('essai'), 'faute.py'), 'raise ValueError("patatras")\n');
    await assert.rejects(scene3d('essai', { script: 'faute.py', duree: 0.1, ...petit }), /Blender.*a échoué/);
  });
});

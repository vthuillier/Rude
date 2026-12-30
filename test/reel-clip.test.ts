// Clips vidéo, plusieurs minutes chacun : RUDE_REEL_CLIP=1 node --test test/reel-clip.test.ts
// Un seul préréglage : ajouter --test-name-pattern animate (ou video).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

const racine = mkdtempSync(join(tmpdir(), 'rude-clip-'));
process.env.RUDE_PROJETS = racine;
after(() => {
  if (process.env.RUDE_GARDER) process.stderr.write(`fichiers gardés : ${racine}\n`);
  else rmSync(racine, { recursive: true, force: true });
});

const { creerProjet } = await import('../src/noyau/projet.ts');
const { sonder } = await import('../src/noyau/processus.ts');
const { DUREE_CLIP, genererClip, genererImage } = await import('../src/generation/atelier.ts');

creerProjet('clip', 'Clip', 'youtube');
const options = { skip: process.env.RUDE_REEL_CLIP !== '1' && 'RUDE_REEL_CLIP=1 pour lancer', timeout: 90 * 60_000 };

describe('clips', () => {
  test('video : depuis un texte', options, async () => {
    const clip = await genererClip('clip', { prompt: 'A red paper boat drifting on a calm pond, gentle ripples, morning light, slow camera push in', fichier: 'bateau', secondes: DUREE_CLIP.min, graine: 11 });
    const infos = await sonder(clip.chemin);
    assert.deepEqual([infos.video?.largeur, infos.video?.hauteur, infos.video?.ips], [832, 448, 24]);
    assert.ok(Math.abs(infos.duree - DUREE_CLIP.min) < 0.2);
  });

  test('animate : depuis une image', options, async () => {
    const image = await genererImage('clip', { prompt: 'A red paper boat on a calm pond, morning light, photograph', fichier: 'depart', graine: 11 });
    const clip = await genererClip('clip', { prompt: 'The paper boat drifts slowly forward, gentle ripples spread on the water', image: image.source, fichier: 'anime', secondes: DUREE_CLIP.min, graine: 11 });
    const infos = await sonder(clip.chemin);
    assert.deepEqual([infos.video?.largeur, infos.video?.hauteur, infos.video?.ips], [832, 448, 16]);
    assert.ok(Math.abs(infos.duree - DUREE_CLIP.min) < 0.2);
  });
});

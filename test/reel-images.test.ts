// Vrais modèles : RUDE_REEL=1 node --test test/reel-images.test.ts  (RUDE_GARDER=1 garde les fichiers).
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const racine = mkdtempSync(join(tmpdir(), 'rude-reel-'));
process.env.RUDE_PROJETS = racine;
after(() => {
  if (process.env.RUDE_GARDER) process.stderr.write(`fichiers gardés : ${racine}\n`);
  else rmSync(racine, { recursive: true, force: true });
});

const { creerProjet, lireFiche } = await import('../src/noyau/projet.ts');
const { sonder } = await import('../src/noyau/processus.ts');
const atelier = await import('../src/generation/atelier.ts');
const trois_d = await import('../src/generation/trois_d.ts');

test('image, retouche, détourage, modèle 3D, scène', { skip: process.env.RUDE_REEL !== '1' && 'RUDE_REEL=1 pour lancer', timeout: 120 * 60_000 }, async () => {
  creerProjet('reel', 'Réel', 'youtube');
  const etat = await atelier.etatAtelier();
  assert.ok(etat.ok, etat.detail);

  const image = await atelier.genererImage('reel', {
    fichier: 'jouet', graine: 7,
    prompt: 'A cute orange toy fox figurine, full body, standing, three-quarter front view, glossy vinyl, plain light grey studio background, soft even lighting',
  });
  assert.deepEqual([image.largeur, image.hauteur], [1344, 768]);

  const retouche = await atelier.retoucherImage('reel', { images: [image.source], fichier: 'jouet-bleu', graine: 7, prompt: 'Make the fox figurine blue instead of orange, keep everything else identical' });
  assert.ok(retouche.largeur! > retouche.hauteur!);

  const detoure = await atelier.detourer('reel', { image: image.source });
  assert.equal(await trois_d.aDeLaTransparence(detoure.chemin), true);

  const ebauche = await trois_d.modele3d('reel', { image: detoure.source, fichier: 'ebauche', qualite: 'rapide' });
  assert.ok(statSync(ebauche.chemin).size > 500_000);

  const modele = await trois_d.modele3d('reel', { image: detoure.source, fichier: 'renard', description: 'a cute toy fox figurine' });
  assert.ok(statSync(modele.chemin).size > 3_000_000);
  const { maillage, cuisson } = lireFiche(modele.chemin)!.demande as { maillage: { recouvrement: number }; cuisson: { vues: string[]; jamaisVu: number } };
  assert.ok(maillage.recouvrement > 0.85, `prise de vue mal retrouvée : ${maillage.recouvrement}`);
  assert.ok(cuisson.vues.length >= 3, `trop de vues écartées : ${cuisson.vues.join(', ')}`);
  assert.ok(cuisson.jamaisVu < 0.3);
  assert.deepEqual(readdirSync(join(racine, 'reel/medias')).filter((f) => f.includes('-vue-')), [], 'vues intermédiaires effacées');

  const scene = await trois_d.scene3d('reel', { glb: modele.source, duree: 1.5, ips: 12, largeur: 960, hauteur: 540 });
  assert.equal((await sonder(scene.chemin)).video?.largeur, 960);
});

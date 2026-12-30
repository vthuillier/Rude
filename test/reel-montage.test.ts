// Avec les vrais modèles (RUDE_REEL=1) : une fausse prise parlée, ratés compris, montée de bout en bout.
// RUDE_GARDER=<dossier> conserve les fichiers pour les écouter.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Analyse } from '../src/noyau/types.ts';

const reel = !!process.env.RUDE_REEL;
const dossier = process.env.RUDE_GARDER ?? mkdtempSync(join(tmpdir(), 'rude-montage-reel-'));
process.env.RUDE_PROJETS = join(dossier, 'projets');

test('prise ratée, « euh », silences et bruit : le montage final ne garde que les bonnes phrases', { skip: !reel, timeout: 20 * 60_000 }, async (t) => {
  const { creerProjet, lireProjet, ecrireProjet, dossierDe, ecrireJson } = await import('../src/noyau/projet.ts');
  const { ffmpeg, lancer } = await import('../src/noyau/processus.ts');
  const { genererVoix } = await import('../src/generation/son.ts');
  const { ecouter } = await import('../src/langue/whisper.ts');
  const { sousTitrerProjet } = await import('../src/langue/index.ts');
  const { rendre } = await import('../src/rendu/index.ts');
  const m = await import('../src/montage/index.ts');
  t.after(() => { if (!process.env.RUDE_GARDER) rmSync(dossier, { recursive: true, force: true }); });

  const p = creerProjet('prise', 'Fausse prise', 'short');
  ecrireProjet({ ...p, format: { largeur: 540, hauteur: 960, ips: 30 } });
  // Les morceaux, et le silence (s) qui suit chacun.
  const morceaux: [string, number][] = [
    ['Bonjour à tous, et bienvenue dans mon atelier.', 2.2],
    ['Aujourd’hui, je vais vous présenter', 1.4],
    ['Aujourd’hui, je vais vous présenter mon nouveau studio vidéo.', 1.6],
    ['Il est, euh, installé sur un petit ordinateur.', 1.2],
    ['Euh…', 1.2],
    ['Chaque image est fabriquée sur la machine.', 2.5],
    ['Merci, et à très bientôt !', 1.0],
  ];
  const voix: string[] = [];
  for (const [i, [texte]] of morceaux.entries()) voix.push((await genererVoix('prise', { texte, fichier: `v${i}`, voix: 'claire', graine: 11 + i })).chemin);

  const prise = join(dossier, 'Ma prise d’essai.mov');
  const chaines = voix.map((_, i) => `[${i + 1}:a]aresample=48000,apad=pad_dur=${morceaux[i]![1]}[a${i}]`);
  await ffmpeg([
    '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30', ...voix.flatMap((v) => ['-i', v]),
    '-f', 'lavfi', '-i', 'anoisesrc=c=pink:a=0.02:r=48000:seed=3',
    '-filter_complex', `${chaines.join(';')};${voix.map((_, i) => `[a${i}]`).join('')}concat=n=${voix.length}:v=0:a=1,adelay=800:all=1[v];[v][${voix.length + 1}:a]amix=normalize=0:duration=first[s]`,
    '-map', '0:v', '-map', '[s]', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', prise,
  ]);

  const chrono = async <T>(nom: string, action: Promise<T>) => { const d = performance.now(); const r = await action; t.diagnostic(`${nom} : ${((performance.now() - d) / 1000).toFixed(1)} s`); return r; };
  const [media] = await chrono('importer', m.importer('prise', [prise]));
  const a = await chrono('analyser', m.analyser('prise', { source: media!.source, langue: 'fr' }));
  const analyse = JSON.parse(readFileSync(join(dossierDe('prise'), a.analyse), 'utf8')) as Analyse;
  t.diagnostic(`durée ${analyse.duree} s\n${readFileSync(join(dossierDe('prise'), a.texte), 'utf8')}`);
  const coupe = await chrono('derusher', m.derusher('prise', { source: media!.source }));
  t.diagnostic(coupe.passages.map((x) => `${x.garder ? '+' : '-'} ${x.debut}-${x.fin} ${x.texte}${x.raison ? ` (${x.raison})` : ''}`).join('\n'));
  const propre = await chrono('nettoyer', m.nettoyerSon('prise', { source: media!.source }));
  const chemin = join(dossierDe('prise'), coupe.plan);
  ecrireJson(chemin, { ...JSON.parse(readFileSync(chemin, 'utf8')), source: propre.source });
  await chrono('assembler', m.assembler('prise', { plan: coupe.plan, zooms: true }));
  await sousTitrerProjet('prise');
  const rendu = await chrono('rendre', rendre('prise', {}));

  const final = (await chrono('retranscription', ecouter(rendu.fichier, 'fr'))).mots.map((x) => x.texte).join(' ');
  t.diagnostic(`montage final (${rendu.duree} s) : ${final}`);
  const net = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const dit = net(final);
  for (const phrase of ['bienvenue dans mon atelier', 'vous presenter mon nouveau studio video', 'petit ordinateur', 'chaque image est fabriquee sur la machine', 'a tres bientot']) {
    assert.ok(dit.includes(phrase), `phrase perdue ou abîmée : « ${phrase} »`);
  }
  assert.equal(dit.split('vous presenter').length - 1, 1, 'la prise ratée est restée');
  assert.ok(rendu.duree < analyse.duree - 6, `silences non retirés : ${rendu.duree} s sur ${analyse.duree} s`);
  assert.ok(lireProjet('prise').calques.length >= 4);

  // Bruit : niveau des passages les plus calmes, avant et après nettoyage.
  const calme = async (f: string) => {
    const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'pipe:1']);
    const x = new Float32Array(sortie.buffer.slice(sortie.byteOffset, sortie.byteOffset + sortie.length));
    const n: number[] = [];
    for (let i = 0; i + 1600 <= x.length; i += 1600) n.push(10 * Math.log10(x.subarray(i, i + 1600).reduce((s, v) => s + v * v, 0) / 1600 + 1e-12));
    return n.sort((a, b) => a - b)[Math.floor(n.length * 0.1)]!;
  };
  const avant = await calme(media!.chemin), apres = await calme(propre.chemin);
  t.diagnostic(`bruit de fond : ${avant.toFixed(1)} → ${apres.toFixed(1)} dBFS (${propre.modele})`);
  assert.ok(apres < avant - 10, 'le bruit n’a pas assez baissé');
  writeFileSync(join(dossier, 'resultat.txt'), final);
});

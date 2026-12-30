// Vérifie Rude de A à Z. Les vraies vidéos ne sont jamais touchées : tout va dans un dossier temporaire.
//   npm run pipeline              types et tests rapides, en parallèle
//   npm run pipeline -- --reel    en plus : vrais modèles, puis vidéo complète
//   npm run pipeline -- --clip    en plus : clips générés (une dizaine de minutes)
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const racine = resolve(import.meta.dirname, '..');
const reel = process.argv.includes('--reel');
const clip = process.argv.includes('--clip');
const stockage = mkdtempSync(join(tmpdir(), 'rude-pipeline-'));

function etape(nom: string, commande: string[], env: Record<string, string> = {}): Promise<boolean> {
  const debut = performance.now();
  return new Promise((fin) => {
    let sortie = '';
    const p = spawn(commande[0]!, commande.slice(1), { cwd: racine, env: { ...process.env, RUDE_PROJETS: stockage, ...env } });
    p.stdout.on('data', (d) => (sortie += d));
    p.stderr.on('data', (d) => (sortie += d));
    p.on('error', (e) => { sortie += e.message; });
    p.on('close', (code) => {
      const ignores = /ℹ skipped ([1-9]\d*)/.exec(sortie)?.[1];
      const secondes = ((performance.now() - debut) / 1000).toFixed(1);
      console.log(`${code === 0 ? '✔' : '✘'} ${nom} (${secondes} s)${ignores ? `, ${ignores} ignorés` : ''}`);
      if (code !== 0) console.log(sortie.split('\n').slice(-60).join('\n'));
      fin(code === 0);
    });
  });
}

const essai = (f: string, env?: Record<string, string>) => etape(f.replace('.test.ts', ''), ['node', '--test', `test/${f}`], env);
const fichiers = readdirSync(join(racine, 'test')).filter((f) => f.endsWith('.test.ts'));
const rapides = fichiers.filter((f) => !f.startsWith('reel-'));

const resultats = await Promise.all([etape('types', ['node_modules/.bin/tsc', '-p', '.']), ...rapides.map((f) => essai(f))]);
// Les vrais modèles passent un par un : la mémoire ne permet pas mieux.
if (reel) for (const f of fichiers.filter((f) => f.startsWith('reel-') && f !== 'reel-clip.test.ts')) resultats.push(await essai(f, { RUDE_REEL: '1' }));
if (clip) resultats.push(await essai('reel-clip.test.ts', { RUDE_REEL_CLIP: '1' }));

rmSync(stockage, { recursive: true, force: true });
const echecs = resultats.filter((r) => !r).length;
console.log(echecs ? `\n${echecs} étape(s) en échec` : '\nTout est vert');
process.exit(echecs ? 1 : 0);

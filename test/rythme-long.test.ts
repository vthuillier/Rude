// Analyse du rythme par blocs : mêmes valeurs qu'un calcul d'un seul tenant, et mémoire qui ne suit pas la durée.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dossier = mkdtempSync(join(tmpdir(), 'rude-rythme-long-'));
after(() => rmSync(dossier, { recursive: true, force: true }));
const RYTHME = join(import.meta.dirname, '../python/rythme');
const PYTHON = join(RYTHME, '.venv/bin/python');

/** Battements à 120 à la minute, sur un fond de bruit. */
function battements(nom: string, duree: number): string {
  const fichier = join(dossier, nom);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i',
    `aevalsrc='0.8*sin(2*PI*80*t)*exp(-25*mod(t\\,0.5))+0.02*random(0)':s=24000:d=${duree}`, fichier]);
  return fichier;
}
const python = (code: string) => execFileSync(PYTHON, ['-c', `import sys; sys.path.insert(0, ${JSON.stringify(RYTHME)}); import json, analyser\n${code}`]).toString();

test('par petits blocs ou d’un seul tenant : la même analyse', { skip: !existsSync(PYTHON) }, () => {
  const wav = battements('court.wav', 20);
  const court = battements('tres-court.wav', 0.05);
  const [a, b, c, d] = JSON.parse(python(`
def avec(bloc, wav):
    analyser.BLOC = bloc
    return analyser.analyser(wav)
print(json.dumps([avec(10**9, ${JSON.stringify(wav)}), avec(97, ${JSON.stringify(wav)}), avec(10**9, ${JSON.stringify(court)}), avec(1, ${JSON.stringify(court)})]))`));
  assert.deepEqual(b, a);
  assert.deepEqual(d, c);
  assert.ok(Math.abs(a.tempo - 120) < 2, `tempo ${a.tempo}`);
  assert.ok(a.temps.length > 30, `${a.temps.length} temps`);
  assert.equal(a.enveloppes.volume.length, 1200);
});

test('dix minutes d’analyse tiennent sous 700 Mo', { skip: !existsSync(PYTHON) }, () => {
  const wav = battements('long.wav', 600);
  const { temps, pic } = JSON.parse(python(`
import resource
r = analyser.analyser(${JSON.stringify(wav)})
print(json.dumps({"temps": len(r["temps"]), "pic": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}))`));
  assert.ok(temps > 1150, `${temps} temps`);
  const mo = pic / (process.platform === 'darwin' ? 2 ** 20 : 2 ** 10);
  assert.ok(mo < 700, `${mo.toFixed(0)} Mo`);
});

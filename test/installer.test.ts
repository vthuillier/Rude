// scripts/installer.sh exécuté en entier, avec de faux outils qui notent ce qu'on leur demande : rien n'est téléchargé.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

const RACINE = join(import.meta.dirname, '..');
const dossier = mkdtempSync(join(tmpdir(), 'rude-installer-'));
after(() => rmSync(dossier, { recursive: true, force: true }));

const OUTILS = ['npm', 'git', 'curl', 'ffmpeg', 'ffprobe', 'uv', 'whisper-cli', 'swiftc', 'ollama'];

/** Une copie du dépôt réduite à ce que le script lit, et un dossier d'outils factices. */
function machine(nom: string) {
  const d = join(dossier, nom), bin = join(d, 'faux'), journal = join(d, 'journal');
  const executable = (chemin: string, code: string) => { mkdirSync(dirname(chemin), { recursive: true }); writeFileSync(chemin, `#!/bin/sh\n${code}\n`); chmodSync(chemin, 0o755); };
  for (const x of ['scripts/installer.sh', 'natif']) cpSync(join(RACINE, x), join(d, x), { recursive: true });
  const config = JSON.parse(readFileSync(join(RACINE, 'config/rude.json'), 'utf8'));
  mkdirSync(join(d, 'config'), { recursive: true });
  writeFileSync(join(d, 'config/rude.json'), JSON.stringify({ ...config, blender: join(bin, 'blender') }));
  const noter = (quoi: string) => `echo "${quoi} $*" >> '${journal}'`;
  // git crée le dossier cloné, swiftc et curl leur fichier de sortie : le script les relit.
  for (const outil of [...OUTILS, 'blender']) {
    const effet = outil === 'git' ? 'if [ "$1" = clone ]; then for a; do dernier=$a; done; mkdir -p "$dernier/.git"; fi; if [ "$3" = rev-parse ] && [ -d "$2/.git" ]; then echo .git; fi'
      : outil === 'swiftc' || outil === 'curl' ? 'while [ $# -gt 1 ]; do [ "$1" = -o ] && : > "$2"; shift; done' : ':';
    executable(join(bin, outil), `${noter(outil)}\n${effet}`);
  }
  executable(join(d, 'python/audio/.venv/bin/hf'), noter('hf'));
  executable(join(d, 'bin/rude'), noter('rude'));
  for (const p of ['python/trois_d', 'python/rythme', 'atelier']) mkdirSync(join(d, p), { recursive: true });
  return {
    d, bin,
    lancer: () => spawnSync('/bin/sh', [join(d, 'scripts/installer.sh')], { encoding: 'utf8', env: { PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin` } }),
    journal: () => (existsSync(journal) ? readFileSync(journal, 'utf8').split('\n') : []),
  };
}

test('une installation neuve va jusqu’au bout, puis se relance sans rien recloner', () => {
  const m = machine('neuve');
  const r = m.lancer();
  assert.equal(r.status, 0, r.stderr);
  const j = m.journal();
  const rang = (motif: RegExp) => { const i = j.findIndex((l) => motif.test(l)); assert.ok(i >= 0, `absent : ${motif}`); return i; };
  for (const s of readdirSync(join(RACINE, 'natif'))) assert.ok(existsSync(join(m.d, 'outils', s.replace('.swift', ''))), s);
  assert.ok(rang(/^git .*TripoSG sparse-checkout set .*!\/triposg\/flashvdm\//) < rang(/^git -C outils\/TripoSG checkout/));
  for (const depot of ['Qwen3-TTS', 'stable-audio-3-small-sfx', 'TripoSR', 'TripoSG --revision', 'dino-vitb16', 'MossFormer2', 'DeepFilterNet']) rang(new RegExp(`^hf download .*${depot}`));
  assert.equal(j.filter((l) => /^uv sync --frozen/.test(l)).length, 3);
  assert.ok(existsSync(join(m.d, 'modeles/whisper/ggml-large-v3-turbo-q5_0.bin')));
  rang(/^ollama pull ministral/);
  rang(/^rude docteur/);

  const avant = m.journal().length;
  assert.equal(m.lancer().status, 0);
  const suite = m.journal().slice(avant);
  assert.equal(suite.filter((l) => /^git clone|^curl /.test(l)).length, 0);
});

test('un prérequis manquant arrête tout avant le premier téléchargement', () => {
  const m = machine('incomplete');
  rmSync(join(m.bin, 'blender'));
  const r = m.lancer();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Blender absent/);
  assert.deepEqual(m.journal(), []);
});

test('un téléchargement Whisper raté arrête le script, sans laisser de modèle à moitié', () => {
  const m = machine('sans-reseau');
  writeFileSync(join(m.bin, 'curl'), '#!/bin/sh\nexit 22\n');
  assert.equal(m.lancer().status, 22);
  assert.ok(!existsSync(join(m.d, 'modeles/whisper/ggml-large-v3-turbo-q5_0.bin')));
  assert.ok(!m.journal().some((l) => /^rude docteur/.test(l)));
});

test('un clone interrompu est signalé, gardé tel quel, et git n’y touche pas', () => {
  for (const outil of ['TripoSR', 'TripoSG']) {
    const m = machine(`clone-${outil}`);
    mkdirSync(join(m.d, 'outils', outil), { recursive: true });
    writeFileSync(join(m.d, 'outils', outil, 'reste'), 'x');
    const r = m.lancer();
    assert.equal(r.status, 1);
    assert.match(r.stderr, new RegExp(`outils/${outil} n'est pas un clone complet.*déplacez`));
    assert.equal(readFileSync(join(m.d, 'outils', outil, 'reste'), 'utf8'), 'x');
    assert.ok(!m.journal().some((l) => new RegExp(`git -C outils/${outil} (checkout|sparse)`).test(l)));
  }
});

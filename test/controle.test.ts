import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

const dossier = mkdtempSync(join(tmpdir(), 'rude-controle-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { controler } = await import('../src/controle/controle.ts');
const { docteur, etatModele } = await import('../src/controle/docteur.ts');
const { ffmpeg } = await import('../src/noyau/processus.ts');

const ATTENDU = { duree: 8, largeur: 640, hauteur: 360, ips: 30, sonAttendu: true };
// Sinusoïde dont la crête vaut 1/8 : -14 dB donne environ -18 LUFS, +4 dB donne le niveau visé.
// Le fondu de fin évite le « son coupé net », que le contrôle signale.
const son = (filtre = 'volume=4dB', duree = 8) => `sine=frequency=1000:sample_rate=48000:duration=${duree},${filtre},afade=t=out:st=${duree - 0.3}:d=0.3`;

async function video(nom: string, o: { image?: string; audio?: string; taille?: string; rapide?: boolean } = {}) {
  const fichier = join(dossier, `${nom}.mp4`);
  await ffmpeg([
    '-f', 'lavfi', '-i', `testsrc2=size=${o.taille ?? '640x360'}:rate=30:duration=8${o.image ? `,${o.image}` : ''}`,
    '-f', 'lavfi', '-i', o.audio ?? son(),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    ...(o.rapide === false ? [] : ['-movflags', '+faststart']), fichier,
  ]);
  return fichier;
}

describe('contrôle du fichier rendu', { concurrency: true }, () => {
  const trouve = async (fichier: Promise<string>, attendus: RegExp[]) => {
    const r = await controler(await fichier, ATTENDU);
    assert.equal(r.ok, false);
    for (const motif of attendus) assert.match(r.problemes.join('\n'), motif);
    return r;
  };

  test('une bonne vidéo ne soulève aucun problème', async () => {
    const r = await controler(await video('bonne'), ATTENDU);
    assert.deepEqual(r.problemes, []);
    assert.equal(r.ok, true);
    assert.equal(r.mesures.faststart, true);
    assert.equal(r.mesures.codecVideo, 'h264');
    assert.ok(r.mesures.volume! > -19 && r.mesures.volume! < -11);
  });

  test('un passage noir est situé', async () => {
    const r = await trouve(video('noir', { image: "drawbox=color=black:t=fill:enable='between(t,3,5)'" }), [/Image noire de 3\.0\d s à 5\.0\d s/]);
    assert.equal(r.problemes.length, 1);
  });

  test('une image figée jusqu’à la fin est trouvée', async () => {
    await trouve(video('figee', { image: 'trim=duration=1,tpad=stop_mode=clone:stop_duration=7' }), [/Image figée de [01]\.\d\d s à 8\.00 s/]);
  });

  test('un long silence est situé', async () => {
    await trouve(video('silence', { audio: son("volume=4dB,volume=0:enable='between(t,2,6)'") }), [/Silence de [12]\.\d\d s à [56]\.\d\d s/]);
  });

  test('une mauvaise taille est signalée', async () => {
    await trouve(video('taille', { taille: '320x240' }), [/Taille 320x240 au lieu de 640x360/]);
  });

  test('un son trop fort est signalé', async () => {
    await trouve(video('fort', { audio: son('volume=18dB') }), [/Son trop fort/, /Crête réelle/]);
  });

  test('un son plus court que l’image est signalé', async () => {
    await trouve(video('court', { audio: son('volume=4dB', 6) }), [/Le son s’arrête à 6\.0\d s/]);
  });

  test('un son muet et un index en fin de fichier sont signalés', async () => {
    await trouve(video('muet', { audio: son('volume=0'), rapide: false }), [/entièrement muet/, /faststart/]);
  });

  test('un fichier absent lève une erreur claire', async () => {
    await assert.rejects(controler(join(dossier, 'rien.mp4')), /introuvable/);
  });
});

test('un modèle à moitié téléchargé est repéré', () => {
  const v = join(dossier, 'hf/hub/models--a--b');
  mkdirSync(join(v, 'snapshots/1'), { recursive: true });
  assert.match(etatModele('a/b', join(dossier, 'hf')).detail, /aucun fichier de poids/);
  writeFileSync(join(v, 'snapshots/1/model.safetensors'), 'x');
  assert.equal(etatModele('a/b', join(dossier, 'hf')).ok, true);
  writeFileSync(join(v, 'snapshots/1/model.safetensors.index.json'), JSON.stringify({ weight_map: { a: 'autre.safetensors' } }));
  assert.match(etatModele('a/b', join(dossier, 'hf')).detail, /poids manquants/);
  writeFileSync(join(v, 'x.incomplete'), '');
  assert.match(etatModele('a/b', join(dossier, 'hf')).detail, /incomplet/);
  assert.equal(etatModele('a/absent', join(dossier, 'hf')).ok, false);
});

test('le docteur répond sans lever d’erreur, chaque échec avec son aide', async () => {
  const r = await docteur();
  assert.ok(r.points.length > 15);
  assert.equal(r.ok, r.points.every((p) => p.ok));
  for (const p of r.points) assert.ok(p.nom && p.detail && (p.ok || p.aide), JSON.stringify(p));
});

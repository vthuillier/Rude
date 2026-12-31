// La commande `rude` comme Claude l'utilise, avec des médias fabriqués : sans modèle, en quelques secondes.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';

const stockage = mkdtempSync(join(tmpdir(), 'rude-e2e-'));
after(() => rmSync(stockage, { recursive: true, force: true }));
const dossier = join(stockage, 'demo');

function executer(programme: string, args: string[]): Promise<{ code: number; sortie: string; erreurs: string }> {
  return new Promise((fin) => {
    execFile(programme, args, { env: { ...process.env, RUDE_PROJETS: stockage }, maxBuffer: 1e8 }, (e, sortie, erreurs) =>
      fin({ code: e ? Number(e.code) || 1 : 0, sortie, erreurs }));
  });
}
const rude = (...args: string[]) => executer(resolve(import.meta.dirname, '../bin/rude'), args);
async function reussir<T = any>(...args: string[]): Promise<T> {
  const r = await rude(...args);
  assert.equal(r.code, 0, `rude ${args.join(' ')} : ${r.erreurs}`);
  return JSON.parse(r.sortie) as T;
}

test('de la création au MP4 contrôlé', async () => {
  await reussir('nouveau', 'demo', '--titre', 'Démo', '--format', 'short');
  const fab = (...a: string[]) => executer('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
  await Promise.all([
    fab('-f', 'lavfi', '-i', 'testsrc2=s=800x600', '-frames:v', '1', join(dossier, 'medias/fond.png')),
    fab('-f', 'lavfi', '-i', 'testsrc=s=640x360:r=24:d=1', '-pix_fmt', 'yuv420p', join(dossier, 'medias/clip.mp4')),
    fab('-f', 'lavfi', '-i', 'sine=f=220:d=2', join(dossier, 'medias/voix.wav')),
    fab('-f', 'lavfi', '-i', 'sine=f=440:d=1', join(dossier, 'medias/musique.wav')),
  ]);
  writeFileSync(join(dossier, 'medias/voix.wav.json'), JSON.stringify({
    fichier: 'voix.wav', outil: 'test', cree: '', demande: {}, duree: 2, texte: 'Bonjour à tous.', langue: 'fr',
    mots: [{ texte: 'Bonjour', debut: 0, fin: 0.6 }, { texte: 'à', debut: 0.7, fin: 0.8 }, { texte: 'tous.', debut: 0.9, fin: 1.5 }],
  }));
  writeFileSync(join(dossier, 'compteur.mjs'), 'export function dessiner(ctx, { p, largeur }) { ctx.fillStyle = "#0f0"; ctx.fillRect(0, 0, largeur * p, 20); }');
  const fichier = join(dossier, 'projet.json');
  const p = JSON.parse(readFileSync(fichier, 'utf8'));
  p.calques = [
    { id: 'fond', type: 'image', source: 'medias/fond.png', debut: 0, duree: 1.5, camera: { de: { zoom: 1, x: 0.5, y: 0.5 }, a: { zoom: 1.2, x: 0.6, y: 0.4 } } },
    { id: 'clip', type: 'video', source: 'medias/clip.mp4', debut: 1, duree: 2, entree: { effet: 'fondu', duree: 0.5 } },
    { id: 'titre', type: 'texte', texte: 'Été à Ōsaka', debut: 0, duree: 3, y: 0.3, police: 'Anton', animation: 'mots' },
    { id: 'barre', type: 'code', module: 'compteur.mjs', debut: 0, duree: 3 },
  ];
  p.sons = [
    { id: 'v', role: 'voix', source: 'medias/voix.wav', debut: 0.5 },
    { id: 'm', role: 'musique', source: 'medias/musique.wav', debut: 0, duree: 3, boucle: true, gain: -8, fonduSortie: 0.5 },
  ];
  writeFileSync(fichier, JSON.stringify(p));

  const st = await reussir('soustitrer', 'demo');
  assert.ok(st.segments >= 1);
  assert.equal(JSON.parse(readFileSync(join(dossier, 'soustitres/fr.json'), 'utf8')).segments[0].debut, 0.5);
  await reussir('exporter', 'demo', '--source', 'soustitres/fr.json', '--format', 'srt');
  assert.equal((await reussir('verifier', 'demo')).duree, 3);
  const [planche, rendu, large] = await Promise.all([
    reussir('apercu', 'demo', '--t', '0.5,1.5,2.5'),
    reussir('rendre', 'demo', '--brouillon'),
    reussir('rendre', 'demo', '--brouillon', '--format', 'youtube'),
  ]);
  assert.ok(existsSync(planche.fichier));
  assert.equal(rendu.duree, 3);
  assert.deepEqual([rendu.largeur, rendu.hauteur], [540, 960]);
  assert.deepEqual([large.largeur, large.hauteur], [960, 540]);
  assert.deepEqual(rendu.controle.problemes, []);
  writeFileSync(join(stockage, 'en.json'), JSON.stringify(Array.from({ length: st.segments }, () => 'Hello everyone.')));
  await reussir('traduire', 'demo', '--vers', 'en', '--textes', join(stockage, 'en.json'));
  const traduit = await reussir('rendre', 'demo', '--brouillon', '--sous-titres', 'soustitres/en.json');
  assert.match(traduit.fichier, /demo-1080x1920-en-brouillon\.mp4$/);
  assert.match(readFileSync(fichier, 'utf8'), /soustitres\/fr\.json/);
});

test('un clip ralenti dure plus longtemps, à la cadence du projet', async () => {
  const r = await reussir('ralentir', 'demo', '--source', 'medias/clip.mp4', '--vitesse', '0.5');
  assert.ok(Math.abs(r.duree - 2) < 0.15, `durée ${r.duree}`);
  assert.equal((await reussir('controler', r.chemin)).mesures.ips, 30);
});

test('les erreurs sont claires et sortent en code 1', async () => {
  for (const [args, attendu] of [
    [['inconnue'], /Commande inconnue/], [['rendre'], /Argument manquant/], [['rendre', 'absent'], /introuvable/],
    [['nouveau', 'x', '--taille', '3'], /taille/], [['musique', 'demo', '--prompt', 'x', '--fichier', 'x', '--duree', 'abc'], /nombre attendu/],
  ] as [string[], RegExp][]) {
    const r = await rude(...args);
    assert.equal(r.code, 1);
    assert.match(r.erreurs, attendu);
    assert.equal(r.sortie, '');
  }
});

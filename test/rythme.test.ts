import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { PisteSon, Rythme } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-rythme-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { instantSource, interpoler, sonA } = await import('../src/rendu/rythme.ts');
const { analyserRythme, lireRythme } = await import('../src/montage/rythme.ts');
const { creerProjet, ecrireProjet, lireProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { erreursDe } = await import('../src/noyau/validation.ts');
const { ffmpeg } = await import('../src/noyau/processus.ts');
const { apercu } = await import('../src/rendu/index.ts');
const { RACINE } = await import('../src/noyau/config.ts');

const piste = (reste: Partial<PisteSon> = {}): PisteSon => ({ id: 'm', role: 'musique', source: 'medias/m.wav', debut: 2, ...reste });
const proche = (vu: number, voulu: number, ecart = 1e-9) => assert.ok(Math.abs(vu - voulu) <= ecart, `${vu} au lieu de ${voulu}`);

test('le temps du montage se convertit en temps de la source', () => {
  assert.equal(instantSource(piste(), 10, 1.9), null);
  proche(instantSource(piste({ depart: 3 }), 10, 4.5)!.s, 5.5);
  assert.equal(instantSource(piste({ depart: 3 }), 10, 9), null, 'après la fin de la source');
  assert.equal(instantSource(piste({ duree: 1 }), 10, 3), null, 'après la durée de la piste');
  assert.equal(instantSource(piste({ depart: 10 }), 10, 2), null);
  // Boucle : la source reprend à `depart`, pas à 0.
  const boucle = instantSource(piste({ depart: 1, boucle: true }), 4, 2 + 7.5)!;
  proche(boucle.s, 2.5);
  assert.equal(boucle.tour, 2);
  assert.equal(instantSource(piste({ boucle: true, duree: 6 }), 4, 8), null);
});

test('les enveloppes sont interpolées entre deux mesures', () => {
  assert.equal(interpoler([0, 1, 0.5], 10, 0.05), 0.5);
  assert.equal(interpoler([0, 1, 0.5], 10, 0.15), 0.75);
  assert.equal(interpoler([0, 1, 0.5], 10, 9), 0.5);
  assert.equal(interpoler([], 10, 1), 0);
});

test('depuis le dernier temps : départ, boucle, et rien hors de la piste', () => {
  const enveloppe = [1, 1, 1, 1];
  const rythme: Rythme = {
    version: 1, source: 'medias/m.wav', taille: 0, modifie: 0, duree: 4, tempo: 60, temps: [0.5, 1.5, 2.5, 3.5], attaques: [], cadence: 1,
    enveloppes: { volume: enveloppe, graves: enveloppe, mediums: enveloppe, aigus: enveloppe },
  };
  const a = (p: PisteSon, t: number) => sonA(rythme, [2], p, t);
  proche(a(piste(), 3).depuisTemps, 0.5);
  assert.equal(a(piste(), 3.5).depuisTemps, 0);
  assert.equal(a(piste(), 2.2).depuisTemps, Infinity, 'avant le premier temps');
  assert.equal(a(piste(), 3).depuisAttaque, Infinity);
  assert.equal(a(piste({ depart: 1 }), 2.2).depuisTemps, Infinity, 'le temps d’avant `depart` n’a pas été entendu');
  // Tour suivant, avant son premier temps : le dernier du tour précédent (3,5 s, fin à 4 s).
  proche(a(piste({ boucle: true }), 6.2).depuisTemps, 0.7);
  proche(a(piste({ boucle: true, depart: 1 }), 5.2).depuisTemps, 0.7);
  proche(a(piste({ boucle: true }), 6.2).depuisAttaque, 2.2);
  assert.deepEqual(a(piste(), 1), { volume: 0, graves: 0, mediums: 0, aigus: 0, depuisTemps: Infinity, depuisAttaque: Infinity, tempo: 0 });
});

test('un calque code ne peut écouter qu’une piste qui existe', () => {
  const p = creerProjet('ids', 'ids', 'short');
  const calque = { id: 'c', type: 'code', module: 'm.ts', debut: 0, duree: 1, son: 'musique' };
  assert.match(erreursDe({ ...p, calques: [calque] })[0]!, /aucune piste « musique »/);
  assert.deepEqual(erreursDe({ ...p, calques: [calque], sons: [piste({ id: 'musique' })] }), []);
});

const sansPython = !existsSync(join(RACINE, 'python/rythme/.venv/bin/python')) && 'environnement python/rythme absent';

test('un clic régulier à 120 BPM est analysé, réutilisé, et arrive jusqu’au dessin', { skip: sansPython }, async (t) => {
  creerProjet('clic', 'clic', 'short');
  const media = (n: string) => join(dossierDe('clic'), 'medias', n);
  const son = (source: string, sortie: string, reste: string[] = []) => ffmpeg(['-f', 'lavfi', '-i', source, ...reste, media(sortie)]);
  // 30 ms de 1 kHz toutes les 0,5 s, à partir de 0,25 s.
  await son("aevalsrc='0.8*sin(2*PI*1000*t)*lt(mod(t+0.25,0.5),0.03)':s=48000:d=10", 'clic.wav');

  const court = await analyserRythme('clic', 'medias/clic.wav');
  assert.equal(court.reutilise, false);
  const r = lireRythme('clic', 'medias/clic.wav');
  t.diagnostic(`tempo trouvé : ${r.tempo} BPM, ${r.temps.length} temps, ${r.attaques.length} attaques ; premiers temps : ${r.temps.slice(0, 4).join(', ')}`);
  proche(r.tempo, 120, 1);
  assert.ok(r.temps.length >= 17, `${r.temps.length} temps`);
  for (const b of r.temps) proche(b - (0.25 + 0.5 * Math.round((b - 0.25) / 0.5)), 0, 0.02);
  assert.equal(r.enveloppes.volume.length, 600);
  assert.ok(Math.max(...r.enveloppes.mediums) === 1 && Math.max(...r.enveloppes.aigus) < 0.2);
  assert.equal((await analyserRythme('clic', 'medias/clic.wav')).reutilise, true);

  writeFileSync(join(dossierDe('clic'), 'temoin.ts'), "import { writeFileSync } from 'node:fs';\nexport function dessiner(_ctx, infos) { writeFileSync(infos.parametres.sortie, JSON.stringify(infos.son)); }\n");
  const sortie = join(dossier, 'vu.json');
  const p = lireProjet('clic');
  ecrireProjet({ ...p, format: { largeur: 320, hauteur: 568, ips: 30 }, sons: [piste({ id: 'm', source: 'medias/clic.wav', debut: 1 })],
    calques: [{ id: 'c', type: 'code', module: 'temoin.ts', debut: 2, duree: 3, son: 'm', parametres: { sortie } }] });
  // Instant 3 s du montage : 2 s dans la source.
  await apercu('clic', [3]);
  const vu = JSON.parse(readFileSync(sortie, 'utf8'));
  proche(vu.depuisTemps, 2 - r.temps.filter((b) => b <= 2.0005).at(-1)!, 1e-6);
  assert.equal(vu.tempo, r.tempo);

  // La source change : l'analyse est périmée, et le rendu dit quoi lancer.
  await ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '3', media('clic.wav')]);
  await assert.rejects(apercu('clic', [3]), /périmée.*rude rythme clic --son medias\/clic\.wav/s);
});

test('silence, son très court et fichiers sans son', { skip: sansPython }, async () => {
  creerProjet('bords', 'bords', 'short');
  const media = (n: string) => join(dossierDe('bords'), 'medias', n);
  await ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '4', media('silence.wav')]);
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=f=440:d=0.02', media('court.wav')]);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=64x64:d=1', media('muet.mp4')]);
  const silence = await analyserRythme('bords', 'medias/silence.wav');
  assert.deepEqual([silence.tempo, silence.temps], [0, 0]);
  const r = lireRythme('bords', 'medias/silence.wav');
  assert.deepEqual([r.attaques.length, Math.max(...r.enveloppes.volume), r.enveloppes.volume.length], [0, 0, 240]);
  assert.equal((await analyserRythme('bords', 'medias/court.wav')).temps, 0);
  await assert.rejects(analyserRythme('bords', 'medias/muet.mp4'), /Aucune piste audio/);
  await assert.rejects(analyserRythme('bords', 'medias/rien.wav'), /introuvable/);
  writeFileSync(media('faux.wav'), 'pas un son');
  await assert.rejects(analyserRythme('bords', 'medias/faux.wav'), /illisible/);
});

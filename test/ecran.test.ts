import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { CalqueVideo } from '../src/noyau/types.ts';
import { filmer, H, L, SCENES, type Scene } from './donnees/captures-ecran.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-ecran-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { analyserEcran, auMontage, camera, monterEcran, placer, poseDe, troncons, visible } = await import('../src/montage/ecran.ts');
const { creerProjet, lireProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { importer } = await import('../src/montage/index.ts');
const { rendre, apercu } = await import('../src/rendu/index.ts');
const { lancer } = await import('../src/noyau/processus.ts');

const film = (n: string) => join(dossier, `${n}.mp4`);
before(async () => {
  await Promise.all(Object.entries(SCENES).map(([n, s]) => filmer((n === 'editeur' ? { ...s, son: [8.5, 9.8] } : s) as Scene, film(n))));
});

/** La boîte trouvée couvre la vraie, et ne déborde pas de plus de `marge` pixels. */
function colle(b: { x: number; y: number; l: number; h: number }, v: [number, number, number, number], marge: number) {
  const ecarts = [b.x - v[0], b.y - v[1], b.x + b.l - v[0] - v[2], b.y + b.h - v[1] - v[3]].map((e, i) => Math.abs(e) * (i % 2 ? H : L));
  assert.ok(Math.max(...ecarts) <= marge, `boîte à ${Math.max(...ecarts).toFixed(0)} px de la vraie : ${JSON.stringify(b)}`);
}

test('frappe retrouvée à sa place ; curseur de texte et horloge ignorés', async () => {
  const a = await analyserEcran(film('editeur'), 'editeur');
  assert.equal(a.actions.length, 2, JSON.stringify(a.actions));
  SCENES.editeur!.actions.forEach((v, i) => {
    assert.ok(a.actions[i]!.debut >= v.t[0] - 0.6 && a.actions[i]!.debut <= v.t[0] + 0.3, `début ${a.actions[i]!.debut}`);
    // La boîte vraie est large d'un texte estimé : l'écart toléré vaut quelques caractères.
    colle(a.actions[i]!.boite, v.boite, 130);
  });
  assert.ok(a.clignotants.length >= 1);
  assert.equal(a.curseur.fiable, false, 'aucun curseur de souris ici : ne pas en inventer');
  assert.equal(a.sons.length, 1);
  assert.ok(Math.abs(a.sons[0]![0] - 8.5) < 0.15 && Math.abs(a.sons[0]![1] - 9.8) < 0.15);
});

test('formulaire et menus : curseur suivi, clics au bon endroit et au bon moment', async () => {
  for (const [n, erreurs] of [['formulaire', 0], ['menus', 0]] as const) {
    const a = await analyserEcran(film(n), n), s = SCENES[n]!;
    assert.ok(a.curseur.fiable, n);
    const ecarts = a.curseur.positions.map((p) => { const [x, y] = s.curseur!(p.t); return Math.hypot(p.x * L - x, p.y * H - y); }).sort((x, y) => x - y);
    assert.ok(ecarts[ecarts.length >> 1]! < 12, `${n} : erreur médiane ${ecarts[ecarts.length >> 1]} px`);
    const vrais = s.clics.filter((v) => a.clics.some((c) => Math.abs(c.t - v.t) < 0.4 && Math.hypot(c.x * L - v.x, c.y * H - v.y) < 20));
    assert.equal(vrais.length, s.clics.length, `${n} : ${JSON.stringify(a.clics)}`);
    assert.equal(a.clics.length - vrais.length, erreurs, `${n} : faux clics ${JSON.stringify(a.clics)}`);
  }
});

test('une vidéo qui joue n’attire pas la caméra, un défilement reste en vue large', async () => {
  const v = await analyserEcran(film('video'), 'video');
  assert.equal(v.videos.length, 1);
  colle(v.videos[0]!, [1150 / L, 120 / H, 700 / L, 400 / H], 40);
  assert.equal(v.actions.length, 1, JSON.stringify(v.actions));
  colle(v.actions[0]!.boite, SCENES.video!.actions[0]!.boite, 70);
  assert.deepEqual(v.mouvements, [[0.1, 14]], 'l’écran vit tant que la vidéo joue');
  const d = await analyserEcran(film('defilement'), 'defilement');
  assert.ok(d.actions.some((a) => a.genre === 'defilement'));
  assert.ok(d.actions.every((a) => a.genre !== 'local'));
});

test('temps morts : coupés, accélérés ou gardés, sans rogner ce qui bouge ni ce qui se dit', () => {
  const a = { duree: 20, mouvements: [[2, 5], [14, 16]] as [number, number][], sons: [[8, 10]] as [number, number][] } as Parameters<typeof troncons>[0];
  const coupe = troncons(a, 'couper', 30);
  assert.deepEqual(coupe.map((p) => [+p.de.toFixed(2), +p.a.toFixed(2)]), [[0, 5.8], [7.6, 10.8], [13.6, 17.5]]);
  for (const p of coupe.slice(1)) assert.ok(Math.abs(p.debut - (coupe[coupe.indexOf(p) - 1]!.debut + coupe[coupe.indexOf(p) - 1]!.a - coupe[coupe.indexOf(p) - 1]!.de)) < 1e-9, 'bout à bout');
  assert.ok(Math.abs(auMontage(coupe, 9) - (5.8 + 1.4)) < 0.05, String(auMontage(coupe, 9)));
  const vite = troncons(a, 'accelerer', 30);
  assert.ok(vite.some((p) => p.vitesse > 4));
  assert.ok(vite.every((p) => p.vitesse === 1 || (p.de >= 5.8 - 1e-6 && p.a <= 7.6 + 1e-6) || (p.de >= 10.8 - 1e-6 && p.a <= 13.6 + 1e-6) || p.de >= 17.5 - 1e-6));
  assert.deepEqual(troncons(a, 'garder', 30).map((p) => [p.de, p.a]), [[0, 20]]);
});

test('caméra : pas de navette, vue large quand l’action s’étale, jamais de vide au bord', () => {
  const carte = placer({ largeur: 1920, hauteur: 1080 }, { largeur: 1080, hauteur: 1920 }, false);
  const act = (t: number, x: number, y: number) => ({ debut: t, fin: t + 1, boite: { x, y, l: 0.1, h: 0.05 }, genre: 'local' as const });
  // Deux endroits visités tour à tour, à 2 s d'intervalle : un seul zoom, ou la vue large, mais pas d'aller-retour.
  const navette = camera([act(2, 0.05, 0.1), act(4, 0.8, 0.8), act(6, 0.05, 0.1), act(8, 0.8, 0.8), act(10, 0.05, 0.1)], carte, 2.8, 15);
  assert.ok(navette.length <= 2, JSON.stringify(navette));
  // Deux frappes voisines : un zoom, puis le retour en vue large à la fin.
  const calme = camera([act(2, 0.3, 0.3), act(4, 0.36, 0.3)], carte, 2.8, 12);
  assert.equal(calme.length, 2);
  assert.ok(calme[0]!.vue.e > 2 && calme[1]!.vue.e === 1);
  for (const v of [calme[0]!.vue, { e: 2.8, cx: 0.02, cy: 0.98 }, { e: 1.9, cx: 0.99, cy: 0.5 }]) {
    const p = poseDe(v, carte), l = carte.l * v.e, z = visible(v, carte);
    assert.ok(l <= 1 || (p.x - l / 2 <= 1e-9 && p.x + l / 2 >= 1 - 1e-9), 'pas de vide sur les côtés');
    assert.ok(v.cx >= z.x && v.cx <= z.x + z.l && v.cy >= z.y - 1e-9 && v.cy <= z.y + z.h + 1e-9, 'le point visé est à l’écran');
  }
});

test('monter-ecran : calques ordinaires, son synchrone, texte agrandi à l’image', async () => {
  creerProjet('demo', 'Démo', 'short');
  await importer('demo', [film('editeur')]);
  const r = await monterEcran('demo', { source: 'medias/editeur.mov' });
  assert.equal(r.coupes, 1);
  assert.ok(r.duree < 16 && r.duree > 11, String(r.duree));
  assert.ok(r.zooms.some((z) => z.zoom > 2.4));
  const p = lireProjet('demo');
  const videos = p.calques.filter((c): c is CalqueVideo => c.type === 'video');
  assert.equal(videos.length, 2);
  assert.ok(videos.every((c) => c.gain === 0 && c.cles?.echelle?.length));
  // Relancé : les calques sont remplacés, pas empilés.
  await monterEcran('demo', { source: 'medias/editeur.mov' });
  assert.equal(lireProjet('demo').calques.length, p.calques.length);

  // En vue large le coin du cadre montre le fond ; zoomé, l'écran le couvre.
  const vert = async (t: number) => {
    const { fichier } = await apercu('demo', [t]);
    const image = await loadImage(fichier), x = createCanvas(image.width, image.height).getContext('2d');
    x.drawImage(image, 0, 0);
    return x.getImageData(Math.round(image.width * 0.02), Math.round(image.height * 0.6), 1, 1).data;
  };
  const large = await vert(0.3), serre = await vert(3);
  assert.ok(large[2]! > 60, `fond violet attendu : ${large}`);
  assert.ok(serre[2]! < 45, `écran sombre attendu : ${serre}`);

  // Le son parlé (8,5 s dans la capture) tombe où la source l'a mené.
  const deuxieme = videos[1]!;
  const attendu = deuxieme.debut + 8.5 - deuxieme.depart!;
  const { fichier } = await rendre('demo', { brouillon: true });
  const { erreurs } = await lancer('ffmpeg', ['-hide_banner', '-i', fichier, '-af', 'silencedetect=n=-30dB:d=0.3', '-f', 'null', '-']);
  const fin = Number(/silence_end: ([\d.]+)/.exec(erreurs)?.[1]);
  assert.ok(Math.abs(fin - attendu) < 0.1, `son à ${fin} s, attendu à ${attendu}`);
});

test('refus clairs, et --zoom 1 laisse l’écran fixe', async () => {
  creerProjet('fixe', 'Fixe', 'youtube');
  await importer('fixe', [film('menus')]);
  await assert.rejects(monterEcran('fixe', { source: 'medias/menus.mov', tempsMorts: 'x' }), /temps-morts/);
  await assert.rejects(monterEcran('fixe', { source: 'medias/rien.mov' }), /introuvable/);
  await monterEcran('fixe', { source: 'medias/menus.mov', zoom: 1, ondes: true });
  const p = lireProjet('fixe');
  assert.ok(p.calques.filter((c) => c.type === 'video').every((c) => !c.cles));
  assert.equal(p.calques.filter((c) => c.id.includes('onde')).length, 2);
  assert.ok(dossierDe('fixe'));
});

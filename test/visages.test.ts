import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Analyse, CleCadre } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-visages-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, ecrireProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { ffmpeg, lancer, sonder } = await import('../src/noyau/processus.ts');
const { visages, cadreVisage, visagePrincipal } = await import('../src/montage/visages.ts');
const { detourerVideo } = await import('../src/generation/detourage-video.ts');
const { fenetreA, fenetreDeBase } = await import('../src/rendu/cadre.ts');
const { charger } = await import('../src/rendu/montage.ts');
const { Scene } = await import('../src/rendu/scene.ts');

/** Homme imaginaire généré par `rude image` : ce n'est le portrait de personne. */
const PORTRAIT = new URL('./donnees/personne-fictive.jpg', import.meta.url).pathname;

const source = { largeur: 1280, hauteur: 720 }, vertical = { largeur: 1080, hauteur: 1920 };
const IMAGE = { l: 800, h: 458, y: 180 };
/** Bord gauche de la photo dans la vidéo : immobile (avec de petits mouvements), traversée, immobile. */
function gauche(t: number): number {
  if (t < 2.5) return 40 + 8 * Math.sin(2 * Math.PI * t * 0.8);
  if (t < 4.5) { const p = (t - 2.5) / 2; return 40 + 400 * p * p * (3 - 2 * p); }
  return 440;
}
const expression = 'if(lt(t,2.5), 40+8*sin(2*PI*t*0.8), if(lt(t,4.5), 40+400*pow((t-2.5)/2,2)*(3-2*(t-2.5)/2), 440))';

const film = join(dossier, 'promenade.mp4');
let repere: Analyse['visages'][number];
let trouves: Analyse['visages'];

before(async () => {
  mkdirSync(dossier, { recursive: true });
  await ffmpeg([
    '-f', 'lavfi', '-i', 'color=0x6b6f76:s=1280x720:r=30:d=7', '-loop', '1', '-framerate', '30', '-t', '7', '-i', PORTRAIT, '-f', 'lavfi', '-i', 'sine=f=300:d=7',
    '-filter_complex', `[1]scale=${IMAGE.l}:${IMAGE.h}[p];[0][p]overlay=x='${expression}':y=${IMAGE.y}:eval=frame,format=yuv420p[v]`,
    '-map', '[v]', '-map', '2:a', '-shortest', '-c:v', 'libx264', '-crf', '16', '-c:a', 'aac', film,
  ]);
  const [fixe] = await visages(PORTRAIT);
  assert.ok(fixe, 'visage du portrait introuvable');
  repere = fixe;
  trouves = await visages(film);
});

const veriteX = (t: number) => (gauche(t) + repere.x * IMAGE.l) / source.largeur;
const veriteY = () => (IMAGE.y + repere.y * IMAGE.h) / source.hauteur;

test('le visage trouvé suit la trajectoire connue', (t) => {
  assert.ok(trouves.length >= 33 && trouves.length <= 37, `${trouves.length} mesures pour 7 s`);
  const ecarts = trouves.map((v) => Math.hypot((v.x - veriteX(v.t)) * source.largeur, (v.y - veriteY()) * source.hauteur));
  const moyenne = ecarts.reduce((a, b) => a + b, 0) / ecarts.length, pire = Math.max(...ecarts);
  t.diagnostic(`écart à la vérité : ${moyenne.toFixed(2)} px en moyenne, ${pire.toFixed(2)} px au pire (visage de ${Math.round(repere.hauteur * IMAGE.h)} px)`);
  assert.ok(moyenne < 6 && pire < 20, `moyenne ${moyenne}, pire ${pire}`);
});

/** Fenêtre à chaque image, comme le moteur la calcule. */
function trajet(cles: CleCadre[], duree: number) {
  const base = fenetreDeBase({ l: vertical.largeur, h: vertical.hauteur }, source);
  return Array.from({ length: Math.round(duree * 30) }, (_, n) => fenetreA(cles, n / 30, base));
}

test('le recadrage vertical est calme, fluide et garde le regard en haut', (t) => {
  const cles = cadreVisage(trouves, { depart: 0, duree: 7, source, cadre: vertical });
  const images = trajet(cles, 7);
  const centres = images.map((f) => f.x + f.l / 2);
  const l = images[0]!.l;
  // Zone morte : les petits balancements du début ne font pas bouger la caméra (au plus 2 px de source).
  const debut = centres.slice(0, 45);
  assert.ok((Math.max(...debut) - Math.min(...debut)) * source.largeur < 2, `la caméra bouge : ${debut}`);
  let vitesse = 0, acoup = 0, excentre = 0;
  for (let n = 1; n < centres.length; n++) {
    vitesse = Math.max(vitesse, Math.abs(centres[n]! - centres[n - 1]!) * source.largeur);
    if (n > 1) acoup = Math.max(acoup, Math.abs(centres[n]! - 2 * centres[n - 1]! + centres[n - 2]!) * source.largeur);
    excentre = Math.max(excentre, Math.abs(veriteX(n / 30) - centres[n]!) / l);
    const f = images[n]!;
    const yeux = (veriteY() - 0.1 * repere.hauteur * (IMAGE.h / source.hauteur) - f.y) / f.h;
    assert.ok(yeux > 0.22 && yeux < 0.45, `regard à ${yeux.toFixed(2)} de la hauteur, image ${n}`);
  }
  t.diagnostic(`${cles.length} clés ; vitesse maximale ${vitesse.toFixed(1)} px/image, à-coup ${acoup.toFixed(2)} px ; visage au plus à ${(100 * excentre).toFixed(0)} % du centre`);
  assert.ok(cles.length <= 8, `${cles.length} clés`);
  assert.ok(vitesse < 16 && acoup < 1.2, `vitesse ${vitesse}, à-coup ${acoup}`);
  assert.ok(excentre < 0.25, `visage trop excentré : ${excentre}`);
  assert.ok(Math.abs(centres.at(-1)! - veriteX(7)) < 0.09 * l);
});

test('un extrait repart de zéro, et sans visage le cadre reste au centre', () => {
  const extrait = cadreVisage(trouves, { depart: 5, duree: 1.5, source, cadre: vertical, zoom: 1.2 });
  assert.equal(extrait.length, 1, JSON.stringify(extrait));
  assert.equal(extrait[0]!.t, 0);
  assert.equal(extrait[0]!.zoom, 1.2);
  assert.ok(Math.abs(extrait[0]!.x - veriteX(5.5)) < 0.03);
  assert.deepEqual(cadreVisage([], { depart: 0, duree: 3, source, cadre: vertical }), [{ t: 0, zoom: 1, x: 0.5, y: 0.5 }]);
});

test('un saut du sujet donne une coupe franche, et le visage principal l’emporte', () => {
  const mesure = (t: number, x: number) => ({ t, x, y: 0.4, largeur: 0.1, hauteur: 0.18 });
  const saut = Array.from({ length: 30 }, (_, i) => mesure(i / 5, i < 15 ? 0.25 : 0.75));
  const cles = cadreVisage(saut, { depart: 0, duree: 6, source, cadre: vertical });
  assert.equal(cles.length, 3, JSON.stringify(cles));
  assert.ok(cles[2]!.t - cles[1]!.t < 0.002 && cles[2]!.x - cles[1]!.x > 0.4);

  const detection = (x: number, taille: number) => ({ x, y: 0.4, largeur: taille * 0.6, hauteur: taille, confiance: 0.9 });
  // Un passant plus petit, et une détection isolée plus grande : ni l'un ni l'autre ne prend la place.
  const suivi = visagePrincipal(Array.from({ length: 20 }, (_, i) => ({
    t: i / 5, visages: [detection(0.1 + i * 0.01, 0.08), detection(0.6, 0.2), ...(i === 7 ? [detection(0.9, 0.3)] : [])],
  })));
  assert.equal(suivi.length, 20);
  assert.ok(suivi.every((v) => v.x === 0.6));
});

test('détourage : transparence, cadence, nombre d’images et son conservés, lisible par le moteur', async (t) => {
  const p = creerProjet('detoure', 'detoure', 'youtube');
  const rush = join(dossierDe('detoure'), 'medias/rush.mp4');
  // Portrait plein cadre, avec un grain qui change à chaque image : le masque ne doit pas grésiller.
  await ffmpeg(['-loop', '1', '-framerate', '30', '-t', '2', '-i', PORTRAIT, '-f', 'lavfi', '-i', 'sine=f=300:d=2', '-vf', 'scale=1280:734,crop=1280:720,noise=alls=5:allf=t,format=yuv420p', '-shortest', '-c:v', 'libx264', '-crf', '16', '-c:a', 'aac', rush]);
  const depart = performance.now();
  const media = await detourerVideo('detoure', { source: 'medias/rush.mp4', depart: 0.5, duree: 1 });
  t.diagnostic(`détourage : ${(30 / ((performance.now() - depart) / 1000)).toFixed(1)} images/s en 720p, compilation et attente du verrou comprises`);
  assert.equal(media.source, 'medias/rush-detoure.mov');
  const infos = await sonder(media.chemin);
  assert.deepEqual([infos.video!.largeur, infos.video!.hauteur, infos.video!.ips, infos.audio?.codec], [1280, 720, 30, 'pcm_s16le']);
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', media.chemin, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
  const taille = 1280 * 720 * 4;
  assert.equal(sortie.length / taille, 30, 'nombre d’images');
  const alpha = (n: number, x: number, y: number) => sortie[n * taille + (Math.round(y * 719) * 1280 + Math.round(x * 1279)) * 4 + 3]!;
  assert.ok(alpha(10, 0.02, 0.03) < 8 && alpha(10, 0.98, 0.03) < 8, 'fond transparent');
  assert.ok(alpha(10, repere.x, repere.y) > 248, 'visage opaque');
  let change = 0;
  for (let i = 3; i < taille; i += 4) change += Math.abs(sortie[20 * taille + i]! - sortie[21 * taille + i]!);
  t.diagnostic(`transparence d’une image à l’autre sur un plan fixe : ${(change / (taille / 4)).toFixed(3)} niveau sur 255 en moyenne`);
  assert.ok(change / (taille / 4) < 0.5);

  ecrireProjet({ ...p, format: { largeur: 640, hauteur: 360, ips: 30 }, fond: '#0000ff', calques: [{ id: 'v', type: 'video', source: media.source, debut: 0, duree: 1 }] });
  const scene = new Scene(await charger('detoure'));
  const pixels = (await scene.image(10)).data();
  scene.liberer();
  const en = (x: number, y: number) => [...pixels.subarray((Math.round(y * 359) * 640 + Math.round(x * 639)) * 4).subarray(0, 3)];
  const fond = en(0.02, 0.03);
  assert.ok(fond[0]! < 6 && fond[1]! < 6 && fond[2]! > 249, `fond du projet visible : ${fond}`);
  assert.ok(en(repere.x, repere.y)[0]! > 60, 'la personne est là');
  assert.ok(existsSync(`${media.chemin}.json`));
});

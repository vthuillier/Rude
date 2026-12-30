import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Calque, CleCadre, Etalonnage } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-cadre-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, ecrireProjet } = await import('../src/noyau/projet.ts');
const { ffmpeg, lancer } = await import('../src/noyau/processus.ts');
const { charger } = await import('../src/rendu/montage.ts');
const { Scene } = await import('../src/rendu/scene.ts');
const { rendre } = await import('../src/rendu/index.ts');
const { fenetreA, fenetreDeBase } = await import('../src/rendu/cadre.ts');
const { creerLut, appliquerLut } = await import('../src/rendu/etalonnage.ts');

const L = 270, H = 480;
const media = (n: string) => join(dossier, n);
/** Disque blanc centré en (U, V) d'une source 16:9 noire. */
const U = 0.62, V = 0.45;

before(async () => {
  mkdirSync(dossier, { recursive: true });
  const disque = `color=black:s=1280x720:r=30:d=4,format=gray,geq=lum='255*clip((30-hypot(X-${U * 1280}+0.5\\,Y-${V * 720}+0.5))/3+0.5\\,0\\,1)',format=yuv420p`;
  const aplat = 'color=0x8c6450:s=320x180:r=30:d=1,format=rgba';
  await Promise.all([
    ffmpeg(['-f', 'lavfi', '-i', disque, '-c:v', 'libx264', '-crf', '8', media('disque.mp4')]),
    ffmpeg(['-f', 'lavfi', '-i', aplat, '-frames:v', '1', media('peau.png')]),
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x180', '-frames:v', '1', media('mire.png')]),
    ffmpeg(['-f', 'lavfi', '-i', 'color=0x8c6450:s=320x180:r=30:d=1,scale=out_color_matrix=bt709,format=yuv420p', '-colorspace', 'bt709', '-c:v', 'libx264', '-qp', '0', media('peau.mp4')]),
    ffmpeg(['-f', 'lavfi', '-i', 'color=black@0:s=100x100:r=30:d=1,format=rgba,drawbox=x=0:y=0:w=50:h=100:color=0x808080@1:t=fill:replace=1', '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', media('alpha.mov')]),
  ]);
  const cube = ['LUT_3D_SIZE 2'];
  for (let i = 0; i < 8; i++) cube.push(`${i & 1} ${(i >> 1) & 1} ${(i >> 2) & 1}`);
  writeFileSync(media('identite.cube'), cube.join('\n'));
  writeFileSync(media('inverse.cube'), [cube[0], ...cube.slice(1).map((l) => l.split(' ').map((v) => 1 - Number(v)).join(' '))].join('\n'));
  writeFileSync(media('casse.cube'), 'LUT_3D_SIZE 3\n0 0 0\n');
});

let numero = 0;
async function scene(calques: Calque[], fond = '#000000') {
  const nom = `c${++numero}`;
  const p = creerProjet(nom, nom, 'short');
  ecrireProjet({ ...p, fond, format: { largeur: L, hauteur: H, ips: 30 }, calques });
  const m = await charger(nom);
  return { nom, s: new Scene(m), m };
}
const video = (source: string, reste: object = {}): Calque => ({ id: 'v', type: 'video', source: media(source), debut: 0, duree: 3, ...reste });
const image = (source: string, reste: object = {}): Calque => ({ id: 'i', type: 'image', source: media(source), debut: 0, duree: 1, ...reste });

/** Pixels RGBA de l'image n. */
async function prendre(s: InstanceType<typeof Scene>, n = 0): Promise<Buffer> {
  return Buffer.from((await s.image(n)).data());
}
const pixel = (d: Buffer, x: number, y: number) => [...d.subarray((y * L + x) * 4, (y * L + x) * 4 + 3)];
async function couleur(c: Calque, x = L / 2, y = H / 2, fond?: string) {
  const { s } = await scene([c], fond);
  const d = await prendre(s);
  s.liberer();
  return pixel(d, x, y);
}

/** Centre de gravité de la clarté : la position du disque, au centième de pixel. */
function barycentre(d: Buffer) {
  let p = 0, sx = 0, sy = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < L; x++) {
      const v = d[(y * L + x) * 4]!;
      if (v < 8) continue;
      p += v; sx += v * (x + 0.5); sy += v * (y + 0.5);
    }
  }
  return { x: sx / p, y: sy / p };
}

test('le point visé arrive au centre de la boîte', async () => {
  const { s } = await scene([video('disque.mp4', { cadre: [{ t: 0, zoom: 2, x: U, y: V }] })]);
  const c = barycentre(await prendre(s, 10));
  s.liberer();
  assert.ok(Math.hypot(c.x - L / 2, c.y - H / 2) < 0.6, `disque en ${c.x}, ${c.y}`);
});

test('un point visé près d’un bord ne laisse jamais de bord vide', async () => {
  const cles: CleCadre[] = [{ t: 0, zoom: 1, x: 0, y: 0 }, { t: 1, zoom: 3, x: 1, y: 1, courbe: 'elastique' }, { t: 2, zoom: 1, x: 1, y: 0, courbe: 'rebond' }];
  const { s } = await scene([video('disque.mp4', { cadre: cles })], '#ff00ff');
  for (let n = 0; n < 90; n += 3) {
    const d = await prendre(s, n);
    for (const [x, y] of [[0, 0], [L - 1, 0], [0, H - 1], [L - 1, H - 1]] as const) {
      const [r, g, b] = pixel(d, x, y);
      assert.ok(!(r! > 60 && g! < 40 && b! > 60), `fond visible en ${x},${y} à l'image ${n}`);
    }
  }
  s.liberer();
  const base = fenetreDeBase({ l: L, h: H }, { largeur: 1280, hauteur: 720 });
  for (let t = 0; t < 2.5; t += 0.01) {
    const f = fenetreA(cles, t, base);
    assert.ok(f.x >= -1e-9 && f.y >= -1e-9 && f.x + f.l <= 1 + 1e-9 && f.y + f.h <= 1 + 1e-9, `fenêtre hors source à ${t}`);
  }
});

test('un zoom lent avance au dixième de pixel près, image par image', async (t) => {
  // Trois secondes pour une vingtaine de pixels : un arrondi à l'entier se verrait aussitôt.
  const cles: CleCadre[] = [{ t: 0, zoom: 1.6, x: 0.6, y: 0.46 }, { t: 3, zoom: 2.2, x: 0.63, y: 0.47, courbe: 'douce' }];
  const { s } = await scene([video('disque.mp4', { cadre: cles })]);
  const base = fenetreDeBase({ l: L, h: H }, { largeur: 1280, hauteur: 720 });
  let pire = 0, somme = 0, secousse = 0;
  const xs: number[] = [];
  for (let n = 0; n < 90; n++) {
    const c = barycentre(await prendre(s, n));
    const f = fenetreA(cles, n / 30, base);
    const ex = c.x - ((U - f.x) / f.l) * L, ey = c.y - ((V - f.y) / f.h) * H;
    const e = Math.hypot(ex, ey);
    pire = Math.max(pire, e); somme += e;
    xs.push(c.x);
  }
  s.liberer();
  for (let n = 2; n < xs.length; n++) secousse = Math.max(secousse, Math.abs(xs[n]! - 2 * xs[n - 1]! + xs[n - 2]!));
  t.diagnostic(`écart à la théorie : ${(somme / 90).toFixed(3)} px en moyenne, ${pire.toFixed(3)} px au pire ; à-coup maximal ${secousse.toFixed(3)} px`);
  assert.ok(pire < 0.35, `écart ${pire}`);
  assert.ok(secousse < 0.3, `à-coup ${secousse}`);
});

test('étalonnage à zéro : image strictement identique', async () => {
  for (const calque of [image, video]) {
    const source = calque === image ? 'mire.png' : 'disque.mp4';
    const [a, b] = await Promise.all([undefined, { exposition: 0, contraste: 0, saturation: 0, temperature: 0, vignette: 0 }].map(async (e) => {
      const { s } = await scene([calque(source, e ? { etalonnage: e } : {})]);
      const d = await prendre(s, 3);
      s.liberer();
      return d;
    }));
    assert.ok(a!.equals(b!), source);
  }
});

test('exposition, température, contraste et saturation vont dans le bon sens, pareil pour image et vidéo', async () => {
  const neutre = await couleur(image('peau.png'));
  const avec = (e: Etalonnage, calque = image, source = 'peau.png') => couleur(calque(source, { etalonnage: e }));
  const clair = await avec({ exposition: 0.3 }), sombre = await avec({ exposition: -0.3 });
  assert.ok(clair.every((v, i) => v > neutre[i]! + 8) && sombre.every((v, i) => v < neutre[i]! - 8), `${sombre} < ${neutre} < ${clair}`);
  const chaud = await avec({ temperature: 0.4 }), froid = await avec({ temperature: -0.4 });
  assert.ok(chaud[0]! > neutre[0]! && chaud[2]! < neutre[2]!, `chaud ${chaud}`);
  assert.ok(froid[0]! < neutre[0]! && froid[2]! > neutre[2]!, `froid ${froid}`);
  const gris = await avec({ saturation: -1 });
  assert.ok(Math.max(...gris) - Math.min(...gris) <= 2, `gris ${gris}`);
  const vif = await avec({ saturation: 0.3 });
  const ecart = (c: number[]) => c[0]! - c[2]!;
  assert.ok(ecart(vif) > ecart(neutre) && ecart(vif) < ecart(neutre) * 1.2, `la peau bouge peu : ${neutre} -> ${vif}`);
  const contraste = await avec({ contraste: 0.5 });
  assert.ok(contraste[1]! !== neutre[1]!);
  const tout: Etalonnage = { exposition: 0.2, contraste: 0.3, saturation: 0.2, temperature: 0.2 };
  const [i, v] = [await avec(tout), await avec(tout, video, 'peau.mp4')];
  const [i0, v0] = [neutre, await couleur(video('peau.mp4'))];
  i.forEach((x, k) => assert.ok(Math.abs(x - i0[k]! - (v[k]! - v0[k]!)) <= 3, `image ${i0}->${i}, vidéo ${v0}->${v}`));
});

test('tables .cube : identité sans effet, inversion visible, table cassée refusée', async () => {
  for (const [calque, source] of [[image, 'mire.png'], [video, 'peau.mp4']] as const) {
    const { s: a } = await scene([calque(source)]);
    const { s: b } = await scene([calque(source, { etalonnage: { lut: media('identite.cube') } })]);
    const [x, y] = [await prendre(a), await prendre(b)];
    a.liberer(); b.liberer();
    let pire = 0;
    for (let k = 0; k < x.length; k++) pire = Math.max(pire, Math.abs(x[k]! - y[k]!));
    assert.ok(pire <= 1, `${source} : écart ${pire}`);
    const [n, inverse] = [await couleur(calque(source)), await couleur(calque(source, { etalonnage: { lut: media('inverse.cube') } }))];
    n.forEach((v, k) => assert.ok(Math.abs(inverse[k]! - (255 - v)) <= 3, `${n} inversé en ${inverse}`));
  }
  await assert.rejects(scene([image('peau.png', { etalonnage: { lut: media('casse.cube') } })]), /calque « i ».*cube invalide/s);
  await assert.rejects(scene([image('peau.png', { etalonnage: { lut: 'absente.cube' } })]), /calque « i ».*absente\.cube/s);
  const pixels = new Uint8ClampedArray([10, 20, 30, 0, 200, 100, 50, 128]);
  appliquerLut(creerLut({ exposition: 0.5 }, null)!, pixels);
  assert.deepEqual([pixels[0], pixels[3], pixels[7]], [10, 0, 128], 'la transparence ne bouge pas');
});

test('vignette et étalonnage respectent la transparence', async () => {
  const c = video('alpha.mov', { cadrage: 'contenir', etalonnage: { vignette: 1, exposition: 0.3 } });
  const { s } = await scene([c], '#0000ff');
  const d = await prendre(s);
  s.liberer();
  // Boîte carrée de 270 de côté au milieu : gris à gauche, transparent à droite.
  const bord = pixel(d, 4, H / 2 - 130), centre = pixel(d, 130, H / 2);
  assert.ok(centre[0]! > 140, `centre éclairci ${centre}`);
  assert.ok(bord[0]! < centre[0]! - 50, `coin assombri ${bord}`);
  assert.deepEqual(pixel(d, L - 3, H / 2 - 130), [0, 0, 255], 'le fond à travers la transparence reste intact');
});

test('cadre et étalonnage : aperçu, brouillon et rendu final concordent', async () => {
  const c = video('disque.mp4', { duree: 1, cadre: [{ t: 0, zoom: 1.5, x: U, y: V }], etalonnage: { temperature: 0.5, exposition: -0.4 } });
  const { nom, s } = await scene([c]);
  const apercu = barycentre(await prendre(s, 15));
  const centre = pixel(await prendre(s, 15), Math.round(apercu.x), Math.round(apercu.y));
  s.liberer();
  for (const brouillon of [true, false]) {
    const r = await rendre(nom, { brouillon });
    const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', r.fichier, '-frames:v', '1', '-vf', `scale=${L}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
    const b = barycentre(sortie);
    assert.ok(Math.hypot(b.x - apercu.x, b.y - apercu.y) < 1.5, `brouillon ${brouillon} : ${b.x},${b.y} au lieu de ${apercu.x},${apercu.y}`);
    pixel(sortie, Math.round(apercu.x), Math.round(apercu.y)).forEach((v, k) => assert.ok(Math.abs(v - centre[k]!) < 8, `brouillon ${brouillon}`));
  }
});

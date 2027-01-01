// Les rushes d'un téléphone : HDR, rotation, cadences, pistes son, horodatages décalés, et cadrage à deux.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Analyse, CleCadre } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-rushes-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, ecrireProjet, lireFiche } = await import('../src/noyau/projet.ts');
const { ffmpeg, lancer } = await import('../src/noyau/processus.ts');
const { importer, ausculter } = await import('../src/montage/importer.ts');
const { visages, cadreVisage, visagePrincipal } = await import('../src/montage/visages.ts');
const { fenetreA, fenetreDeBase } = await import('../src/rendu/cadre.ts');
const { appleLog, convertir } = await import('../src/montage/couleurs.ts');
const { accelerer } = await import('../src/montage/ameliorer.ts');
const { nettoyerSon } = await import('../src/montage/nettoyer.ts');
const { ralentir } = await import('../src/generation/ralenti.ts');

const rush = (n: string) => join(dossier, n);
const BIPS = [1, 2.5, 4];
const pendant = (decalage = 0) => BIPS.map((t) => `between(t,${t - decalage - 0.001},${t - decalage + 0.199})`).join('+');
/** Noir, avec un éclair blanc et un bip aux mêmes instants. */
const eclairs = (ips: number | string, s = 6, decalage = 0) => ['-f', 'lavfi', '-i', `color=black:s=320x240:r=${ips}:d=${s},drawbox=c=white:t=fill:enable='${pendant(decalage)}'`];
const bips = ['-f', 'lavfi', '-i', `aevalsrc='0.7*sin(2*PI*1000*t)*(${pendant()})':s=48000:d=6`];
const x264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
const CAS = ['60.mov', '120.mov', '240.mov', 'depart.ts', 'depart.mkv', 'depart.mov', 'image-tard.mov', 'deux-pistes.mov', 'mono.mov', 'muet.mov'];

// ── Mires HDR : des couleurs BT.709 connues, codées exactement en PQ ou HLG BT.2020 10 bits ──
const COULEURS = [[180, 180, 180], [118, 118, 118], [50, 50, 50], [200, 40, 40], [40, 180, 60], [40, 60, 200], [210, 170, 130], [200, 190, 40], [0, 0, 0], [255, 255, 255]] as const;
const L = 1200, H = 120;

function signal(genre: 'hlg' | 'pq', rgb: readonly number[]): number[] {
  const lin = rgb.map((v) => (v / 255) ** 2.4);
  const nits = [[0.627404, 0.329283, 0.043313], [0.069097, 0.91954, 0.011362], [0.016391, 0.088013, 0.895595]].map((l) => 203 * (l[0]! * lin[0]! + l[1]! * lin[1]! + l[2]! * lin[2]!));
  if (genre === 'pq') {
    const m1 = 2610 / 16384, m2 = (2523 / 4096) * 128, c1 = 3424 / 4096, c2 = (2413 / 4096) * 32, c3 = (2392 / 4096) * 32;
    return nits.map((n) => { const p = (n / 10000) ** m1; return ((c1 + c2 * p) / (1 + c3 * p)) ** m2; });
  }
  const a = 0.17883277, b = 1 - 4 * a, c = 0.5 - a * Math.log(4 * a);
  const scene = (Math.max(1e-9, 0.2627 * nits[0]! + 0.678 * nits[1]! + 0.0593 * nits[2]!) / 1000) ** (1 / 1.2);
  return nits.map((n) => { const e = n / (1000 * scene ** 0.2); return e <= 1 / 12 ? Math.sqrt(3 * e) : a * Math.log(12 * e - b) + c; });
}

async function mire(genre: 'hlg' | 'pq', sortie: string): Promise<void> {
  const Y = new Uint16Array(L * H), U = new Uint16Array((L * H) / 4), V = new Uint16Array((L * H) / 4);
  const yuv = COULEURS.map((c) => {
    const [r, g, b] = signal(genre, c) as [number, number, number];
    const y = 0.2627 * r + 0.678 * g + 0.0593 * b;
    return [Math.round(64 + 876 * y), Math.round(512 + (896 * (b - y)) / 1.8814), Math.round(512 + (896 * (r - y)) / 1.4746)] as const;
  });
  const large = L / COULEURS.length;
  for (let j = 0; j < H; j++) for (let i = 0; i < L; i++) Y[j * L + i] = yuv[Math.floor(i / large)]![0];
  for (let j = 0; j < H / 2; j++) for (let i = 0; i < L / 2; i++) {
    const c = yuv[Math.floor((2 * i) / large)]!;
    U[(j * L) / 2 + i] = c[1]; V[(j * L) / 2 + i] = c[2];
  }
  const image = Buffer.concat([Y, U, V].map((a) => Buffer.from(a.buffer)));
  const trc = genre === 'pq' ? 'smpte2084' : 'arib-std-b67';
  const etiquettes = ['-color_range', 'tv', '-colorspace', 'bt2020nc', '-color_primaries', 'bt2020', '-color_trc', trc];
  await lancer('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'yuv420p10le', '-s', `${L}x${H}`, '-r', '30', ...etiquettes, '-i', 'pipe:0',
    '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', `lossless=1:log-level=error:colorprim=bt2020:transfer=${trc}:colormatrix=bt2020nc`, '-tag:v', 'hvc1', ...etiquettes, sortie],
  { entree: Buffer.concat(Array<Buffer>(6).fill(image)) });
}

/** Image RGB d'un média BT.709, à la taille demandée. */
async function pixels(fichier: string, l: number, h: number): Promise<Buffer> {
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', fichier, '-frames:v', '1', '-vf', `scale=${l}:${h}:in_color_matrix=bt709:flags=accurate_rnd+full_chroma_int+bitexact,format=rgb24`, '-f', 'rawvideo', 'pipe:1']);
  return sortie;
}

/** Débuts des éclairs et des bips, en secondes. */
async function reperes(fichier: string) {
  const { sortie: v } = await lancer('ffmpeg', ['-v', 'error', '-i', fichier, '-vf', 'scale=16:16,format=gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']);
  const lum = Array.from({ length: v.length / 256 }, (_, i) => v[i * 256 + 120]!);
  const { sortie: a } = await lancer('ffmpeg', ['-v', 'error', '-i', fichier, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1']);
  const son = new Float32Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.length));
  const bip: number[] = [];
  for (let i = 0; i < son.length; i++) if (Math.abs(son[i]!) > 0.2) { bip.push(i / 48000); i += 24000; }
  return { eclair: lum.flatMap((x, i) => (x > 128 && !(lum[i - 1]! > 128) ? [i / 30] : [])), bip, images: lum.length, duree: son.length / 48000 };
}

before(async () => {
  await Promise.all([
    ...[60, 120, 240].map((r) => ffmpeg([...eclairs(r), ...bips, ...x264, '-c:a', 'aac', rush(`${r}.mov`)])),
    ffmpeg([...eclairs(30), ...bips, ...x264, '-c:a', 'aac', rush('base.mp4')]),
    ffmpeg(['-itsoffset', '0.5', ...eclairs(30, 5.5, 0.5), ...bips, ...x264, '-c:a', 'aac', rush('image-tard.mov')]),
    mire('hlg', rush('hlg.mov')), mire('pq', rush('pq.mov')),
    // Quatre quarts : rouge, vert, bleu, blanc.
    ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=320x240:r=30:d=0.5,drawbox=x=160:w=160:h=120:c=0x00ff00:t=fill,drawbox=y=120:w=160:h=120:c=blue:t=fill,drawbox=x=160:y=120:w=160:h=120:c=white:t=fill', ...x264, rush('couche.mp4')]),
  ]);
  const base = rush('base.mp4');
  await Promise.all([
    ffmpeg(['-i', base, '-c', 'copy', rush('depart.ts')]),
    ffmpeg(['-i', base, '-c', 'copy', '-output_ts_offset', '12.3', rush('depart.mkv')]),
    ffmpeg(['-i', base, '-c', 'copy', '-output_ts_offset', '7', rush('depart.mov')]),
    ffmpeg(['-i', base, '-f', 'lavfi', '-i', 'sine=f=300:d=6', '-map', '0:v', '-map', '0:a', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', rush('deux-pistes.mov')]),
    ffmpeg(['-i', base, '-c:v', 'copy', '-ac', '1', '-c:a', 'aac', rush('mono.mov')]),
    ffmpeg(['-i', base, '-c:v', 'copy', '-an', rush('muet.mov')]),
    ...[90, 180, 270].map((a) => ffmpeg(['-display_rotation', String(a), '-i', rush('couche.mp4'), '-c', 'copy', rush(`rot${a}.mp4`)])),
    ffmpeg(['-display_rotation', '-90', '-i', rush('hlg.mov'), '-c', 'copy', rush('hlg-debout.mov')]),
  ]);
});

function projet(nom: string, largeur = 320, hauteur = 240) {
  const p = creerProjet(nom, nom, 'short');
  ecrireProjet({ ...p, format: { largeur, hauteur, ips: 30 } });
}

test('HDR : HLG et PQ rendent les couleurs BT.709 attendues, même filmés debout', async () => {
  projet('hdr', L, H);
  const [hlg, pq, debout] = await importer('hdr', ['hlg.mov', 'pq.mov', 'hlg-debout.mov'].map(rush));
  for (const m of [hlg!, pq!]) {
    const v = (await ausculter(m.chemin)).video!;
    assert.deepEqual([v.color_transfer, v.color_primaries, v.color_space, v.pix_fmt], ['bt709', 'bt709', 'bt709', 'yuv420p']);
    const rgb = await pixels(m.chemin, L, H);
    COULEURS.forEach((c, k) => {
      const i = ((H / 2) * L + k * 120 + 60) * 3;
      const vu = [...rgb.subarray(i, i + 3)];
      // Le blanc de référence passe par la courbe des hautes lumières ; le reste ressort tel qu'il est entré.
      const attendu = c[0] === 255 ? [238, 238, 238] : c;
      attendu.forEach((a, n) => assert.ok(Math.abs(vu[n]! - a) <= 5, `${m.source} ${c} rendu ${vu}`));
    });
  }
  assert.deepEqual([debout!.largeur, debout!.hauteur], [H, L]);
  // Tournée d'un quart de tour horaire : la première bande est en haut.
  const haut = await pixels(debout!.chemin, H, L);
  assert.ok(Math.abs(haut[(60 * H + 60) * 3]! - 180) <= 5, `${haut[(60 * H + 60) * 3]}`);
});

test('rotation 90, 180, 270 : chaque quart à sa place, sans métadonnée restante', async () => {
  projet('rotation');
  const rendus = await importer('rotation', [90, 180, 270].map((a) => rush(`rot${a}.mp4`)));
  // Quarts lus : haut gauche, haut droite, bas gauche, bas droite ; l'angle est compté dans le sens antihoraire.
  const attendus = [['V', 'blanc', 'R', 'B'], ['blanc', 'B', 'V', 'R'], ['B', 'R', 'blanc', 'V']];
  for (const [i, m] of rendus.entries()) {
    assert.equal((await ausculter(m.chemin)).video!.side_data_list?.some((s) => s.rotation), undefined);
    const rgb = await pixels(m.chemin, 64, 64);
    const quarts = [[16, 16], [48, 16], [16, 48], [48, 48]].map(([x, y]) => {
      const [r, g, b] = rgb.subarray((y! * 64 + x!) * 3);
      return r! > 180 && g! > 180 ? 'blanc' : r! > 180 ? 'R' : g! > 180 ? 'V' : b! > 180 ? 'B' : '?';
    });
    assert.deepEqual(quarts, attendus[i], m.source);
  }
});

test('cadences, départs décalés, pistes son : image et son restent ensemble', async (t) => {
  projet('synchro');
  const rendus = await importer('synchro', CAS.map(rush));
  for (const [i, m] of rendus.entries()) {
    const nom = CAS[i]!, fiche = lireFiche(m.chemin)!.demande;
    // Un MKV qui commence à 12,3 s dure 6 s, pas 18.
    assert.ok(Math.abs(m.duree! - 6) < 0.05, `${nom} : ${m.duree} s`);
    const s = await ausculter(m.chemin);
    assert.equal(s.video!.avg_frame_rate, '30/1', nom);
    if (nom === 'muet.mov') { assert.equal(s.audio, undefined); assert.equal(fiche.sonPresent, false); continue; }
    assert.equal(s.audio!.channels, 1, nom);
    const r = await reperes(m.chemin);
    assert.ok(r.images >= 180 && r.images <= 181, `${nom} : ${r.images} images`);
    assert.equal(r.eclair.length, 3, `${nom} : ${r.eclair}`);
    assert.equal(r.bip.length, 3, `${nom} : ${r.bip}`);
    const ecart = Math.max(...r.eclair.map((e, k) => Math.abs(e - r.bip[k]!)));
    t.diagnostic(`${nom} : écart image-son au pire ${(1000 * ecart).toFixed(0)} ms`);
    // Moins d'une demi-image.
    assert.ok(ecart <= 0.0167, `${nom} : éclairs ${r.eclair}, bips ${r.bip}`);
    BIPS.forEach((b, k) => assert.ok(Math.abs(r.bip[k]! - b) <= 0.03, `${nom} : bip à ${r.bip[k]}`));
    assert.equal(fiche.pistesSon, nom === 'deux-pistes.mov' ? 2 : 1);
  }
});

// ── Cadrage à deux : trajectoires fabriquées ──
const source = { largeur: 1920, hauteur: 1080 }, carre = { largeur: 1080, hauteur: 1080 };
const tete = (x: number) => ({ x, y: 0.42, largeur: 0.09, hauteur: 0.18 });
/** 12 s à 5 mesures par seconde ; `autre` donne la place du second à l'instant t, s'il est là. */
const scene = (autre: (t: number) => number | null): Analyse['visages'] => Array.from({ length: 61 }, (_, i) => {
  const x = autre(i / 5);
  return { t: i / 5, ...tete(0.36), ...(x === null ? {} : { autre: tete(x) }) };
});
function trajet(cles: CleCadre[], cadre = carre) {
  const base = fenetreDeBase({ l: cadre.largeur, h: cadre.hauteur }, source);
  return Array.from({ length: 360 }, (_, n) => fenetreA(cles, n / 30, base));
}
const dedans = (f: { x: number; l: number }, x: number) => x - 0.045 >= f.x - 1e-3 && x + 0.045 <= f.x + f.l + 1e-3;
const suivre = (m: Analyse['visages'], cadre = carre, zoom?: number) => cadreVisage(m, { depart: 0, duree: 12, source, cadre, ...(zoom ? { zoom } : {}) });
/** Nombre de fois où la caméra change de sens. */
function revirements(images: { x: number }[]) {
  let sens = 0, n = 0;
  for (let i = 1; i < images.length; i++) {
    const d = images[i]!.x - images[i - 1]!.x;
    if (Math.abs(d) < 2e-4) continue;
    if (sens && Math.sign(d) !== sens) n++;
    sens = Math.sign(d);
  }
  return n;
}

test('deux visages qui tiennent dans le cadre : tous deux gardés, même au zoom demandé', () => {
  for (const zoom of [undefined, 1.12]) {
    const images = trajet(suivre(scene(() => 0.73), carre, zoom));
    assert.ok(images.every((f) => dedans(f, 0.36) && dedans(f, 0.73)), `zoom ${zoom} : ${JSON.stringify(images[0])}`);
    assert.ok(images.every((f) => Math.abs(f.x + f.l / 2 - 0.545) < 0.04));
  }
});

test('trop écartés, ou format trop étroit : le principal seul', () => {
  for (const cles of [suivre(scene(() => 0.95)), suivre(scene(() => 0.73), { largeur: 1080, hauteur: 1920 })]) {
    const base = cles[0]!;
    assert.ok(Math.abs(base.x - 0.36) < 0.03, JSON.stringify(cles));
    assert.equal(cles.length, 1);
  }
});

test('présence qui clignote ou écart à la limite : aucun va-et-vient', () => {
  // Le second est perdu une mesure sur trois, puis oscille autour de la largeur limite chaque demi-seconde.
  const clignote = scene((t) => (Math.round(t * 5) % 3 ? 0.73 : null));
  const limite = scene((t) => (Math.floor(t * 2) % 2 ? 0.775 : 0.8));
  for (const m of [clignote, limite]) assert.equal(revirements(trajet(suivre(m))), 0);
  assert.ok(trajet(suivre(clignote)).every((f) => dedans(f, 0.73) && dedans(f, 0.36)));
});

test('le second arrive puis repart : un glissement à l’arrivée, un au départ, sans coupe', () => {
  const cles = suivre(scene((t) => (t >= 4 && t < 9 ? 0.73 : null)));
  const images = trajet(cles);
  assert.ok(dedans(images[210]!, 0.73) && dedans(images[210]!, 0.36), 'à deux au milieu');
  for (const i of [30, 350]) assert.ok(Math.abs(images[i]!.x + images[i]!.l / 2 - 0.36) < 0.04, `seul à l’image ${i}`);
  assert.equal(revirements(images), 1);
  let vitesse = 0;
  for (let i = 1; i < images.length; i++) vitesse = Math.max(vitesse, Math.abs(images[i]!.x - images[i - 1]!.x) * source.largeur);
  assert.ok(vitesse < 16, `${vitesse} px par image`);
  // Une apparition d'une seconde ne fait rien bouger.
  assert.equal(suivre(scene((t) => (t >= 4 && t < 5 ? 0.73 : null))).length, 1);
});

test('détection : le second est rendu à part, un passant lointain ne compte pas', () => {
  const d = (x: number, h: number) => ({ x, y: 0.4, largeur: h / 2, hauteur: h, confiance: 0.9 });
  const mesures = Array.from({ length: 20 }, (_, i) => ({ t: i / 5, visages: [d(0.3, 0.2), d(0.7, 0.18), d(0.9, 0.05)] }));
  const suivi = visagePrincipal(mesures);
  assert.ok(suivi.every((v) => v.x === 0.3 && v.autre?.x === 0.7));
  assert.ok(visagePrincipal(mesures.map((m) => ({ t: m.t, visages: [m.visages[0]!, m.visages[2]!] }))).every((v) => !v.autre));
});

test('deux personnes filmées (portrait fictif, deux fois) : le cadre carré les garde', async () => {
  const portrait = new URL('./donnees/personne-fictive.jpg', import.meta.url).pathname;
  const duo = rush('duo.png');
  await ffmpeg(['-i', portrait, '-i', portrait, '-filter_complex', '[0]scale=960:-2,pad=960:1080:0:(oh-ih)/2[a];[1]scale=960:-2,hflip,pad=960:1080:0:(oh-ih)/2[b];[a][b]hstack', '-frames:v', '1', duo]);
  const film = rush('duo.mp4');
  await ffmpeg(['-loop', '1', '-framerate', '30', '-t', '3', '-i', duo, ...x264, film]);
  const trouves = await visages(film);
  assert.ok(trouves.length >= 10 && trouves.every((v) => v.autre), JSON.stringify(trouves.slice(0, 2)));
  const [a, b] = [trouves[0]!, trouves[0]!.autre!].sort((p, q) => p.x - q.x);
  writeFileSync(rush('duo.json'), JSON.stringify(trouves));
  // Le cadre 4:3 contient les deux ; au format vertical, un seul.
  const large = fenetreA(cadreVisage(trouves, { depart: 0, duree: 3, source, cadre: { largeur: 1440, hauteur: 1080 } }), 1, fenetreDeBase({ l: 1440, h: 1080 }, source));
  assert.ok(large.x < a!.x - a!.largeur / 2 && large.x + large.l > b!.x + b!.largeur / 2, JSON.stringify({ large, a, b }));
  const etroit = cadreVisage(trouves, { depart: 0, duree: 3, source, cadre: { largeur: 1080, hauteur: 1920 } });
  assert.ok(Math.abs(etroit[0]!.x - trouves[0]!.x) < 0.05, JSON.stringify(etroit));
});

test('Apple Log : points connus de la courbe, et un ProRes étiqueté ressort en BT.709', async () => {
  // Livre blanc d’Apple : gris 18 % à 48,8 % du signal, noir à 15 %, et les deux branches se raccordent.
  assert.ok(Math.abs(appleLog(0.48827) - 0.18) < 1e-4);
  assert.ok(Math.abs(appleLog(0.15047) - 0) < 1e-4);
  assert.ok(Math.abs(appleLog(0.208562 - 1e-7) - appleLog(0.208562 + 1e-7)) < 1e-4 && Math.abs(appleLog(0.208562) - 0.01) < 1e-4);
  const outil = rush('ecrire-log');
  await lancer('swiftc', ['-O', new URL('./donnees/ecrire-log.swift', import.meta.url).pathname, '-o', outil]);
  // Gris neutres à 0, 2, 18 et 90 % de réflectance, et un rouge.
  const signaux = [[0.15047, 0.15047, 0.15047], [0.25], [0.48827], [0.69336945 + 0.08550479 * Math.log2(0.9 + 0.00964052)], [0.55, 0.3, 0.3]].map((v) => (v.length === 1 ? [v[0]!, v[0]!, v[0]!] : v));
  const l = 320, h = 64, large = l / signaux.length;
  const plans = new Uint16Array(2 * l * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < l; x++) {
    const [r, g, b] = signaux[Math.floor(x / large)]! as [number, number, number];
    const lum = 0.2627 * r + 0.678 * g + 0.0593 * b;
    plans[y * l + x] = Math.round(64 + 876 * lum);
    plans[(h + y) * l + x] = Math.round(512 + (896 * (x % 2 ? r - lum : b - lum)) / (x % 2 ? 1.4746 : 1.8814));
  }
  await lancer(outil, [rush('log.mov'), String(l), String(h)], { entree: new Uint8Array(plans.buffer) });
  projet('log', l, h);
  const [m] = await importer('log', [rush('log.mov')]);
  assert.equal(lireFiche(m!.chemin)!.demande.hdr, 'applelog');
  const rgb = await pixels(m!.chemin, l, h);
  const lus = signaux.map((_, k) => [...rgb.subarray((32 * l + k * large + 32) * 3).subarray(0, 3)]);
  signaux.forEach((s, k) => {
    const attendu = convertir('applelog', s[0]!, s[1]!, s[2]!).map((v) => 255 * v);
    // Au noir, la table à 65 points relève un peu le pied de la courbe (9 sur 255) : toléré.
    attendu.forEach((a, n) => assert.ok(Math.abs(lus[k]![n]! - a) <= (k ? 4 : 10), `bande ${k} : ${lus[k]} au lieu de ${attendu}`));
  });
  // Noir noir, gris 18 % à 125, blanc 90 % clair sans brûler ; sans conversion, 38, 62 et 125.
  assert.ok(lus[0]![0]! <= 10 && Math.abs(lus[2]![0]! - 125) <= 4 && lus[3]![0]! > 215 && lus[3]![0]! < 240, JSON.stringify(lus));
});

/** Carré blanc qui avance de 8 px par image : sa place donne le numéro de l’image d’origine. */
async function places(fichier: string): Promise<number[]> {
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', fichier, '-vf', 'scale=320:240,format=gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']);
  return Array.from({ length: sortie.length / 76800 }, (_, i) => {
    let s = 0, n = 0;
    for (let y = 0; y < 240; y++) for (let x = 0; x < 320; x++) { const v = sortie[i * 76800 + y * 320 + x]!; if (y > 100 && y < 140 && v > 128) { s += x; n++; } }
    return s / n;
  });
}

test('ralenti : une prise à 240 i/s rend ses vraies images, aux bons instants et aux mêmes couleurs', async () => {
  // 1 s à 240 i/s ; la place du carré au temps t est 16 + 240 t px.
  await ffmpeg(['-f', 'lavfi', '-i', 'color=0x204060:s=320x240:r=240:d=1', '-f', 'lavfi', '-i', 'color=white:s=16x16:r=240:d=1', '-f', 'lavfi', '-i', 'sine=d=1',
    '-filter_complex', "[0][1]overlay=x='8+n':y=112:eval=frame:format=yuv444,format=yuv420p[v]", '-map', '[v]', '-map', '2:a', ...x264, '-crf', '8', '-c:a', 'aac', rush('rapide.mov')]);
  projet('lent');
  const [m] = await importer('lent', [rush('rapide.mov')]);
  assert.equal(m!.ralentiPossible, 0.125);
  assert.equal(lireFiche(m!.chemin)!.demande.ralentiPossible, 0.125);

  const lent = await accelerer('lent', { source: m!.source, cles: '0:0.125' });
  assert.equal(lent.avertissements, undefined, 'aucune image calculée');
  const p = await places(lent.chemin);
  assert.equal(p.length, 240);
  // Chaque image est distincte et avance d’exactement une image d’origine (1 px).
  const pas = p.slice(1).map((x, i) => x - p[i]!);
  assert.ok(pas.every((d) => Math.abs(d - 1) < 0.35), `pas : ${Math.min(...pas)} à ${Math.max(...pas)}`);
  // L’image k montre l’instant k / 240 de la prise.
  assert.ok(p.every((x, k) => Math.abs(x - (16 + k)) < 0.6), `${p.slice(0, 5)}`);
  const fond = async (f: string) => [...(await pixels(f, 320, 240)).subarray((20 * 320 + 20) * 3).subarray(0, 3)];
  const [a, b] = [await fond(m!.chemin), await fond(lent.chemin)];
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) <= 2, `couleurs ${a} / ${b}`));

  // Projet à 60 i/s, vitesse 0,25 : 60 images réelles par seconde.
  const s = creerProjet('soixante', 'soixante', 'short');
  ecrireProjet({ ...s, format: { largeur: 320, hauteur: 240, ips: 60 } });
  const [m60] = await importer('soixante', [rush('rapide.mov')]);
  assert.equal(m60!.ralentiPossible, 0.25);
  const k60 = await places((await accelerer('soixante', { source: m60!.source, cles: '0:0.25' })).chemin);
  assert.equal(k60.length, 240);
  assert.ok(k60.every((x, k) => Math.abs(x - (16 + k)) < 0.6), `${k60.slice(0, 5)}`);

  // Par le son nettoyé aussi, et avec `ralentir`.
  const propre = await nettoyerSon('lent', { source: m!.source });
  const fluide = await ralentir('lent', { source: propre.source, vitesse: 0.25 });
  const q = await places(fluide.chemin);
  assert.equal(q.length, 120);
  assert.ok(q.every((x, k) => Math.abs(x - (16 + 2 * k)) < 0.6), `${q.slice(0, 5)}`);
});

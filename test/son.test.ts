import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, after, test } from 'node:test';
import type { Calque, PisteSon, Rythme } from '../src/noyau/types.ts';
import type { Source } from '../src/rendu/audio.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-son-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { graphe, sourcesDe, mixer } = await import('../src/rendu/audio.ts');
const { charger } = await import('../src/rendu/montage.ts');
const { sonA } = await import('../src/rendu/rythme.ts');
const { creerProjet, ecrireProjet, lireProjet, dossierDe, lireFiche } = await import('../src/noyau/projet.ts');
const { erreursDe } = await import('../src/noyau/validation.ts');
const { ffmpeg, lancer } = await import('../src/noyau/processus.ts');
const { SFX, sfx, synthetiser, ponctuer } = await import('../src/generation/sfx.ts');
const { ondes, mesurer } = await import('../src/montage/ondes.ts');
const { controlerSon } = await import('../src/generation/son.ts');
const { RACINE } = await import('../src/noyau/config.ts');
const { ecrireFiche } = await import('../src/noyau/projet.ts');
const { loadImage, createCanvas } = await import('@napi-rs/canvas');

const HZ = 48000;
const media = (n: string) => join(dossier, 'commun', n);

before(async () => {
  creerProjet('commun', 'commun', 'short');
  const son = (nom: string, source: string, reste: string[] = []) => ffmpeg(['-f', 'lavfi', '-i', source, ...reste, join(dossierDe('commun'), 'medias', nom)]);
  await Promise.all([
    son('a440.wav', 'sine=f=440:d=2:r=48000'),
    son('grave.wav', 'sine=f=100:d=2:r=48000'),
    son('milieu.wav', 'sine=f=1000:d=2:r=48000'),
    son('aigu.wav', 'sine=f=8000:d=2:r=48000'),
    son('musique.wav', 'sine=f=900:d=6:r=48000'),
    son('voix.wav', 'sine=f=300:d=3:r=48000'),
    son('troue.wav', "aevalsrc='0.5*sin(2*PI*500*t)*between(t,1,2)':s=48000:d=3"),
  ]);
});

/** Niveau efficace d'un sinus de ffmpeg (amplitude 1/8) une fois le mono réparti sur les deux canaux : -3 dB. */
const SINUS = -24.08;
const source = (nom: string) => join(dossierDe('commun'), 'medias', nom);
const piste = (id: string, fichier: string, reste: Partial<PisteSon> = {}): PisteSon => ({ id, role: 'effet', source: source(fichier), debut: 0, ...reste });

/** Le mixage avant normalisation : [gauche, droite], pour mesurer des niveaux exacts. */
async function brut(sons: PisteSon[], duree: number, calques: Calque[] = []): Promise<[Float32Array, Float32Array]> {
  const nom = 'brut';
  rmSync(dossierDe(nom), { recursive: true, force: true });
  ecrireProjet({ ...creerProjet(nom, nom, 'short'), duree, sons, calques });
  const m = await charger(nom);
  const { entrees, filtre } = graphe(sourcesDe(m, duree), duree);
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', ...entrees, '-filter_complex', filtre, '-map', '[mix]', '-f', 'f32le', '-ar', String(HZ), '-ac', '2', '-']);
  const x = new Float32Array(sortie.buffer, sortie.byteOffset, sortie.length / 4);
  return [x.filter((_, i) => i % 2 === 0), x.filter((_, i) => i % 2 === 1)];
}

const tranche = (x: Float32Array | Float64Array, de: number, a: number) => Array.from(x.subarray(Math.round(de * HZ), Math.round(a * HZ)));
const db = (x: Float32Array | Float64Array, de: number, a: number) => 10 * Math.log10(tranche(x, de, a).reduce((s, v) => s + v * v, 0) / tranche(x, de, a).length + 1e-20);
/** Fréquence dominante, par les passages à zéro. */
const hertz = (x: Float32Array, de: number, a: number) => tranche(x, de, a).reduce((n, v, i, t) => n + (i && v >= 0 !== t[i - 1]! >= 0 ? 1 : 0), 0) / 2 / (a - de);
/** Amplitude d'une seule fréquence (Goertzel), en dB. */
function raie(x: Float32Array, f: number, de: number, a: number): number {
  const k = 2 * Math.cos((2 * Math.PI * f) / HZ);
  let s1 = 0, s2 = 0;
  const t = tranche(x, de, a);
  for (const v of t) { const s = v + k * s1 - s2; s2 = s1; s1 = s; }
  return 20 * Math.log10((2 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2))) / t.length + 1e-12);
}
const proche = (vu: number, voulu: number, ecart: number, quoi = '') => assert.ok(Math.abs(vu - voulu) <= ecart, `${quoi} ${vu} au lieu de ${voulu} ± ${ecart}`);

test('sans les nouveaux champs, le graphe est celui d’avant, hormis le silence autour de la compression', () => {
  const p = (id: string, role: string, reste = {}) => ({ id, role, source: `${id}.wav`, debut: 0, ...reste });
  const sons = [p('v', 'voix', { debut: 0.5, depart: 1, duree: 2, fonduEntree: 0.1 }), p('m', 'musique', { gain: -8, boucle: true, fonduSortie: 1 }), p('a', 'ambiance', { depart: 3 }), p('e', 'effet', { debut: 4 })];
  const video = { type: 'video', debut: 1, duree: 3, vitesse: 0.4, gain: -3, parle: true };
  const m = { projet: { sons }, sons: new Map(sons.map((s) => [s, { fichier: s.source, duree: 10 }])), videos: new Map([[video, { fichier: 'video.mp4', duree: 8, audio: true }]]) };
  // Relevé sur le mixage d'origine.
  const avant = '[0:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=start=0.5000,asetpts=PTS-STARTPTS,atrim=duration=2.0000,afade=t=in:d=0.1000,volume=0dB,adelay=24000S:all=1[s0];[1:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=start=0.0000,asetpts=PTS-STARTPTS,aloop=loop=-1:size=480000,asetpts=N/SR/TB,atrim=duration=6.0000,afade=t=out:st=5.0000:d=1.0000,volume=-8dB,adelay=0S:all=1[s1];[2:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=start=0.5000,asetpts=PTS-STARTPTS,atrim=duration=6.0000,volume=0dB,adelay=0S:all=1[s2];[3:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=start=0.0000,asetpts=PTS-STARTPTS,atrim=duration=2.0000,volume=0dB,adelay=192000S:all=1[s3];[4:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=start=0.0000,asetpts=PTS-STARTPTS,atempo=0.5,atempo=0.8,atrim=duration=3.0000,afade=t=in:d=0.0100,afade=t=out:st=2.9900:d=0.0100,volume=-3dB,adelay=48000S:all=1[s4];[s0][s4]amix=inputs=2:normalize=0,apad=whole_len=288000,atrim=end_sample=288000[voix];[s1][s2]amix=inputs=2:normalize=0,apad=whole_len=288000,atrim=end_sample=288000[fond];[s3]apad=whole_len=288000,atrim=end_sample=288000[effets];[voix]asplit[voix1][cle];[fond][cle]sidechaincompress=threshold=0.015:ratio=10:attack=15:release=450:knee=4[baisse];[voix1][baisse][effets]amix=inputs=3:normalize=0,apad=whole_len=288000,atrim=end_sample=288000[mix]';
  const attendu = avant
    .replace('[voix]asplit[voix1][cle];[fond][cle]', '[voix]asplit[voix1][cle_fond];[cle_fond]apad=pad_len=480000[c_fond];[fond]apad=pad_len=480000[f_fond];[f_fond][c_fond]')
    .replace('knee=4[baisse];[voix1][baisse]', 'knee=4,atrim=end_sample=288000[baisse_fond];[voix1][baisse_fond]');
  // Le silence devant chaque `atempo` ne concerne que les sons à vitesse changée.
  const recale = attendu.replace('atempo=0.5,atempo=0.8', 'adelay=720S:all=1,atempo=0.5,adelay=720S:all=1,atempo=0.8');
  assert.equal(graphe(sourcesDe(m as unknown as Parameters<typeof sourcesDe>[0], 6), 6).filtre, recale);
});

// Sans le silence ajouté autour de `sidechaincompress`, la musique perd ici à chaque fois environ une seconde.
// Les tailles de trame mettent ses deux entrées à des vitesses très différentes, comme le font de vrais fichiers.
test('le mixage est reproductible et la musique va jusqu’au bout', async () => {
  const D = 20;
  const commun = { depart: 0, boucle: false, vitesse: 1, gain: 0, fonduEntree: 0, fonduSortie: 0, fichier: '' };
  const sources: Source[] = [
    { ...commun, bus: 'fond', dureeSource: D, debut: 0, duree: D },
    ...Array.from({ length: 8 }, (_, i): Source => ({ ...commun, bus: 'voix', dureeSource: 3, debut: (i * D) / 9, duree: D / 8 })),
    ...[0, 1].map((i): Source => ({ ...commun, bus: 'effets', dureeSource: 1, debut: (i * D) / 3, duree: 0.4 })),
  ];
  const lavfi = (f: number, d: number, trame: number) => ['-f', 'lavfi', '-i', `sine=f=${f}:d=${d}:r=48000:samples_per_frame=${trame}`];
  const entrees = [...lavfi(900, D, 65536), ...sources.slice(1).flatMap((x) => lavfi(300, x.dureeSource, 101))];
  const empreintes = new Set<string>();
  for (let i = 0; i < 6; i++) {
    const { sortie } = await lancer('ffmpeg', ['-v', 'error', ...entrees, '-filter_complex', graphe(sources, D).filtre, '-map', '[mix]', '-f', 'f32le', '-']);
    assert.equal(sortie.length, D * HZ * 8);
    const fin = new Float32Array(sortie.buffer.slice(sortie.byteOffset + sortie.length - 960 * 8, sortie.byteOffset + sortie.length));
    assert.ok(db(fin, 0, 0.02) > -40, 'la musique doit être là jusqu’au dernier échantillon');
    empreintes.add(createHash('md5').update(sortie).digest('hex'));
  }
  assert.equal(empreintes.size, 1);
});

test('mixer donne deux fois le même fichier', async () => {
  ecrireProjet({ ...creerProjet('deux', 'deux', 'short'), duree: 6, sons: [
    { id: 'm', role: 'musique', source: source('musique.wav'), debut: 0 },
    ...[0, 1, 2].map((i): PisteSon => ({ id: `v${i}`, role: 'voix', source: source('voix.wav'), debut: i * 1.7, duree: 1 })),
  ] });
  const m = await charger('deux');
  await mixer(m, media('1.wav'), 0, 6);
  await mixer(m, media('2.wav'), 0, 6);
  assert.ok(readFileSync(media('1.wav')).equals(readFileSync(media('2.wav'))));
});

test('cles : le volume suit les clés, en plus du gain, et les courbes', async () => {
  const [g] = await brut([piste('a', 'a440.wav', { debut: 0.5, gain: -6, cles: [{ t: 0, v: 0 }, { t: 0.5, v: 0 }, { t: 1, v: -20 }, { t: 1.5, v: -20 }, { t: 2, v: 0, courbe: 'douce' }] })], 2.5);
  const base = SINUS - 6;
  proche(db(g, 0.6, 0.9), base, 0.3, 'avant la baisse');
  proche(db(g, 1.22, 1.28), base - 10, 0.5, 'milieu du trajet linéaire');
  proche(db(g, 1.6, 1.9), base - 20, 0.3, 'palier');
  // Courbe douce : au quart du trajet on n'a fait que 6 % du chemin, loin des 25 % d'une droite.
  proche(db(g, 2.115, 2.135), base - 18.75, 0.6, 'quart de la courbe');
  assert.ok(db(g, 0, 0.49) < -150, 'rien avant le début de la piste');
});

test('vitesse change la durée sans la hauteur, hauteur l’inverse', async () => {
  const [vite] = await brut([piste('a', 'a440.wav', { vitesse: 2 })], 3);
  proche(hertz(vite, 0.2, 0.8), 440, 8);
  assert.ok(db(vite, 0.8, 0.95) > -25 && db(vite, 1.05, 1.5) < -80, 'deux secondes jouées en une');
  const [lent] = await brut([piste('a', 'a440.wav', { vitesse: 0.5 })], 5);
  proche(hertz(lent, 1, 3), 440, 8);
  assert.ok(db(lent, 3.5, 3.8) > -25 && db(lent, 4.1, 4.5) < -80);
  for (const [demiTons, f] of [[12, 880], [-12, 220]] as const) {
    const [x] = await brut([piste('a', 'a440.wav', { hauteur: demiTons })], 3);
    proche(hertz(x, 0.2, 1.8), f, f * 0.02, `${demiTons} demi-tons`);
    assert.ok(db(x, 1.7, 1.9) > -28 && db(x, 2.1, 2.5) < -80, 'même durée');
  }
});

test('panoramique : un côté s’efface, l’autre ne bouge pas', async () => {
  const [g, d] = await brut([piste('a', 'a440.wav', { panoramique: 1 })], 2);
  assert.ok(db(g, 0.5, 1.5) < -80);
  proche(db(d, 0.5, 1.5), SINUS, 0.2);
  const [g2, d2] = await brut([piste('a', 'a440.wav', { panoramique: -0.5 })], 2);
  proche(db(g2, 0.5, 1.5), SINUS, 0.2);
  proche(db(d2, 0.5, 1.5), SINUS - 3.01, 0.3);
});

test('filtres : bande passante du téléphone, de la radio, son étouffé, échos', async () => {
  const niveau = async (fichier: string, filtre: PisteSon['filtre']) => db((await brut([piste('a', fichier, filtre ? { filtre } : {})], 2))[0], 0.5, 1.5);
  for (const [filtre, coupes, gardes] of [['telephone', ['grave.wav', 'aigu.wav'], 'milieu.wav'], ['radio', ['aigu.wav'], 'milieu.wav'], ['etouffe', ['milieu.wav', 'aigu.wav'], 'grave.wav']] as const) {
    const passe = await niveau(gardes, filtre) - await niveau(gardes, undefined);
    for (const c of coupes) {
      const perte = await niveau(c, filtre) - await niveau(c, undefined);
      assert.ok(perte < passe - 8, `${filtre} : ${c} perd ${perte} dB, ${gardes} ${passe} dB`);
    }
  }
  for (const filtre of ['echo', 'grotte'] as const) {
    const [x] = await brut([piste('a', 'a440.wav', { duree: 0.5, filtre })], 2);
    assert.ok(db(x, 0.6, 0.75) > -45, `${filtre} : queue après la fin de la piste (${db(x, 0.6, 0.75)} dB)`);
  }
});

test('attenuation : de la baisse habituelle à aucune, piste par piste', async () => {
  const musique = async (attenuation: number | undefined, voix = true) => {
    const sons: PisteSon[] = [piste('m', 'musique.wav', { role: 'musique', ...(attenuation === undefined ? {} : { attenuation }) })];
    if (voix) sons.push(piste('v', 'voix.wav', { role: 'voix', debut: 1 }));
    return raie((await brut(sons, 6))[0], 900, 2, 3);
  };
  const libre = await musique(undefined, false);
  const pleine = libre - await musique(undefined);
  assert.ok(pleine > 10, `baisse habituelle : ${pleine} dB`);
  proche(libre - await musique(1), pleine, 0.01);
  proche(libre - await musique(0.5), pleine / 2, 1.5, 'moitié');
  proche(libre - await musique(0), 0, 0.1, 'aucune');
  // Deux musiques réglées différemment sous la même voix.
  const [x] = await brut([
    piste('m', 'musique.wav', { role: 'musique' }), piste('n', 'aigu.wav', { role: 'ambiance', attenuation: 0 }), piste('v', 'voix.wav', { role: 'voix' }),
  ], 2);
  proche(raie(x, 8000, 1, 2), SINUS + 3.01, 0.3, 'celle qui ne baisse pas');
  assert.ok(raie(x, 900, 1, 2) < SINUS - 7);
});

test('le son d’une vidéo accepte sonFiltre et sonCles', async () => {
  const film = join(dossierDe('commun'), 'medias', 'film.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=64x64:d=2', '-f', 'lavfi', '-i', 'sine=f=1000:d=2:r=48000', '-c:v', 'libx264', '-c:a', 'pcm_s16le', '-f', 'mov', film]);
  const v = (reste: object): Calque => ({ id: 'f', type: 'video', source: film, debut: 0, duree: 2, gain: 0, ...reste });
  const niveau = async (reste: object, de = 0.2, a = 0.8) => db((await brut([], 2, [v(reste)]))[0], de, a);
  const nu = await niveau({});
  assert.ok(await niveau({ sonFiltre: 'etouffe' }) < nu - 8);
  proche(await niveau({ sonCles: [{ t: 1, v: -12 }, { t: 1.01, v: 0 }] }), nu - 12, 0.3);
});

test('validation des nouveaux champs', () => {
  const p = lireProjet('commun');
  const son = (reste: object) => erreursDe({ ...p, sons: [{ ...piste('a', 'a440.wav'), ...reste }] });
  assert.deepEqual(son({ vitesse: 1.5, hauteur: -3, panoramique: 0.2, filtre: 'radio', cles: [{ t: 0, v: -6 }] }), []);
  assert.match(son({ filtre: 'robot' })[0]!, /telephone, radio/);
  assert.match(son({ vitesse: 10 })[0]!, /au plus 4/);
  assert.match(son({ attenuation: 0.5 })[0]!, /réservé aux pistes « musique »/);
  assert.deepEqual(son({ role: 'musique', attenuation: 0 }), []);
  assert.match(erreursDe({ ...p, calques: [{ id: 'f', type: 'video', source: 'medias/f.mp4', debut: 0, duree: 1, sonFiltre: 'echo' }] })[0]!, /demandent « gain »/);
});

test('un calque code entend une piste accélérée à sa vitesse', () => {
  const plat = [1, 1, 1, 1];
  const rythme: Rythme = { version: 1, source: 'm', taille: 0, modifie: 0, duree: 4, tempo: 60, temps: [0.5, 1.5, 2.5, 3.5], attaques: [], cadence: 1, enveloppes: { volume: [0, 1, 2, 3], graves: plat, mediums: plat, aigus: plat } };
  const p = { ...piste('m', 'm.wav', { debut: 1 }), vitesse: 2 };
  const a = sonA(rythme, [], p, 1.5); // 1 s de la source
  assert.equal(a.volume, 1);
  assert.equal(a.tempo, 120);
  proche(sonA(rythme, [], p, 1.375).depuisTemps, 0.125, 1e-9, 'le temps de 0,5 s entendu à 0,25 s');
  assert.equal(sonA(rythme, [], p, 3.1).volume, 0, 'finie en deux secondes');
});

/** Centre de gravité du spectre (Hz) d'une tranche, par la puissance de la dérivée : suffit pour dire « monte » ou « descend ». */
function brillance(x: Float64Array, de: number, a: number): number {
  const t = tranche(x, de, a);
  let e = 0, d = 0;
  for (let i = 1; i < t.length; i++) { e += t[i]! ** 2; d += (t[i]! - t[i - 1]!) ** 2; }
  return (Math.sqrt(d / e) * HZ) / (2 * Math.PI);
}

test('sfx : chaque type sonne, sans claquer, à -3 dBFS, et se refait à l’identique', () => {
  assert.equal(Object.keys(SFX).length, 20);
  for (const type of Object.keys(SFX)) {
    const s = synthetiser({ type });
    let crete = 0, somme = 0;
    for (const c of [s.g, s.d]) for (const v of c) { crete = Math.max(crete, Math.abs(v)); somme += v; }
    proche(20 * Math.log10(crete), -3, 0.01, type);
    assert.ok(Math.abs(somme / (2 * s.g.length)) < 0.01, `${type} : composante continue`);
    assert.ok([s.g[0]!, s.d[0]!, s.g.at(-1)!, s.d.at(-1)!].every((v) => Math.abs(v) < 0.001), `${type} : bords`);
    assert.ok(db(s.g, 0, s.duree) > -45, `${type} : presque muet`);
    assert.ok(s.pic >= 0 && s.pic <= s.duree);
  }
  for (const type of ['whoosh', 'glitch', 'vent']) {
    assert.deepEqual(synthetiser({ type, graine: 7 }).g, synthetiser({ type, graine: 7 }).g);
    assert.notDeepEqual(synthetiser({ type, graine: 7 }).g, synthetiser({ type, graine: 8 }).g);
  }
});

test('sfx : le riser monte, la descente tombe, le whoosh culmine au milieu, le grave est grave', () => {
  const riser = synthetiser({ type: 'riser' }), descente = synthetiser({ type: 'descente' });
  assert.ok(brillance(riser.g, 2.6, 2.9) > 2 * brillance(riser.g, 0.6, 0.9));
  assert.ok(db(riser.g, 2.5, 2.9) > db(riser.g, 0.5, 0.9) + 12);
  assert.ok(brillance(descente.g, 0.05, 0.35) > 2 * brillance(descente.g, 1.4, 1.7));
  for (const duree of [0.6, 1.2]) {
    const w = synthetiser({ type: 'whoosh', duree });
    proche(w.pic / duree, 0.5, 0.12, 'sommet');
    assert.equal(w.duree, duree);
  }
  assert.ok(brillance(synthetiser({ type: 'whoosh-grave' }).g, 0.2, 0.7) < brillance(synthetiser({ type: 'whoosh' }).g, 0.15, 0.45) / 2);
});

test('sfx écrit un WAV stéréo 48 kHz avec sa fiche, sans rien remplacer', async () => {
  const a = sfx('commun', { type: 'pop' }), b = sfx('commun', { type: 'pop' });
  assert.deepEqual([a.source, b.source], ['medias/pop.wav', 'medias/pop-2.wav']);
  assert.ok(readFileSync(a.chemin).equals(readFileSync(b.chemin)));
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-show_entries', 'stream=sample_rate,channels:format=duration', '-of', 'csv=p=0', a.chemin]);
  assert.deepEqual(sortie.toString().trim().split('\n'), ['48000,2', '0.150000']);
  assert.equal(lireFiche(a.chemin)!.demande.pic, a.pic);
  assert.throws(() => sfx('commun', { type: 'boum' }), /Bruitage inconnu/);
  assert.throws(() => sfx('commun', { type: 'pop', intensite: 2 }), /Intensité/);
});

test('ponctuer : un bruit par entrée qui bouge, sommet au milieu du passage, sans doublon', async () => {
  const forme = (id: string, debut: number, effet: string): Calque => ({ id, type: 'forme', forme: 'rectangle', largeur: 1, hauteur: 1, debut, duree: 2, entree: { effet: effet as 'zoom', duree: 0.4 } });
  ecrireProjet({ ...creerProjet('points', 'points', 'short'), calques: [forme('tete', 0, 'zoom'), forme('a', 2, 'glisser-haut'), forme('double', 2, 'balayage-droite'), forme('doux', 4, 'fondu'), forme('b', 6, 'balayage-bas')] });
  const r = ponctuer('points', {});
  assert.deepEqual(r.ajoutes.map((x) => x.id), ['sfx_tete', 'sfx_a', 'sfx_b']);
  assert.deepEqual(r.ignores, [{ calque: 'double', raison: 'un autre bruit tombe au même moment' }, { calque: 'doux', raison: 'entrée « fondu » silencieuse' }]);
  const fiche = (s: PisteSon) => lireFiche(join(dossierDe('points'), s.source))!;
  assert.deepEqual(r.ajoutes.map((x) => x.source), ['medias/sfx-whoosh-1.wav', 'medias/sfx-whoosh-2.wav', 'medias/sfx-swoosh-papier-1.wav']);
  for (const [id, milieu] of [['sfx_tete', 0.2], ['sfx_a', 2.2], ['sfx_b', 6.2]] as const) {
    const s = lireProjet('points').sons.find((x) => x.id === id)!;
    proche(s.debut + Number(fiche(s).demande.pic) - (s.depart ?? 0), milieu, 0.002, id);
    assert.deepEqual([s.role, s.gain], ['effet', -14]);
  }
  assert.ok(lireProjet('points').sons[0]!.depart! > 0, 'entrée à 0 : on entre dans le son');
  // Ce qu'on entend vraiment : le plus fort du mixage tombe au milieu du passage.
  const m = await charger('points');
  await mixer(m, media('points.wav'), 0, m.images / m.ips);
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', media('points.wav'), '-ac', '1', '-f', 'f32le', '-']);
  const x = new Float32Array(sortie.buffer.slice(sortie.byteOffset, sortie.byteOffset + sortie.length));
  const tranches = Array.from({ length: 30 }, (_, i) => 1.5 + i * 0.05);
  proche(tranches.reduce((a, b) => (db(x, b, b + 0.05) > db(x, a, a + 0.05) ? b : a)) + 0.025, 2.2, 0.08, 'sommet entendu');

  assert.deepEqual(ponctuer('points', {}).ajoutes, []);
  assert.equal(lireProjet('points').sons.length, 3);
  const refait = ponctuer('points', { type: 'pop', gain: -20, remplacer: true });
  assert.deepEqual([refait.ajoutes.length, refait.retires, lireProjet('points').sons.length], [3, 3, 3]);
  assert.deepEqual(lireProjet('points').sons.map((s) => [s.source, s.gain]), [1, 2, 3].map((g) => [`medias/sfx-pop-${g}.wav`, -20]));
});

test('ponctuer : les habillages à entrée marquée sonnent, les autres sont listés avec la raison, sans doublon à la relance', () => {
  const habillage = (id: string, element: string, debut: number, parametres: Record<string, unknown> = {}): Calque => ({ id, type: 'code', module: `rude:habillage/${element}`, parametres, debut, duree: 2 });
  ecrireProjet({ ...creerProjet('habilles', 'habilles', 'short'), calques: [habillage('t', 'titre', 0), habillage('n', 'compteur', 3), habillage('p', 'progression', 0), habillage('pose', 'compteur', 6, { depart: 'pose' })] });
  const r = ponctuer('habilles', {});
  assert.deepEqual(r.ajoutes.map((x) => [x.calque, x.source, x.sommet]), [['t', 'medias/sfx-whoosh-1.wav', 0.2], ['n', 'medias/sfx-pop-1.wav', 3.2]]);
  assert.deepEqual(r.ignores.map((x) => x.calque), ['p', 'pose']);
  assert.ok(r.ignores.every((x) => x.raison));
  const encore = ponctuer('habilles', {});
  assert.deepEqual([encore.ajoutes, encore.ignores.length, lireProjet('habilles').sons.length], [[], 4, 2]);
  assert.equal(ponctuer('habilles', { remplacer: true }).retires, 2);
});

test('ponctuer choisit le bruit d’après le passage, varie les graines et s’arrête à quatre fichiers par genre', () => {
  const effets = ['glitch', 'file-gauche', 'zoom-flou', 'rebond', 'volets', 'balayage-haut', 'iris', 'rotation', 'file-droite', 'zoom', 'glisser-bas', 'flou'] as const;
  ecrireProjet({ ...creerProjet('genres', 'genres', 'short'), calques: effets.map((effet, i): Calque => ({ id: `c${i}`, type: 'forme', forme: 'rectangle', largeur: 1, hauteur: 1, debut: 1 + 2 * i, duree: 1.5, entree: { effet, duree: 0.4 } })) });
  const r = ponctuer('genres', {});
  assert.deepEqual(r.ajoutes.map((x) => x.source.slice('medias/sfx-'.length, -4)), [
    'glitch-1', 'whoosh-1', 'whoosh-2', 'pop-1', 'swoosh-papier-1', 'swoosh-papier-2', 'whoosh-grave-1', 'whoosh-3', 'whoosh-4', 'whoosh-1', 'whoosh-2',
  ]);
  assert.equal(r.sources.length, 9);
  const lire = (g: number) => readFileSync(join(dossierDe('genres'), `medias/sfx-whoosh-${g}.wav`));
  assert.ok(!lire(1).equals(lire(2)));
  assert.notDeepEqual(synthetiser({ type: 'pop', graine: 1 }).g, synthetiser({ type: 'pop', graine: 2 }).g);
  // Refaire ne crée aucun fichier de plus.
  assert.deepEqual(ponctuer('genres', { remplacer: true }).sources, r.sources);
  for (const type of ['vinyle', 'vent', 'tic-tac']) assert.throws(() => ponctuer('genres', { type }), /son continu/);
  assert.throws(() => ponctuer('genres', { type: 'boum' }), /Bruitage inconnu/);
});

test('ondes dessine le son à sa place, avec les mots', async () => {
  const r = await ondes('commun', { source: 'medias/troue.wav' });
  assert.deepEqual([r.de, r.a, r.mots], [0, 3, 0]);
  const image = await loadImage(r.fichier);
  const c = createCanvas(image.width, image.height).getContext('2d');
  c.drawImage(image, 0, 0);
  /** Pixels bleus de l'onde dans la colonne d'un instant. */
  const hauteur = (t: number) => {
    const d = c.getImageData(Math.round(20 + (t / 3) * (image.width - 40)), 70, 1, 300).data;
    return d.filter((_, i) => i % 4 === 2 && d[i]! > 150 && d[i - 2]! < 160).length;
  };
  assert.ok(hauteur(1.5) > 100 && hauteur(0.5) < 4 && hauteur(2.5) < 4, `${hauteur(0.5)} ${hauteur(1.5)} ${hauteur(2.5)}`);
  const extrait = await ondes('commun', { source: 'medias/troue.wav', de: 1, a: 2 });
  assert.match(extrait.fichier, /troue-ondes-1-2\.png$/);
  await assert.rejects(ondes('commun', { source: 'medias/troue.wav', de: 5 }), /Extrait vide/);
});

test('mesurer : volume, silences et conseils', async () => {
  const troue = await mesurer('commun', { source: 'medias/troue.wav' });
  proche(troue.volume!, -9.7, 1.5);
  proche(troue.crete!, -6, 0.3);
  assert.equal(troue.silences.length, 2);
  proche(troue.silences[0]!.fin, 1, 0.05);
  assert.ok(troue.conseils.some((c) => /"depart": (1|0\.99)\b/.test(c)), troue.conseils.join(' | '));
  const faible = join(dossierDe('commun'), 'medias', 'faible.wav');
  await ffmpeg(['-i', source('a440.wav'), '-af', 'volume=-25dB', faible]);
  assert.match((await mesurer('commun', { source: 'medias/faible.wav' })).conseils[0]!, /Son faible/);
});

test('au-delà de ×2 aucun son bref ne se perd, et les sons restent à leur place', async () => {
  // Un clic de 10 ms par seconde, à partir de 0,5 s.
  await ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*1000*t)*lt(mod(t+0.5,1),0.01)':s=48000:d=12", source('clics.wav')]);
  /** Instants (s) des clics entendus. */
  const clics = async (reste: Partial<PisteSon>) => {
    const [x] = await brut([piste('a', 'clics.wav', reste)], 49);
    const vus: [number, number][] = [];
    for (let i = 0; i < x.length; i++) {
      if (Math.abs(x[i]!) <= 0.1) continue;
      if (!vus.length || i - vus.at(-1)![1] > 4800) vus.push([i, i]);
      else vus.at(-1)![1] = i;
    }
    return vus.map(([d, f]) => (d + f) / 2 / HZ);
  };
  for (const [reste, tolerance] of [[{ vitesse: 4 }, 0.012], [{ vitesse: 3 }, 0.012], [{ vitesse: 0.5 }, 0.015], [{ vitesse: 1.15 }, 0.012], [{ hauteur: 12 }, 0.012], [{ hauteur: -12 }, 0.012], [{ vitesse: 0.25 }, 0.03]] as const) {
    const vus = await clics(reste), v = (reste as Partial<PisteSon>).vitesse ?? 1;
    assert.equal(vus.length, 12, JSON.stringify(reste));
    vus.forEach((t, i) => proche(t, (i + 0.505) / v, tolerance, JSON.stringify(reste)));
  }
});

test('des centaines de clés de volume passent', async () => {
  const cles = Array.from({ length: 300 }, (_, i) => ({ t: i * 0.02, v: i % 2 ? -12 : 0, courbe: 'douce' as const }));
  ecrireProjet({ ...creerProjet('cles', 'cles', 'short'), duree: 6, sons: [piste('a', 'a440.wav', { cles }), piste('b', 'milieu.wav', { cles })] });
  const m = await charger('cles');
  const { filtre } = graphe(sourcesDe(m, 6), 6);
  assert.ok(filtre.length > 1_048_576, `${filtre.length} : plus que la longueur d'une ligne de commande sur macOS`);
  await mixer(m, media('cles.wav'), 0, 6);
  assert.ok(!existsSync(media('cles.wav.graphe')));
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', media('cles.wav')]);
  proche(Number(sortie.toString()), 6, 0.001);
});

test('ponctuer --remplacer laisse les pistes posées à la main', () => {
  const forme = (id: string, debut: number): Calque => ({ id, type: 'forme', forme: 'rectangle', largeur: 1, hauteur: 1, debut, duree: 2, entree: { effet: 'zoom', duree: 0.4 } });
  ecrireProjet({ ...creerProjet('main', 'main', 'short'), calques: [forme('a', 1), forme('b', 4)] });
  ponctuer('main', {});
  const mienne = sfx('main', { type: 'impact', fichier: 'explosion' });
  const p = lireProjet('main');
  const posee = p.sons.find((s) => s.id === 'sfx_a')!;
  p.sons.push(
    { id: 'sfx_boum_perso', role: 'effet', source: mienne.source, debut: 5 },
    // Même fichier que ceux de ponctuer, mais aucun calque de ce nom.
    { id: 'sfx_intro', role: 'effet', source: posee.source, debut: 0 },
  );
  // La piste d'un calque, remplacée par un son choisi à la main.
  p.sons = p.sons.map((s) => (s.id === 'sfx_b' ? { ...s, source: mienne.source } : s));
  ecrireProjet(p);
  const r = ponctuer('main', { remplacer: true });
  assert.equal(r.retires, 1);
  assert.deepEqual(lireProjet('main').sons.map((s) => [s.id, s.source === mienne.source]), [['sfx_b', true], ['sfx_boum_perso', true], ['sfx_intro', false], ['sfx_a', false]]);
});

test('sfx refuse une durée trop courte pour donner un son', () => {
  for (const [type, mini] of [['frappe-clavier', 0.1], ['tic-tac', 0.1], ['battement-coeur', 0.4]] as const) {
    assert.throws(() => synthetiser({ type, duree: mini - 0.01 }), new RegExp(`Durée invalide pour ${type}`));
  }
  for (const type of Object.keys(SFX)) {
    const mini = ({ 'frappe-clavier': 0.1, 'tic-tac': 0.1, 'battement-coeur': 0.4 } as Record<string, number>)[type] ?? 0.05;
    for (const intensite of [0, 1]) assert.ok(db(synthetiser({ type, duree: mini, intensite }).g, 0, mini) > -60, `${type} à ${mini} s`);
  }
});

test('mesurer ne conseille de nettoyer le bruit que pour des paroles', async () => {
  // Un son net une seconde sur deux, sur un fond à -50 dBFS environ.
  await ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*400*t)*lt(mod(t,2),1)+0.02*(random(0)-0.5)':s=48000:d=8", source('bruite.wav')]);
  const conseils = async () => (await mesurer('commun', { source: 'medias/bruite.wav' })).conseils.join(' | ');
  assert.doesNotMatch(await conseils(), /Bruit de fond|nettoyer/);
  ecrireFiche(source('bruite.wav'), { fichier: 'medias/bruite.wav', outil: 'importer', cree: '', demande: {}, mots: [{ texte: 'bonjour', debut: 0, fin: 1 }] });
  assert.match(await conseils(), /Bruit de fond audible .* rude nettoyer/);
});

test('une musique qui se tait trop tôt est signalée, un son muet refusé', async () => {
  const fabrique = async (nom: string, expression: string, d: number) => {
    await ffmpeg(['-f', 'lavfi', '-i', `aevalsrc='${expression}':s=44100:d=${d}`, source(nom)]);
    return source(nom);
  };
  // Musique jusqu'à 7 s, puis une queue faible et un éclat de 0,2 s à la fin.
  const courte = await fabrique('courte.wav', '0.3*sin(2*PI*300*t)*lt(t,7)+0.004*sin(2*PI*300*t)+0.07*sin(2*PI*900*t)*between(t,9,9.2)', 10);
  const r = await controlerSon(courte, 'musique', 10);
  proche(r.finUtile!, 7, 0.5);
  assert.match(r.avertissements!.join(), /se tait vers .* 10 s demandées.*"duree".*"fonduSortie".*"boucle"/);
  assert.deepEqual(await controlerSon(await fabrique('pleine.wav', '0.3*sin(2*PI*300*t)', 10), 'musique', 10), { finUtile: 10 });
  assert.deepEqual(await controlerSon(courte, 'bruitage', 10), {});
  const muet = await fabrique('muet.wav', '0', 2);
  await assert.rejects(controlerSon(muet, 'bruitage', 2), /bruitage généré est entièrement muet/);
  await assert.rejects(controlerSon(muet, 'musique', 2), /musique générée est entièrement muet/);
});

test('rude soustitrer ne rend qu’un résumé', async () => {
  const mots = Array.from({ length: 40 }, (_, i) => ({ texte: i % 4 === 3 ? `mot${i}.` : `mot${i}`, debut: i * 0.1, fin: i * 0.1 + 0.08 }));
  creerProjet('resume', 'resume', 'short');
  await ffmpeg(['-i', source('a440.wav'), '-t', '4', join(dossierDe('resume'), 'medias/v.wav')]);
  ecrireFiche(join(dossierDe('resume'), 'medias/v.wav'), { fichier: 'medias/v.wav', outil: 'voix', cree: '', demande: {}, mots });
  ecrireProjet({ ...lireProjet('resume'), duree: 5, sons: [{ id: 'v', role: 'voix', source: 'medias/v.wav', debut: 0, duree: 5, vitesse: 0.5 }] });
  const { sortie } = await lancer(join(RACINE, 'bin/rude'), ['soustitrer', 'resume']);
  const r = JSON.parse(sortie.toString()) as { fichier: string; segments: number; duree: number; debut: string[] };
  const ecrit = JSON.parse(readFileSync(join(dossierDe('resume'), r.fichier), 'utf8')) as { segments: { texte: string; fin: number }[] };
  assert.ok(ecrit.segments.length > 3);
  assert.deepEqual([r.segments, r.duree, r.debut], [ecrit.segments.length, ecrit.segments.at(-1)!.fin, ecrit.segments.slice(0, 3).map((s) => s.texte)]);
  assert.ok(!sortie.toString().includes('"mots"'));
});

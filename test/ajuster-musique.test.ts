import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dossier = mkdtempSync(join(tmpdir(), 'rude-ajuster-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { ajusterMusique, chercherSauts } = await import('../src/montage/ajuster-musique.ts');
const { analyserRythme, lireRythme } = await import('../src/montage/rythme.ts');
const { creerProjet, dossierDe, lireFiche, lireProjet } = await import('../src/noyau/projet.ts');
const { ffmpeg, lancer } = await import('../src/noyau/processus.ts');
const { RACINE } = await import('../src/noyau/config.ts');

const HZ = 48000;
const sansPython = !existsSync(join(RACINE, 'python/rythme/.venv/bin/python')) && 'environnement python/rythme absent';
const media = (p: string, n: string) => join(dossierDe(p), 'medias', n);

async function ecrire(chemin: string, x: Float32Array) {
  writeFileSync(`${chemin}.f32`, new Uint8Array(x.buffer));
  await ffmpeg(['-f', 'f32le', '-ar', String(HZ), '-ac', '1', '-i', `${chemin}.f32`, chemin]);
  rmSync(`${chemin}.f32`);
}
async function lire(chemin: string) {
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', chemin, '-ac', '1', '-ar', String(HZ), '-f', 'f32le', 'pipe:1']);
  return new Float32Array(sortie.buffer.slice(sortie.byteOffset, sortie.byteOffset + sortie.length));
}

/** Un coup (grave et clic aigu) à chaque instant donné. */
function coups(x: Float32Array, instants: number[]) {
  for (const t of instants) for (let i = 0; i < 0.12 * HZ; i++) {
    const o = Math.round(t * HZ) + i, u = i / HZ;
    if (o < x.length) x[o] = x[o]! + 0.4 * Math.sin(2 * Math.PI * 70 * u) * Math.exp(-u * 30) + (u < 0.004 ? 0.4 * Math.sin(2 * Math.PI * 4000 * u) : 0);
  }
}

/** 120 BPM, quatre accords d'une mesure qui tournent, puis un dernier coup sur un accord qui s'éteint à 3,5 kHz près. */
function morceau(temps: number, fin = true) {
  const x = new Float32Array(Math.round((0.25 + temps * 0.5 + 2.5) * HZ));
  // Fréquences entières : le motif de 8 s se répète à l'échantillon près.
  const accords = [[262, 330, 392], [349, 440, 523], [294, 370, 440], [392, 494, 587]];
  const borne = 0.25 + temps * 0.5;
  for (let i = 0; i < x.length; i++) {
    const t = i / HZ;
    if (t > borne && !fin) break;
    const mesure = Math.floor((t - 0.25 + 8) / 2) % 4;
    const g = t > borne ? Math.exp(-(t - borne) * 3) : 1;
    for (const f of accords[t > borne ? 0 : mesure]!) x[i] = x[i]! + 0.06 * g * Math.sin(2 * Math.PI * f * t);
  }
  coups(x, Array.from({ length: temps + (fin ? 1 : 0) }, (_, i) => 0.25 + 0.5 * i));
  return fin ? x : x.subarray(0, Math.round(borne * HZ));
}

/** Instants des clics aigus. */
function attaques(x: Float32Array) {
  const trouves: number[] = [];
  for (let i = 1, libre = 0; i < x.length; i++) if (i >= libre && Math.abs(x[i]! - x[i - 1]!) > 0.1) { trouves.push(i / HZ); libre = i + 0.2 * HZ; }
  return trouves;
}
const cassure = (x: Float32Array) => { let m = 0; for (let i = 1; i < x.length - 1; i++) m = Math.max(m, Math.abs(x[i + 1]! - 2 * x[i]! + x[i - 1]!)); return m; };
const rms = (x: Float32Array, de: number, a: number) => { let s = 0; for (let i = Math.round(de * HZ); i < Math.round(a * HZ); i++) s += x[i]! ** 2; return Math.sqrt(s / ((a - de) * HZ)); };

test('les sauts tombent juste, au moins cher, et ne comblent pas un manque', () => {
  const temps = Array.from({ length: 64 }, (_, i) => 1 + i * 0.5);
  const cout = (i: number, j: number) => ((j - i) % 16 === 0 ? 0.1 : 3);
  for (const duree of [20, 33, 60]) {
    const sauts = chercherSauts(temps, 2, duree, cout)!;
    let p = 0, joue = 0;
    for (const s of sauts) { joue += temps[s.de]! - temps[p]!; p = s.vers; }
    const total = 1 + joue + (temps.at(-1)! - temps[p]!) + 2;
    assert.ok(total >= duree - 0.1 && total < duree + 8, `${total} pour ${duree}`);
    assert.ok(sauts.every((s) => (s.vers - s.de) % 16 === 0), JSON.stringify(sauts));
  }
});

test('raccourcir et allonger : durée exacte, temps réguliers, ni clic ni creux, vraie fin', { skip: sansPython }, async (t) => {
  creerProjet('ajuste', 'a', 'short');
  const source = morceau(96);
  await ecrire(media('ajuste', 'm.wav'), source);
  const original = await lire(media('ajuste', 'm.wav'));
  for (const duree of [23.4, 90]) {
    const r = await ajusterMusique('ajuste', { source: 'medias/m.wav', duree });
    const x = await lire(r.chemin);
    assert.equal(x.length, Math.round(duree * HZ), 'à l’échantillon près');
    assert.ok(r.raccords.length >= 1);
    assert.equal(r.fin, 'vraie');
    const a = attaques(x);
    const ecarts = a.slice(1).map((v, i) => v - a[i]!);
    const pire = Math.max(...ecarts.map((e) => Math.abs(e - 0.5)));
    t.diagnostic(`${duree} s : ${r.raccords.length} raccords, ${a.length} coups, pire écart ${(pire * 1000).toFixed(2)} ms, cassure ${(cassure(x) / cassure(original)).toFixed(2)}`);
    // Tempo continu : chaque coup, raccords compris, à 2 ms de la grille.
    assert.ok(pire < 0.002, `${pire}`);
    assert.ok(a.length >= Math.floor(duree * 2) - 7, `${a.length} coups`);
    assert.ok(cassure(x) <= 1.1 * cassure(original), 'clic');
    // Aucun creux : le niveau de chaque demi-temps reste celui du morceau.
    const repere = rms(original, 4.3, 4.5);
    for (const c of r.raccords) for (const d of [-0.05, -0.03, 0]) assert.ok(rms(x, c.t + d, c.t + d + 0.02) > 0.5 * repere, `creux à ${c.t + d}`);
    // La dernière seconde et demie est celle de la source.
    const n = Math.round(1.5 * HZ), dernier = original.length - x.length;
    let meilleur = Infinity;
    // La fin utile coupe le silence qui traîne : on cherche le décalage.
    for (let k = 0; k < HZ; k += 1) {
      const d = dernier - k;
      if (Math.abs(x[x.length - n]! - original[d + x.length - n]!) > 1e-4) continue;
      let pireEcart = 0;
      for (let i = x.length - n; i < x.length; i += 7) pireEcart = Math.max(pireEcart, Math.abs(x[i]! - original[d + i]!));
      meilleur = Math.min(meilleur, pireEcart);
      if (meilleur < 1e-4) break;
    }
    assert.ok(meilleur < 1e-4, `fin différente (${meilleur})`);
    assert.equal(lireFiche(r.chemin)!.duree, duree);
  }
  assert.equal(lireProjet('ajuste').sons.length, 0, 'le montage n’est pas touché');
});

test('source coupée en plein élan, durées impossibles et son sans temps', { skip: sansPython }, async () => {
  creerProjet('bords', 'b', 'short');
  await ecrire(media('bords', 'net.wav'), morceau(64, false));
  const r = await ajusterMusique('bords', { source: 'medias/net.wav', duree: 20 });
  assert.equal(r.fin, 'fondu');
  const x = await lire(r.chemin);
  assert.ok(rms(x, 19.95, 20) < 0.1 * rms(x, 10, 11));
  await assert.rejects(ajusterMusique('bords', { source: 'medias/net.wav', duree: 3 }), /trop court|Impossible/);
  await assert.rejects(ajusterMusique('bords', { source: 'medias/net.wav', duree: 2 }), /Durée demandée/);
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=f=440:d=10', media('bords', 'note.wav')]);
  await assert.rejects(ajusterMusique('bords', { source: 'medias/note.wav', duree: 20 }), /Pas assez de temps/);
});

test('tempo qui dérive ou qui change : les temps suivent la vérité', { skip: sansPython }, async (t) => {
  creerProjet('tempo', 't', 'short');
  const cas: [string, (t: number) => number, boolean][] = [
    ['stable', () => 120, false],
    ['derive', (u) => 90 + (40 * u) / 60, true],
    ['change', (u) => (u < 30 ? 90 : 140), true],
    ['proche', (u) => (u < 30 ? 100 : 118), true],
  ];
  for (const [nom, bpm, variable] of cas) {
    const verite = [0.3];
    while (verite.at(-1)! < 59) verite.push(verite.at(-1)! + 60 / bpm(verite.at(-1)!));
    const x = new Float32Array(60 * HZ);
    coups(x, verite);
    await ecrire(media('tempo', `${nom}.wav`), x);
    await analyserRythme('tempo', `medias/${nom}.wav`);
    const r = lireRythme('tempo', `medias/${nom}.wav`);
    const justes = verite.filter((v) => r.temps.some((b) => Math.abs(b - v) < 0.05)).length / verite.length;
    const faux = r.temps.filter((b) => !verite.some((v) => Math.abs(b - v) < 0.05)).length / r.temps.length;
    t.diagnostic(`${nom} : ${(100 * justes).toFixed(0)} % retrouvés, ${(100 * faux).toFixed(0)} % faux, ${JSON.stringify(r.variable ?? null)}`);
    assert.ok(justes > 0.93, `${nom} : ${justes}`);
    assert.ok(faux < 0.05, `${nom} : ${faux} faux`);
    assert.equal(!!r.variable, variable, nom);
  }
});

test('une analyse de rythme suit le contenu du son, pas les dates', { skip: sansPython }, async () => {
  creerProjet('dates', 'd', 'short');
  const chemin = media('dates', 'son.wav'), analyse = join(dossierDe('dates'), 'analyses/son.rythme.json');
  // Plus d'un mégaoctet : l'empreinte ne lit alors que des tranches.
  const x = morceau(40);
  await ecrire(chemin, x);
  await analyserRythme('dates', 'medias/son.wav');
  const autreDate = () => utimesSync(chemin, new Date(2001, 0, 1), new Date(2001, 0, 1));
  autreDate();
  assert.ok(lireRythme('dates', 'medias/son.wav'), 'une copie sans les dates se charge');
  assert.equal((await analyserRythme('dates', 'medias/son.wav')).reutilise, true);

  // Même taille, autre contenu au milieu.
  const octets = readFileSync(chemin);
  octets.fill(0, octets.length >> 2, (3 * octets.length) >> 2);
  writeFileSync(chemin, octets);
  assert.throws(() => lireRythme('dates', 'medias/son.wav'), /périmée/);

  // Analyse d'avant l'empreinte : la date décide, et « rude rythme » la complète sans recalculer.
  await analyserRythme('dates', 'medias/son.wav');
  const { empreinte, ...ancienne } = JSON.parse(readFileSync(analyse, 'utf8'));
  writeFileSync(analyse, JSON.stringify(ancienne));
  assert.ok(lireRythme('dates', 'medias/son.wav'));
  assert.equal((await analyserRythme('dates', 'medias/son.wav')).reutilise, true);
  assert.equal(JSON.parse(readFileSync(analyse, 'utf8')).empreinte, empreinte);
  writeFileSync(analyse, JSON.stringify(ancienne));
  autreDate();
  assert.throws(() => lireRythme('dates', 'medias/son.wav'), /périmée/);
});

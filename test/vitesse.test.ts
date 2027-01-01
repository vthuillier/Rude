// Rendu réparti sur plusieurs fils : mêmes images, même son, aucun raccord visible, rien qui traîne.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Calque, PisteSon } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-vitesse-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';

const { creerProjet, ecrireProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { ffmpeg, lancer } = await import('../src/noyau/processus.ts');
const { rendre } = await import('../src/rendu/index.ts');
const { decouper, nombreDeFils } = await import('../src/rendu/fils.ts');
const { Decodeur } = await import('../src/rendu/video.ts');

const L = 320, H = 568, IMAGES = 100;
after(() => rmSync(dossier, { recursive: true, force: true }));

/** Une vidéo où chaque image diffère, coupée en plein plan par les bornes des tronçons, du texte animé et un son. */
function projet(nom: string, plus: Calque[] = [], duree = IMAGES / 30) {
  const p = creerProjet(nom, nom, 'short');
  const source = join(dossier, 'mire.mp4');
  const calques: Calque[] = [
    { id: 'plan', type: 'video', source, debut: 0, duree, depart: 0.4 },
    { id: 'titre', type: 'texte', texte: 'Bonne année', debut: 0.5, duree: duree - 0.5, entree: { effet: 'glisser-haut', duree: 1.5 } },
    ...plus,
  ];
  const sons: PisteSon[] = [{ id: 's', source, debut: 0, duree, role: 'voix' }];
  ecrireProjet({ ...p, format: { largeur: L, hauteur: H, ips: 30 }, calques, sons });
}

before(() => ffmpeg(['-f', 'lavfi', '-i', `testsrc2=s=640x360:r=30:d=30`, '-f', 'lavfi', '-i', 'sine=f=440:d=30', '-g', '60', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(dossier, 'mire.mp4')]));

async function empreintes(fichier: string, piste: '0:v' | '0:a') {
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', fichier, '-map', piste, '-f', 'framemd5', '-']);
  // Rang, horodatage, durée et contenu de chaque image.
  return sortie.toString().split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').map((x) => x.trim()).slice(1).join(' '));
}

/** Rien de provisoire à côté des rendus, ni de ffmpeg encore attaché au projet. */
function rienNeTraine(nom: string, rendus: number) {
  assert.deepEqual(readdirSync(join(dossierDe(nom), 'rendus')).filter((f) => f.startsWith('.')), []);
  assert.equal(readdirSync(join(dossierDe(nom), 'rendus')).length, rendus);
  assert.equal(spawnSync('pgrep', ['-f', `ffmpeg.*${dossier}`]).stdout.toString(), '');
}

test('découpe : toutes les images, une fois chacune, dans l’ordre', () => {
  for (const [de, a, n] of [[0, 100, 3], [7, 1737, 3], [0, 2, 3]] as const) {
    const parts = decouper(de, a, n);
    assert.equal(parts[0]![0], de);
    assert.equal(parts.at(-1)![1], a);
    parts.forEach(([x, y], i) => assert.ok(y > x && (!i || x === parts[i - 1]![1])));
  }
  assert.equal(nombreDeFils(299), 1);
});

// ProRes est intra et déterministe : à images égales avant encodage, fichier décodé égal.
for (const transparent of [false, true]) {
  test(`ProRes${transparent ? ' transparent' : ''} sur 3 fils : images, horodatages et son identiques à 1 fil`, async () => {
    const nom = `prores${transparent ? '-alpha' : ''}`;
    projet(nom);
    const reglages = transparent ? { transparent: true } : { codec: 'prores' as const };
    const un = await rendre(nom, { ...reglages, fils: 1, sortie: join(dossierDe(nom), 'rendus', 'un.mov') });
    const trois = await rendre(nom, { ...reglages, fils: 3, sortie: join(dossierDe(nom), 'rendus', 'trois.mov') });
    assert.equal(trois.images, IMAGES);
    const images = await empreintes(un.fichier, '0:v');
    assert.equal(images.length, IMAGES);
    assert.equal(new Set(images).size, IMAGES);
    assert.deepEqual(await empreintes(trois.fichier, '0:v'), images);
    assert.deepEqual(await empreintes(trois.fichier, '0:a'), await empreintes(un.fichier, '0:a'));
    rienNeTraine(nom, 2);
  });
}

// Une source qui a une piste son, et un plan assez long pour qu'un saut passe par `-ss` (au-delà de 4 s).
test('saut dans une source avec son : la même image qu’en lecture continue', async () => {
  const source = { fichier: join(dossier, 'mire.mp4'), duree: 30, largeur: 640, hauteur: 360, codec: 'h264', matrice: 'unknown', audio: true };
  for (const [depart, vitesse] of [[0, 1], [0.7, 1.5]] as const) {
    const reglage = { depart, vitesse, ips: 30, largeur: 160, hauteur: 90, recadrer: false };
    const continu = new Decodeur(source, reglage);
    const images: Buffer[] = [];
    for (let k = 0; k <= 300; k++) images.push(Buffer.from((await continu.lire(k)).pixels));
    // Fermés avant de vérifier : un ffmpeg resté ouvert empêcherait un test en échec de finir.
    continu.fermer();
    for (const k of [121, 150, 240, 300]) {
      const saut = new Decodeur(source, { ...reglage, premiere: k });
      const pixels = Buffer.from((await saut.lire(k)).pixels);
      saut.fermer();
      assert.equal(images.findIndex((i) => i.equals(pixels)), k, `départ ${depart}, vitesse ${vitesse}, image ${k}`);
    }
  }
  // Et donc un tronçon qui commence au milieu d'un long plan.
  projet('long', [], 18);
  const un = await rendre('long', { codec: 'prores', fils: 1, sortie: join(dossierDe('long'), 'rendus', 'un.mov') });
  const trois = await rendre('long', { codec: 'prores', fils: 3, sortie: join(dossierDe('long'), 'rendus', 'trois.mov') });
  assert.deepEqual(await empreintes(trois.fichier, '0:v'), await empreintes(un.fichier, '0:v'));
});

test('H.264 et extrait : raccords sans image perdue, doublée ni décalée', async () => {
  projet('h264');
  for (const [i, extrait] of [{}, { de: 0.7, a: 2.9 }].entries()) {
    const un = await rendre('h264', { ...extrait, fils: 1, sortie: join(dossierDe('h264'), 'rendus', `un${i}.mp4`) });
    const trois = await rendre('h264', { ...extrait, fils: 3, sortie: join(dossierDe('h264'), 'rendus', `trois${i}.mp4`) });
    const a = await empreintes(un.fichier, '0:v'), b = await empreintes(trois.fichier, '0:v');
    assert.equal(b.length, i ? 66 : IMAGES);
    assert.deepEqual(b.map((l) => l.split(' ').slice(0, 3)), a.map((l) => l.split(' ').slice(0, 3)));
    assert.deepEqual(await empreintes(trois.fichier, '0:a'), await empreintes(un.fichier, '0:a'));
    // Image par image : une seule image de décalage ferait tomber le rapport bien sous 30 dB.
    const journal = join(dossier, 'psnr.txt');
    await ffmpeg(['-i', un.fichier, '-i', trois.fichier, '-lavfi', `[0:v][1:v]psnr=stats_file=${journal}`, '-f', 'null', '-']);
    const { sortie } = await lancer('cat', [journal]);
    const pires = [...sortie.toString().matchAll(/psnr_avg:([\d.]+|inf)/g)].map((m) => (m[1] === 'inf' ? 99 : Number(m[1])));
    assert.equal(pires.length, b.length);
    assert.ok(Math.min(...pires) > 35, `image la plus éloignée : ${Math.min(...pires)} dB`);
  }
  rienNeTraine('h264', 4);
});

test('un calque qui échoue dans un fil : message utile, rien ne reste', async () => {
  const module = join(dossier, 'casse.mjs');
  writeFileSync(module, 'export function dessiner(_ctx, { t }) { if (t > 2.5) throw new Error("boum"); }');
  projet('panne', [{ id: 'casse', type: 'code', module, debut: 0, duree: IMAGES / 30 }]);
  await assert.rejects(rendre('panne', { fils: 3 }), /Calque « casse ».*boum/s);
  rienNeTraine('panne', 0);
});

test('interruption : code 130, ni processus ni fichier partiel', async () => {
  // Le dernier cas est un Ctrl+C au clavier : tout le groupe reçoit le signal, ffmpeg compris.
  for (const [fils, groupe] of [[1, false], [3, false], [3, true]] as const) {
    const nom = `coupe${fils}${groupe ? '-groupe' : ''}`;
    projet(nom, [], 30);
    const script = `const { rendre } = await import(${JSON.stringify(new URL('../src/rendu/index.ts', import.meta.url).href)}); await rendre('${nom}', { fils: ${fils} });`;
    const p = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'ignore', detached: groupe });
    const fin = once(p, 'exit');
    // On coupe une fois les encodeurs ouverts.
    const ouvert = () => spawnSync('pgrep', ['-f', `ffmpeg.*rawvideo.*-i pipe:0.*${dossier}/${nom}/`]).status === 0;
    for (let i = 0; i < 400 && !ouvert(); i++) await new Promise((ok) => setTimeout(ok, 25));
    assert.ok(ouvert(), 'le rendu n’a pas démarré');
    await new Promise((ok) => setTimeout(ok, 300));
    if (groupe) process.kill(-p.pid!, 'SIGINT'); else p.kill('SIGINT');
    assert.equal((await fin)[0], 130);
    await new Promise((ok) => setTimeout(ok, 500));
    assert.ok(existsSync(join(dossierDe(nom), 'rendus')));
    rienNeTraine(nom, 0);
  }
});

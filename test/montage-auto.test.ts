import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { CalqueVideo, Rythme } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-auto-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, lireProjet, ecrireProjet, dossierDe, ecrireJson, ecrireFiche, lireFiche } = await import('../src/noyau/projet.ts');
const { ffmpeg, lancer, sonder } = await import('../src/noyau/processus.ts');
const { rendre } = await import('../src/rendu/index.ts');
const { choisir, ressemblance } = await import('../src/montage/reperer.ts');
const { reperer, monterMusique, stabiliser, ameliorer, accelerer, assembler } = await import('../src/montage/index.ts');
const { decouper, distribuer, grille } = await import('../src/montage/monter-musique.ts');
const { analyser } = await import('../src/montage/analyser.ts');
const { ecartsTexte } = await import('../src/montage/texte.ts');
const { courbe, lireCles, vitesseA } = await import('../src/montage/ameliorer.ts');

const x264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-g', '15', '-pix_fmt', 'yuv420p'];
const P = 'auto';
let medias: string;
const media = (n: string) => join(medias, n);

/** Des formes nettes qui défilent : une scène différente par graine. */
const scene = (graine: number, d: number, filtres = '') =>
  `cellauto=s=80x45:r=30:rule=${[30, 90, 110, 45][graine % 4]}:seed=${graine + 1}:random_fill_ratio=0.5,trim=duration=${d},scale=320:180:flags=neighbor,format=yuv420p,lutyuv=y=val*0.6+40,hue=h=${graine * 80}${filtres}`;

/** Petites images grises ou en couleur, pour mesurer ce qui a été rendu. */
async function images(fichier: string, l = 32, h = 18, format = 'gray') {
  const n = l * h * (format === 'gray' ? 1 : 3);
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', fichier, '-vf', `scale=${l}:${h}:flags=area,format=${format}`, '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']);
  return Array.from({ length: sortie.length / n }, (_, i) => sortie.subarray(i * n, (i + 1) * n));
}
const ecart = (a: Uint8Array, b: Uint8Array) => a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length;
const moyenne = (a: Uint8Array) => a.reduce((s, v) => s + v, 0) / a.length;
async function son(fichier: string) {
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', fichier, '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 'f32le', 'pipe:1']);
  return new Float32Array(sortie.buffer.slice(sortie.byteOffset, sortie.byteOffset + sortie.length));
}
const energie = (x: Float32Array, de: number, a: number) => Math.sqrt(x.slice(de * 8000, a * 8000).reduce((s, v) => s + v * v, 0) / ((a - de) * 8000));

before(async () => {
  const p = creerProjet(P, P, 'youtube');
  ecrireProjet({ ...p, format: { largeur: 320, hauteur: 180, ips: 30 } });
  medias = join(dossierDe(P), 'medias');
  // Six plans de 5 s : net, noir, flou, net, surexposé, net.
  const plans = [scene(0, 5), 'color=black:s=320x180:r=30:d=5', scene(1, 5, ',gblur=sigma=9'), scene(2, 5), 'color=white:s=320x180:r=30:d=5', scene(3, 5)];
  await ffmpeg([...plans.flatMap((s) => ['-f', 'lavfi', '-i', s]), '-f', 'lavfi', '-i', 'anoisesrc=d=30:a=0.2:r=48000',
    '-filter_complex', `${plans.map((_, i) => `[${i}]format=yuv420p,setsar=1[v${i}]`).join(';')};${plans.map((_, i) => `[v${i}]`).join('')}concat=n=6:v=1:a=0[v]`,
    '-map', '[v]', '-map', '6:a', ...x264, '-c:a', 'pcm_s16le', media('rush.mov')]);
  // 120 à la minute, sourd pendant 8 s puis fort.
  await ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='if(lt(t,8),0.4,0.9)*sin(2*PI*80*t)*exp(-12*mod(t,0.5))+if(lt(t,8),0.2,0.6)*(random(0)-0.5)*exp(-25*mod(t,0.5))':s=48000:d=20", media('musique.wav')]);
});

const BONS = [[0, 5], [15, 20], [25, 30]];
const bon = (a: number, b: number) => BONS.some(([x, y]) => a >= x! - 0.2 && b <= y! + 0.2);

test('reperer garde les plans nets et bien exposés, sans recouvrement, et dessine la planche', async () => {
  const r = await reperer(P, { source: 'medias/rush.mov', nombre: 6, duree: 1 });
  assert.ok(r.plans >= 5 && r.plans <= 6, `${r.plans} plans`);
  assert.equal(r.moments.length, 6);
  for (const m of r.moments) assert.ok(bon(m.debut, m.fin), `moment raté gardé : ${m.debut} → ${m.fin}`);
  for (const [i, m] of r.moments.entries()) for (const n of r.moments.slice(i + 1)) assert.ok(m.fin <= n.debut || n.fin <= m.debut, 'recouvrement');
  assert.equal(r.moments[0]!.note, Math.max(...r.moments.map((m) => m.note)));
  for (const d of ['noir', 'flou', 'surexposé']) assert.ok((r.fenetresEcartees[d] ?? 0) > 0, `aucune fenêtre « ${d} » écartée`);
  const planche = await sonder(r.planche);
  assert.ok(planche.video!.largeur > 1500 && planche.video!.hauteur > 500);
});

test('grille et découpage : temps prolongés, plans courts quand ça monte, réguliers sans rythme', () => {
  assert.deepEqual(grille({ tempo: 120, temps: [2, 2.5, 3, 3.5, 5] }, 2, 6).map((t) => t.toFixed(1)), ['0.0', '0.5', '1.0', '1.5', '2.0', '2.5', '3.0', '3.5', '4.0']);
  const enveloppe = Array.from({ length: 20 * 60 }, (_, i) => (i < 8 * 60 ? 0.2 : 0.8));
  const r = { version: 1, source: '', taille: 0, modifie: 0, duree: 20, tempo: 120, temps: Array.from({ length: 40 }, (_, i) => i / 2), attaques: [], cadence: 60, enveloppes: { volume: enveloppe, graves: enveloppe, mediums: enveloppe, aigus: enveloppe } } satisfies Rythme;
  const { coupes, fort } = decouper(r, 0, 16, 'normal');
  assert.equal(coupes.at(-1), 16);
  const longueurs = coupes.slice(1).map((t, i) => [coupes[i]!, t - coupes[i]!] as const);
  assert.ok(Math.min(...longueurs.filter(([t]) => t < 6).map(([, l]) => l)) > Math.max(...longueurs.filter(([t]) => t >= 9).map(([, l]) => l)), JSON.stringify(coupes));
  assert.ok(Math.abs(fort - 8) <= 1.5, `temps fort à ${fort}`);
  assert.deepEqual(decouper({ ...r, tempo: 0, temps: [] }, 0, 10, 'normal').coupes, [0, 2, 4, 6, 8, 10]);
});

/** Un moment dont les tons chauds occupent la case `ou`. */
const moment = (source: string, debut: number, note: number, ou: number, visages = 0) => ({
  n: 0, rang: 100 - note, source, debut, fin: debut + 1, note, plan: [0, 100] as [number, number], dureeSource: 100, visages,
  chaud: Array.from({ length: 48 }, (_, i) => (i >= ou * 12 && i < (ou + 1) * 12 ? 80 : 0)), nettete: 0, mouvement: 0, tremblement: 0, luminosite: 0, son: 0, signature: [0],
});

test('distribuer : le meilleur d’abord, le second au temps fort, sources alternées, voisins différents', () => {
  const m = moment;
  const reserve = [m('a', 10, 90, 0), m('a', 20, 80, 1), m('a', 30, 70, 1), m('a', 40, 60, 2), m('b', 5, 50, 3), m('b', 15, 40, 2), m('b', 25, 30, 0)];
  const c = distribuer(reserve, [2, 2, 2, 2, 2, 2], 3);
  assert.equal(c[0]!.note, 90);
  assert.equal(c[3]!.note, 80);
  assert.equal(new Set(c).size, 6);
  assert.ok(c.filter((x, i) => i && x.source === c[i - 1]!.source).length <= 1, c.map((x) => x.source).join(''));
  for (let i = 1; i < c.length; i++) assert.ok(ressemblance(c[i]!, c[i - 1]!) < 0.6, `voisins semblables en ${i}`);
});

test('les gens d’abord : classés devant le paysage, puis sur le temps fort et au dernier plan', () => {
  // Même vidéo, avec des visages signalés entre 27 et 29 s : la fenêtre passe devant toutes les autres.
  const image = (i: number) => ({ lum: 120, blanc: 0, nettete: 100, couleur: 10, ecart: 5, dx: 0, dy: 0, saut: 0, signature: Array<number>(72).fill((i >> 3) * 5), chaud: Array<number>(48).fill(0) });
  const mesures = Array.from({ length: 240 }, (_, i) => image(i));
  const sans = choisir(mesures, [], 2, 5, 30).moments;
  const avec = choisir(mesures, [], 2, 5, 30, [{ t: 27, tailles: [0.2, 0.2] }, { t: 28, tailles: [0.2] }]).moments;
  assert.ok(sans.every((m) => !m.visages));
  assert.equal(avec[0]!.visages, 2);
  assert.ok(avec[0]!.debut >= 25 && avec[0]!.debut <= 28 && avec[0]!.note > sans[0]!.note + 30, JSON.stringify(avec[0]));

  const paysages = [90, 85, 80, 75].map((n, i) => moment('a', 10 * i, n, i));
  const gens = [moment('a', 60, 70, 0, 2), moment('a', 70, 60, 1, 1)];
  const c = distribuer([...paysages, ...gens], [2, 2, 2, 2, 2], 2);
  assert.deepEqual([c[2], c[4]], gens);
  assert.equal(distribuer([...paysages, gens[0]!], [2, 2, 2, 2, 2], 2)[4], gens[0]);
});

test('monter-musique : coupes sur les temps, sans trou, et visibles à la bonne image après rendu', async () => {
  const r = await monterMusique(P, { musique: 'medias/musique.wav', sources: ['medias/rush.mov'], duree: 14 });
  assert.equal(r.tempo > 100 && r.tempo < 140, true, `tempo ${r.tempo}`);
  const p = lireProjet(P);
  const calques = p.calques as CalqueVideo[];
  assert.ok(calques.length >= 4 && calques.every((c) => c.id.startsWith('mm_') && c.gain === -12));
  let fin = 0;
  for (const c of calques) { assert.ok(Math.abs(c.debut - fin) < 1e-5, 'trou'); fin = c.debut + c.duree; assert.ok(bon(c.depart!, c.depart! + c.duree) || c.duree > 2, `passage raté : ${c.depart}`); }
  assert.ok(Math.abs(fin - r.duree) < 1e-5 && Math.abs(fin - 14) < 0.6);
  const piste = p.sons.find((s) => s.id === 'mm_musique')!;
  assert.ok(piste.fonduSortie! > 0 && Math.abs(piste.duree! - fin) < 1e-5);
  const { temps } = JSON.parse(readFileSync(join(dossierDe(P), 'analyses/musique.rythme.json'), 'utf8')) as Rythme;
  const attendus = grille({ tempo: r.tempo, temps }, piste.depart!, piste.depart! + 14);
  for (const c of calques.slice(1)) assert.ok(Math.min(...attendus.map((t) => Math.abs(t - c.debut))) <= 1 / 30 + 0.02, `coupe hors temps : ${c.debut}`);

  for (const c of calques) assert.ok(Math.abs((c.debut + piste.depart!) * 2 - Math.round((c.debut + piste.depart!) * 2)) < 0.16 || c.debut === 0, `loin du battement : ${c.debut}`);
  const rendu = await rendre(P);
  const vues = await images(rendu.fichier);
  const source = await images(media('rush.mov'));
  for (const c of calques) {
    // La première et la dernière image de chaque plan sont bien celles de sa source : la coupe tombe à l'image.
    for (const n of [Math.round(c.debut * 30), Math.round((c.debut + c.duree) * 30) - 1]) {
      const attendue = Math.round((c.depart! + n / 30 - c.debut) * 30);
      assert.ok(ecart(vues[n]!, source[attendue]!) < 12, `${c.id}, image ${n} : ${ecart(vues[n]!, source[attendue]!)}`);
    }
  }

  await assert.rejects(monterMusique(P, { musique: 'medias/musique.wav', sources: ['medias/rush.mov'] }), /déjà/);
  await monterMusique(P, { musique: 'medias/musique.wav', sources: ['medias/rush.mov'], duree: 6, rythme: 'calme', remplacer: true });
  const apres = lireProjet(P);
  assert.equal(apres.sons.length, 1);
  assert.ok(apres.calques.length < calques.length);
});

test('stabiliser retire les secousses, sans bord noir, en gardant le son', async () => {
  await ffmpeg(['-f', 'lavfi', '-i', 'mandelbrot=s=800x480:r=30,trim=end_frame=1,loop=-1:1,format=yuv444p', '-f', 'lavfi', '-i', 'sine=f=440:d=3',
    '-vf', "crop=640:360:x='80+9*sin(t*23)+6*sin(t*41)':y='60+7*sin(t*31)+4*sin(t*53)',format=yuv420p", '-t', '3', ...x264, '-c:a', 'pcm_s16le', media('tremble.mov')]);
  const r = await stabiliser(P, { source: 'medias/tremble.mov' });
  assert.ok(r.secousseAvant > 0.8 && r.secousseApres < 0.2 * r.secousseAvant, `${r.secousseAvant} → ${r.secousseApres}`);
  assert.deepEqual([r.largeur, r.hauteur], [640, 360]);
  const vues = await images(r.chemin, 64, 36);
  assert.equal(vues.length, 90);
  for (const v of vues) assert.ok(Math.min(...v.subarray(0, 64)) > 20, 'bord noir');
  assert.ok(energie(await son(r.chemin), 1, 2) > 0.05);
});

test('ameliorer débruite, double la cadence et garde le son', async () => {
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=1', '-vf', 'format=yuv420p', ...x264, media('propre.mov')]);
  await ffmpeg(['-i', media('propre.mov'), '-f', 'lavfi', '-i', 'sine=f=440:d=1', '-vf', 'noise=c0s=22:c0f=t+u', ...x264, '-c:a', 'pcm_s16le', media('bruite.mov')]);
  const [propre, bruite] = await Promise.all([images(media('propre.mov'), 320, 180), images(media('bruite.mov'), 320, 180)]);
  const net = await ameliorer(P, { source: 'medias/bruite.mov', bruit: 'fort' });
  const apres = await images(net.chemin, 320, 180);
  assert.ok(ecart(apres[15]!, propre[15]!) < 0.8 * ecart(bruite[15]!, propre[15]!));
  assert.ok(energie(await son(net.chemin), 0, 1) > 0.05);
  const fluide = await ameliorer(P, { source: 'medias/propre.mov', ips: 60 });
  assert.equal((await images(fluide.chemin)).length, 60);
});

test('accelerer : durée de la courbe, images et son au même endroit, hauteur du son gardée', async () => {
  assert.throws(() => lireCles('0:1,0:2'), /illisible/);
  assert.throws(() => lireCles('0:20'), /illisible/);
  const cles = lireCles('0:1,1:1,2:0.4,4:0.4,5:2,6:2');
  assert.ok(Math.abs(vitesseA(cles, 1.5) - 0.7) < 1e-6);
  // Un éclair et un bip à 5,5 s.
  await ffmpeg(['-f', 'lavfi', '-i', "color=black:s=320x180:r=30:d=6,drawbox=c=white:t=fill:enable='between(t,5.5,5.7)'", '-f', 'lavfi', '-i', "aevalsrc='sin(2*PI*1000*t)*between(t,5.5,5.7)':s=48000:d=6",
    ...x264, '-c:a', 'pcm_s16le', media('eclair.mov')]);
  const r = await accelerer(P, { source: 'medias/eclair.mov', cles: '0:1,1:1,2:0.4,4:0.4,5:2,6:2' });
  const points = courbe(cles, 6);
  const total = points.at(-1)![1];
  assert.ok(total > 8 && total < 10);
  assert.ok(Math.abs(r.duree! - total) < 0.1, `${r.duree} au lieu de ${total}`);
  assert.ok(r.avertissements?.length, 'ralenti sans assez d’images non signalé');
  const attendu = total - (6 - 5.5) / 2;
  const eclair = (await images(r.chemin)).findIndex((v) => moyenne(v) > 128) / 30;
  assert.ok(Math.abs(eclair - attendu) < 0.07, `éclair à ${eclair}, attendu ${attendu}`);
  const x = await son(r.chemin);
  const bip = x.findIndex((v) => Math.abs(v) > 0.2) / 8000;
  assert.ok(Math.abs(bip - attendu) < 0.2, `bip à ${bip}, attendu ${attendu}`);
  const debut = Math.round((bip + 0.02) * 8000), tranche = x.slice(debut, debut + 400);
  const passages = tranche.filter((v, i) => i && v > 0 !== tranche[i - 1]! > 0).length;
  assert.ok(Math.abs(passages / (2 * 0.05) - 1000) < 80, `fréquence ${passages * 10}`);
});

test('assembler --transitions fondu : chevauchement, fondu à l’image et au son, rien sans l’option', async () => {
  const p = creerProjet('fondu', 'f', 'youtube');
  ecrireProjet({ ...p, format: { largeur: 320, hauteur: 180, ips: 30 } });
  const m = join(dossierDe('fondu'), 'medias');
  await ffmpeg(['-f', 'lavfi', '-i', "color=red:s=320x180:r=30:d=6,drawbox=c=blue:t=fill:enable='gte(t,3)'", '-f', 'lavfi', '-i', 'sine=f=440:d=6', ...x264, '-c:a', 'pcm_s16le', join(m, 'deux.mov')]);
  ecrireJson(join(dossierDe('fondu'), 'plan.json'), { source: 'medias/deux.mov', passages: [{ debut: 0.5, fin: 2.5, texte: '', garder: true }, { debut: 3.5, fin: 5.5, texte: '', garder: true }] });

  await assembler('fondu', { plan: 'plan.json' });
  const sans = lireProjet('fondu');
  assert.equal(sans.sons.length, 0);
  assert.deepEqual(sans.calques.map((c) => [c.debut, c.duree, (c as CalqueVideo).gain, c.entree]), [[0, 2, 0, undefined], [2, 2, 0, undefined]]);

  const r = await assembler('fondu', { plan: 'plan.json', transitions: 'fondu:0.4', remplacer: true });
  assert.equal(r.duree, 3.6);
  const avec = lireProjet('fondu');
  assert.deepEqual(avec.calques.map((c) => [c.debut, c.entree?.duree]), [[0, undefined], [1.6, 0.4]]);
  assert.deepEqual(avec.sons.map((s) => [s.fonduEntree, s.fonduSortie]), [[0.01, 0.4], [0.4, 0.01]]);
  const rendu = await rendre('fondu');
  const vues = await images(rendu.fichier, 4, 4, 'rgb24');
  const [rouge, , bleu] = vues[54]!;
  assert.ok(rouge! > 70 && rouge! < 190 && bleu! > 70 && bleu! < 190, `milieu du fondu : ${rouge}, ${bleu}`);
  assert.ok(vues[30]![0]! > 220 && vues[90]![2]! > 220);
  const x = await son(rendu.fichier);
  const niveau = energie(x, 0.5, 1);
  // Deux fondus qui se croisent : le son ne disparaît jamais.
  for (let t = 1.55; t < 2.1; t += 0.05) assert.ok(energie(x, t, t + 0.05) > 0.4 * niveau, `trou de son à ${t.toFixed(2)} s`);
  await assert.rejects(assembler('fondu', { plan: 'plan.json', transitions: 'volet:1' }), /illisible/);
});

test('écarts entre le texte voulu et l’entendu : ni ponctuation, ni casse, ni accents', () => {
  assert.deepEqual(ecartsTexte('Des transitions : iris, glitch. À toi !', 'des transitions iris glitch a toi'), { manquants: [], ajoutes: [], changes: [] });
  assert.deepEqual(ecartsTexte('Le glitch est là, tout prêt.', 'Le glitchs est là vraiment prêt maintenant'),
    { manquants: [], ajoutes: ['maintenant'], changes: [{ voulu: 'glitch', entendu: 'glitchs' }, { voulu: 'tout', entendu: 'vraiment' }] });
  assert.deepEqual(ecartsTexte('un deux trois', 'un trois').manquants, ['deux']);
});

test('analyser ne réécrit jamais la fiche d’une voix générée, et donne le bon conseil', async () => {
  // Deux sons muets : aucune transcription à lancer.
  await Promise.all(['voix.wav', 'micro.wav'].map((n) => ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '1', media(n)])));
  const fiche = (n: string, outil: string) => ({ fichier: `medias/${n}`, outil, cree: '', demande: { texte: 'Bonjour toi' }, texte: 'Bonjour toi', mots: [{ texte: 'Bonjour', debut: 0, fin: 0.4 }] });
  ecrireFiche(media('voix.wav'), fiche('voix.wav', 'voix'));
  ecrireFiche(media('micro.wav'), fiche('micro.wav', 'importer'));
  const avant = readFileSync(`${media('voix.wav')}.json`, 'utf8');
  const r = await analyser(P, { source: 'medias/voix.wav' });
  assert.equal(readFileSync(`${media('voix.wav')}.json`, 'utf8'), avant);
  assert.deepEqual(r.ecartsTexte!.manquants, ['Bonjour', 'toi']);
  const texte = readFileSync(join(dossierDe(P), r.texte), 'utf8');
  assert.match(texte, /rude soustitrer/);
  assert.doesNotMatch(texte, /derusher <projet>/);
  // Un rush : la fiche reçoit la transcription, comme avant.
  const rush = await analyser(P, { source: 'medias/micro.wav' });
  assert.equal(rush.ecartsTexte, undefined);
  assert.deepEqual(lireFiche(media('micro.wav'))!.mots, []);
});

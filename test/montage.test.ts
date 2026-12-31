import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { CalqueVideo, Mot } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-montage-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, lireProjet, ecrireProjet, dossierDe, lireFiche, ecrireFiche, ecrireJson } = await import('../src/noyau/projet.ts');
const { ffmpeg, lancer } = await import('../src/noyau/processus.ts');
const { rendre } = await import('../src/rendu/index.ts');
const { sousTitrerProjet, placer } = await import('../src/langue/index.ts');
const { importer, derusher, assembler, nettoyerSon, synchroniser } = await import('../src/montage/index.ts');
const { ausculter } = await import('../src/montage/importer.ts');
const { convertir } = await import('../src/montage/couleurs.ts');
const { hesitationsDuTexte } = await import('../src/montage/texte.ts');
const { estInvention } = await import('../src/montage/paroles.ts');

// Des chemins comme ceux d'un vrai Mac : espaces, accents, apostrophe.
const rushes = join(dossier, 'Vidéos d’été — à monter');
const rush = (n: string) => join(rushes, n);
const BIPS = [1, 2.5, 4];
/** Noir, avec un éclair blanc de 0,2 s et un bip au même instant. */
const eclairs = (ips: number, s = 6) => `color=black:s=320x240:r=${ips}:d=${s},drawbox=c=white:t=fill:enable='${BIPS.map((t) => `between(t,${t - 0.001},${t + 0.199})`).join('+')}'`;
const bips = (decalage = 0, s = 6) => `aevalsrc='0.7*sin(2*PI*1000*t)*(${BIPS.map((t) => `between(t,${t - decalage},${t - decalage + 0.2})`).join('+')})':s=48000:d=${s - decalage}`;
const x264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-pix_fmt', 'yuv420p'];

before(async () => {
  mkdirSync(rushes);
  await Promise.all([
    ffmpeg(['-f', 'lavfi', '-i', eclairs(30), '-f', 'lavfi', '-i', bips(), ...x264, '-c:a', 'aac', rush('prise régulière.mp4')]),
    // Cadence variable : des images manquent, les horodatages restent justes.
    ffmpeg(['-f', 'lavfi', '-i', `${eclairs(60)},select='eq(n\\,0)+gt(mod(n\\,7)\\,2)+eq(n\\,60)+eq(n\\,150)+eq(n\\,240)'`, '-f', 'lavfi', '-i', bips(), '-fps_mode', 'vfr', ...x264, '-c:a', 'aac', rush('cadence variable.mov')]),
    // Le son commence 0,5 s après l'image.
    ffmpeg(['-f', 'lavfi', '-i', eclairs(30), '-itsoffset', '0.5', '-f', 'lavfi', '-i', bips(0.5), ...x264, '-c:a', 'aac', rush('son en retard.mp4')]),
    ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=320x240:r=30:d=1,drawbox=x=0:y=0:w=160:h=240:c=blue:t=fill', ...x264, rush('couché.mp4')])
      .then(() => ffmpeg(['-display_rotation', '90', '-i', rush('couché.mp4'), '-c', 'copy', rush('debout.mp4')])),
    ffmpeg(['-f', 'lavfi', '-i', 'color=0xbfbfbf:s=320x240:r=30:d=1', '-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv',
      '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-tag:v', 'hvc1', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', rush('hdr hlg.mov')]),
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=30:d=1', '-frames:v', '1', rush('photo été.jpg')]),
    ffmpeg(['-f', 'lavfi', '-i', 'sine=f=300:d=2', rush('mémo vocal.m4a')]),
  ]);
  writeFileSync(rush('cassé.mp4'), 'ceci n’est pas une vidéo');
});

function projet(nom: string) {
  const p = creerProjet(nom, nom, 'short');
  ecrireProjet({ ...p, format: { largeur: 320, hauteur: 240, ips: 30 } });
}
const empreinte = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');

/** Luminosité moyenne et temps de chaque image. */
async function images(fichier: string) {
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', fichier, '-vf', 'scale=16:16,format=gray', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']);
  return Array.from({ length: sortie.length / 256 }, (_, i) => sortie.subarray(i * 256, (i + 1) * 256).reduce((s, v) => s + v, 0) / 256);
}
async function sonDe(fichier: string) {
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', fichier, '-map', '0:a:0', '-af', 'aresample=48000:async=1:first_pts=0', '-ac', '1', '-f', 'f32le', 'pipe:1']);
  return new Float32Array(sortie.buffer.slice(sortie.byteOffset, sortie.byteOffset + sortie.length));
}
/** Débuts des éclairs et des bips, en secondes. */
async function reperes(fichier: string) {
  const v = await images(fichier), a = await sonDe(fichier);
  const eclair = v.flatMap((l, i) => (l > 128 && !(v[i - 1]! > 128) ? [i / 30] : []));
  const bip: number[] = [];
  const crete = a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]!) > crete * 0.3) { bip.push(i / 48000); i += 24000; }
  return { eclair, bip, images: v.length, duree: a.length / 48000 };
}

function synchro(r: { eclair: number[]; bip: number[] }, attendus: number[], message: string) {
  assert.equal(r.eclair.length, attendus.length, `${message} : éclairs ${r.eclair}`);
  assert.equal(r.bip.length, attendus.length, `${message} : bips ${r.bip}`);
  attendus.forEach((t, i) => {
    assert.ok(Math.abs(r.eclair[i]! - r.bip[i]!) <= 0.02, `${message} : image ${r.eclair[i]} et son ${r.bip[i]} séparés`);
    assert.ok(Math.abs(r.bip[i]! - t) <= 0.02, `${message} : bip à ${r.bip[i]} au lieu de ${t}`);
  });
}

test('importer : cadence, rotation, HDR, son seul, photo ; les originaux restent intacts', async () => {
  projet('import');
  const noms = ['prise régulière.mp4', 'cadence variable.mov', 'son en retard.mp4', 'debout.mp4', 'hdr hlg.mov', 'mémo vocal.m4a', 'photo été.jpg'];
  const avant = noms.map((n) => empreinte(rush(n)));
  const rendus = await importer('import', noms.map(rush));
  assert.deepEqual(noms.map((n) => empreinte(rush(n))), avant, 'un original a été modifié');
  assert.deepEqual(rendus.map((r) => r.genre), ['video', 'video', 'video', 'video', 'video', 'son', 'image']);
  rendus.forEach((r, i) => assert.equal(empreinte(join(dossierDe('import'), lireFiche(r.chemin)!.demande.copie as string)), avant[i], 'copie différente'));

  for (const [i, nom] of noms.slice(0, 3).entries()) {
    synchro(await reperes(rendus[i]!.chemin), BIPS, nom);
    const s = await ausculter(rendus[i]!.chemin);
    assert.equal(s.video!.r_frame_rate, '30/1');
    assert.equal(s.video!.avg_frame_rate, '30/1', 'cadence non constante');
    assert.equal(s.audio!.codec_name, 'pcm_s24le');
  }
  assert.equal(lireFiche(rendus[1]!.chemin)!.demande.cadenceVariable, true);
  assert.ok(Math.abs((lireFiche(rendus[2]!.chemin)!.demande.decalageSon as number) - 0.5) < 0.03);

  // Tournée d'un quart de tour : l'image de travail est droite, sans métadonnée de rotation.
  const debout = (await ausculter(rendus[3]!.chemin)).video!;
  assert.ok(debout.height! > debout.width!, `${debout.width}x${debout.height}`);
  assert.equal(debout.side_data_list?.some((s) => s.rotation), undefined);

  // Blanc de référence HLG (203 cd/m²) : un blanc clair, ni gris ni brûlé. Sans conversion il vaudrait 191.
  const hdr = await images(rendus[4]!.chemin);
  assert.ok(Math.abs(hdr[0]! - 238) <= 5, `blanc HDR rendu à ${hdr[0]}`);
  assert.equal((await ausculter(rendus[4]!.chemin)).video!.color_transfer, 'bt709');

  const photo = (await ausculter(rendus[6]!.chemin)).video!;
  assert.deepEqual([photo.codec_name, photo.width, photo.height], ['png', 640, 360]);

  await assert.rejects(importer('import', [rush('cassé.mp4')]), /illisible|Aucune piste/);
  await assert.rejects(importer('import', [rush('absent.mp4')]), /introuvable/);
});

test('couleurs : la courbe HDR garde les gris et tasse les hautes lumières', () => {
  const gris = (v: number) => convertir('hlg', v, v, v)[0];
  assert.ok(gris(0) === 0 && gris(0.5) > 0.5 && gris(0.5) < 0.75);
  assert.ok(gris(0.75) > 0.9 && gris(0.75) < gris(0.9) && gris(0.9) < gris(1) && gris(1) <= 1);
  const [r, g, b] = convertir('pq', 0.58, 0.58, 0.58);
  assert.ok(Math.abs(r - g) < 1e-3 && Math.abs(g - b) < 1e-3 && r > 0.9);
});

test('assembler puis rendre : synchro tenue, aucune image noire, aucun trou, remplacement ciblé', async () => {
  projet('coupes');
  // Fond gris clair : la moindre image noire ou le moindre trou se voit.
  await ffmpeg(['-f', 'lavfi', '-i', eclairs(30).replace('color=black', 'color=0x606060'), '-f', 'lavfi', '-i', bips(), ...x264, '-c:a', 'aac', rush('gris.mp4')]);
  const [r] = await importer('coupes', [rush('gris.mp4')]);
  const plan = 'montages/essai.json';
  mkdirSync(join(dossierDe('coupes'), 'montages'), { recursive: true });
  const garder = [[0.5, 1.6], [2.2, 3.01], [3.01, 3.4], [3.7, 4.8]];
  ecrireJson(join(dossierDe('coupes'), plan), { source: r!.source, passages: [...garder.map(([debut, fin]) => ({ debut, fin, texte: '', garder: true })), { debut: 5, fin: 5.5, texte: '', garder: false }] });
  const p0 = lireProjet('coupes');
  ecrireProjet({ ...p0, calques: [{ id: 'titre', type: 'forme', forme: 'rectangle', couleur: '#ffffff', largeur: 0.05, hauteur: 0.05, x: 0.03, y: 0.03, debut: 0, duree: 1 }] });

  const a = await assembler('coupes', { plan, zooms: true });
  assert.equal(a.calques.length, 3, 'les passages contigus ne font qu’un plan');
  const p = lireProjet('coupes');
  const videos = p.calques.filter((c): c is CalqueVideo => c.type === 'video');
  assert.equal(p.calques.at(-1)!.id, 'titre', 'le titre reste devant');
  videos.forEach((c, i) => {
    assert.ok(c.parle && c.gain === 0);
    assert.ok(Math.abs(c.debut * 30 - Math.round(c.debut * 30)) < 1e-4, 'début hors d’une image');
    if (i) assert.ok(Math.abs(c.debut - videos[i - 1]!.debut - videos[i - 1]!.duree) < 1e-5, 'trou ou chevauchement');
  });
  assert.equal(videos[1]!.cadre![0]!.zoom, 1.12);
  assert.equal(videos[0]!.cadre, undefined);

  const attendus: number[] = [];
  for (const [i, c] of videos.entries()) for (const t of BIPS) if (t >= c.depart! - 0.01 && t < c.depart! + c.duree) attendus.push(c.debut + t - c.depart!);
  assert.equal(attendus.length, 3, `${videos.map((v) => v.depart)}`);
  const rendu = await rendre('coupes', {});
  const vu = await reperes(rendu.fichier);
  assert.equal(vu.images, Math.round(a.duree * 30));
  assert.ok((await images(rendu.fichier)).every((l) => l > 60), 'image noire dans le montage');
  synchro(vu, attendus, 'montage final');

  await assembler('coupes', { plan, remplacer: true });
  const apres = lireProjet('coupes');
  assert.equal(apres.calques.length, 4);
  assert.deepEqual(apres.calques.map((c) => c.id).sort(), [...a.calques, 'titre'].sort(), 'mêmes ids, titre intact');
  const encore = await assembler('coupes', { plan });
  assert.equal(encore.debut, a.duree, 'un second assemblage se place à la suite');
  assert.equal(new Set(lireProjet('coupes').calques.map((c) => c.id)).size, 7);
});

/** Fabrique une « parole » de synthèse : un son modulé par mot, et son analyse. */
async function faussePrise(nom: string, mots: Mot[], duree: number, hesitations: unknown[] = []) {
  projet(nom);
  const voix = mots.map((m) => `between(t,${m.debut},${m.fin})`).join('+');
  await ffmpeg(['-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*220*t)*(${voix})+0.001*(random(0)-0.5)':s=48000:d=${duree}`, rush(`${nom}.wav`)]);
  const [r] = await importer(nom, [rush(`${nom}.wav`)]);
  ecrireFiche(r!.chemin, { ...lireFiche(r!.chemin)!, mots, langue: 'fr', texte: '' });
  mkdirSync(join(dossierDe(nom), 'analyses'), { recursive: true });
  ecrireJson(join(dossierDe(nom), 'analyses', `${nom}.json`), { source: r!.source, duree, segments: [], silences: [], hesitations, plans: [], visages: [], conseils: [] });
  return r!;
}
const dire = (texte: string, depart: number, pas = 0.3): Mot[] => texte.split(' ').map((t, i) => ({ texte: t, debut: +(depart + i * pas).toFixed(3), fin: +(depart + i * pas + pas - 0.06).toFixed(3) }));

test('paroles : seules les formules inventées par whisper tombent, jamais une phrase qui en contient les mots', () => {
  for (const phrase of [
    'Monter une vidéo, c’est long. Il faut couper, illustrer, sous-titrer, et tout recommencer.',
    'Les sous-titres suivent chaque mot.', 'Si la vidéo vous a plu, abonnez-vous à la chaîne.',
    'Merci d’avoir regardé jusqu’ici, on passe à la suite.', 'Abonnez-vous, c’est gratuit.',
    'Sous-titrage automatique.', 'Thanks for watching my dog while I was away.',
  ]) assert.equal(estInvention(phrase), false, phrase);
  for (const invention of [
    'Sous-titres réalisés par la communauté d\'Amara.org', 'Sous-titres réalisés para la communauté d’Amara.org',
    'Sous-titrage ST\' 501', 'Sous-titrage Société Radio-Canada', 'Merci d\'avoir regardé cette vidéo !', 'Abonnez-vous !',
    'Thanks for watching!', 'Thank you for watching.', 'Subtitles by the Amara.org community', 'Abonnez-vous ! Abonnez-vous !',
  ]) assert.equal(estInvention(invention), true, invention);
});

test('texte : tics, faux départs, reprises, et rien sur une phrase saine', () => {
  const mots = [
    ...dire('Aujourd’hui je vais vous', 0), ...dire('Aujourd’hui je vais vous montrer mon studio.', 3),
    ...dire('Le montage est très très rapide.', 7), ...dire('Euh, il il tourne sur le mac.', 10),
    ...dire('La voix est générée en local sur la machine.', 14), ...dire('Non, je recommence.', 18), ...dire('La voix est fabriquée en local sur la machine.', 20),
  ];
  const h = hesitationsDuTexte(mots);
  assert.deepEqual(h.map((x) => [x.genre, x.texte]), [
    ['faux-depart', 'Aujourd’hui je vais vous'], ['tic', 'Euh,'], ['faux-depart', 'il'],
    ['reprise', 'La voix est générée en local sur la machine.'], ['reprise', 'Non, je recommence.'],
  ]);
  // Une prise ratée coupée en deux par une hésitation.
  const deux = [...dire('Aujourd’hui,', 0), ...dire('je vais vous présenter', 1.2), ...dire('Aujourd’hui, je vais vous présenter mon studio.', 4)];
  assert.deepEqual(hesitationsDuTexte(deux).map((x) => x.texte), ['Aujourd’hui,', 'je vais vous présenter']);
  assert.equal(hesitationsDuTexte(dire('Il fait beau. Il fait chaud. On y va.', 0)).length, 0);
});

test('derusher : la prise ratée tombe, aucune coupe dans un mot, serré coupe plus', async () => {
  const mots = [...dire('Bonjour à tous et', 0.6), ...dire('Bonjour à tous et bienvenue ici.', 2.9), ...dire('Voici la suite.', 6.2), ...dire('Euh merci beaucoup.', 7.6, 0.32)];
  const hesitations = hesitationsDuTexte(mots);
  const r = await faussePrise('coupe-mots', mots, 10, hesitations);
  const naturel = await derusher('coupe-mots', { source: r.source });
  const gardes = naturel.passages.filter((p) => p.garder);
  assert.deepEqual(gardes.map((p) => p.texte), ['Bonjour à tous et bienvenue ici.', 'Voici la suite.', 'merci beaucoup.']);
  for (const p of naturel.passages.filter((x) => x.garder)) for (const b of [p.debut, p.fin]) {
    assert.ok(!mots.some((m) => b > m.debut + 0.001 && b < m.fin - 0.001), `coupe à ${b} dans un mot`);
  }
  for (const p of gardes) {
    const dedans = mots.filter((m) => (m.debut + m.fin) / 2 > p.debut && (m.debut + m.fin) / 2 < p.fin);
    assert.ok(dedans[0]!.debut - p.debut >= 0.02 && p.fin - dedans.at(-1)!.fin >= 0.02, `pas de marge : ${p.debut} → ${p.fin}`);
    assert.ok(dedans[0]!.debut - p.debut <= 0.2 && p.fin - dedans.at(-1)!.fin <= 0.22, `marge trop large : ${p.debut} → ${p.fin}`);
  }
  const serre = await derusher('coupe-mots', { source: r.source, rythme: 'serre' });
  assert.notEqual(serre.plan, naturel.plan, 'un plan retouché n’est jamais écrasé');
  assert.ok(serre.garde < naturel.garde);

  // Son seul : des pistes « voix », et des sous-titres qui ne gardent que les mots montés.
  const a = await assembler('coupe-mots', { plan: naturel.plan });
  assert.equal(a.calques.length, 0);
  assert.ok(lireProjet('coupe-mots').sons.every((s) => s.role === 'voix'));
  const st = await sousTitrerProjet('coupe-mots');
  assert.equal(st.segments.map((s) => s.texte).join(' '), 'Bonjour à tous et bienvenue ici. Voici la suite. merci beaucoup.');
});

test('sous-titres depuis les calques vidéo : vitesse, coupes, pas de doublon', async () => {
  const mots = dire('un deux trois quatre cinq six', 1, 0.5);
  assert.deepEqual(placer(mots, { debut: 10, depart: 2, duree: 0.5, vitesse: 2 }).map((m) => [m.texte, m.debut]), [['trois', 10], ['quatre', 10.25]]);
  projet('st');
  const [r] = await importer('st', [rush('prise régulière.mp4')]);
  ecrireFiche(r!.chemin, { ...lireFiche(r!.chemin)!, mots });
  const calque = (id: string, debut: number, depart: number, duree: number, reste = {}) => ({ id, type: 'video' as const, source: r!.source, debut, depart, duree, gain: 0, parle: true, ...reste });
  ecrireProjet({ ...lireProjet('st'), calques: [calque('a', 0, 1, 1.5), calque('b', 1.5, 2.5, 1.5), calque('double', 0, 1, 1.5), calque('muet', 3, 1, 3, { gain: undefined })].map((c) => JSON.parse(JSON.stringify(c))) });
  const st = await sousTitrerProjet('st');
  assert.equal(st.segments.flatMap((s) => s.mots.map((m) => m.texte)).join(' '), 'un deux trois quatre cinq six');
});

/** Des salves de bruit filtré irrégulières, comme des syllabes. */
async function parole(fichier: string, graine: number, secondes: number) {
  let s = graine;
  const alea = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const x = new Float32Array(secondes * 48000);
  for (let t = 0.2; t < secondes - 0.5;) {
    const n = 0.08 + alea() * 0.3, f = 120 + alea() * 500;
    for (let i = Math.round(t * 48000); i < (t + n) * 48000; i++) x[i] = 0.3 * Math.sin((2 * Math.PI * f * i) / 48000) * (0.6 + 0.4 * alea());
    t += n + 0.03 + alea() * 0.4;
  }
  await ffmpeg(['-f', 'f32le', '-ar', '48000', '-ac', '1', '-i', 'pipe:0', '-c:a', 'pcm_s16le', fichier], { entree: new Uint8Array(x.buffer) });
}

test('synchroniser : décalage à 10 ms, dérive d’horloge, refus de deux sons étrangers', async () => {
  projet('synchro');
  await Promise.all([parole(rush('plateau.wav'), 42, 100), parole(rush('autre.wav'), 7, 40)]);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=gray:s=160x120:r=30:d=100', '-i', rush('plateau.wav'), '-f', 'lavfi', '-i', 'anoisesrc=a=0.02:d=100',
    '-filter_complex', '[1:a][2:a]amix=normalize=0,lowpass=f=4000,volume=0.4[a]', '-map', '0:v', '-map', '[a]', ...x264, '-c:a', 'aac', '-shortest', rush('caméra.mp4')]);
  // Le micro démarre 3,217 s après la caméra ; un autre a en plus une horloge en retard de 600 millionièmes.
  await ffmpeg(['-i', rush('plateau.wav'), '-af', 'atrim=start=3.217,asetpts=PTS-STARTPTS', rush('micro.wav')]);
  await ffmpeg(['-i', rush('plateau.wav'), '-af', 'atrim=start=3.217,asetpts=PTS-STARTPTS,aresample=192000,asetrate=191885,aresample=48000', rush('micro lent.wav')]);
  const [cam, micro, lent, autre] = await importer('synchro', [rush('caméra.mp4'), rush('micro.wav'), rush('micro lent.wav'), rush('autre.wav')]);

  const s = await synchroniser('synchro', { video: cam!.source, audio: micro!.source });
  assert.ok(Math.abs(s.decalage - 3.217) <= 0.01, `décalage ${s.decalage}`);
  assert.ok(s.confiance > 0.7, `confiance ${s.confiance}`);
  assert.equal(s.corrigee, false);

  const d = await synchroniser('synchro', { video: cam!.source, audio: lent!.source });
  assert.ok(d.corrigee && Math.abs(Math.abs(d.derive) - 600) < 80, `dérive ${d.derive}`);
  // Le son posé sur la vidéo doit coller à l'original à la fin comme au début.
  const [pose, vrai] = await Promise.all([sonDe(d.chemin), sonDe(rush('plateau.wav'))]);
  for (const t of [10, 90]) {
    let meilleur = 0, score = -Infinity;
    for (let k = -1440; k <= 1440; k++) {
      let somme = 0;
      for (let i = t * 48000; i < (t + 2) * 48000; i += 3) somme += pose[i + k]! * vrai[i]!;
      if (somme > score) { score = somme; meilleur = k; }
    }
    assert.ok(Math.abs(meilleur / 48000) <= 0.01, `écart de ${meilleur / 48} ms à ${t} s`);
  }
  await assert.rejects(synchroniser('synchro', { video: cam!.source, audio: autre!.source }), /même prise/);
});

test('nettoyer : durée à l’échantillon près, image recopiée sans réencodage, original intact', async () => {
  projet('propre');
  const [v, s] = await importer('propre', [rush('prise régulière.mp4'), rush('mémo vocal.m4a')]);
  const avant = empreinte(v!.chemin);
  const paquets = async (f: string) => (await lancer('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:v', '-c', 'copy', '-f', 'md5', 'pipe:1'])).sortie.toString();
  const rv = await nettoyerSon('propre', { source: v!.source, modele: 'ffmpeg' });
  assert.equal(await paquets(rv.chemin), await paquets(v!.chemin), 'image réencodée');
  assert.equal((await sonDe(rv.chemin)).length, (await sonDe(v!.chemin)).length);
  synchro(await reperes(rv.chemin), BIPS, 'vidéo nettoyée');
  // Aucun retard : la corrélation avec la source est maximale à zéro échantillon.
  const [x, y] = await Promise.all([sonDe(v!.chemin), sonDe(rv.chemin)]);
  const lien = (k: number) => x.reduce((s, val, i) => s + val * (y[i + k] ?? 0), 0);
  let meilleur = 0;
  for (let k = -1500; k <= 1500; k++) if (lien(k) > lien(meilleur)) meilleur = k;
  assert.ok(Math.abs(meilleur) <= 48, `retard de ${meilleur} échantillons`);
  const rs = await nettoyerSon('propre', { source: s!.source, force: 'fort', modele: 'ffmpeg' });
  assert.equal((await sonDe(rs.chemin)).length, (await sonDe(s!.chemin)).length);
  assert.equal(empreinte(v!.chemin), avant);
  assert.ok(existsSync(rv.chemin) && readdirSync(join(dossierDe('propre'), 'medias')).some((f) => f.includes('nettoye')));
});

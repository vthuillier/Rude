// Défauts reproduits à la relecture : chacun a son test.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import type { Calque, CalqueVideo, Mot, Projet } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-correctifs-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, lireProjet, ecrireProjet, dossierDe, ecrireFiche, ecrireJson } = await import('../src/noyau/projet.ts');
const { ffmpeg, lancer, sonder } = await import('../src/noyau/processus.ts');
const { apercu, rendre } = await import('../src/rendu/index.ts');
const { decliner, extraire, gif, vignette } = await import('../src/rendu/exporter.ts');
const { regarder } = await import('../src/controle/regarder.ts');
const { conseiller } = await import('../src/controle/verifier.ts');
const { assembler, monterMusique, ameliorer } = await import('../src/montage/index.ts');
const { preparerHabillage } = await import('../src/rendu/habillage.ts');
const { infographie } = await import('../src/rendu/infographie.ts');

const x264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
const commun = join(dossier, 'sources');
const src = (f: string) => join(commun, f);

before(async () => {
  mkdirSync(commun);
  await Promise.all([
    // 8 s d'image, un son pendant les 4 premières secondes seulement.
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=8', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*440*t)*lt(t,4)':s=48000:d=8", ...x264, '-c:a', 'aac', src('moitie.mov')]),
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=1.5', ...x264, src('court.mov')]),
    // Clics à 120 battements par minute.
    ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.6*sin(2*PI*220*t)*exp(-mod(t,0.5)*18)':s=48000:d=20", src('musique.wav')]),
    ffmpeg(['-f', 'lavfi', '-i', 'sine=f=440:d=2.5', src('breve.wav')]),
    ffmpeg(['-f', 'lavfi', '-i', 'sine=f=300:d=10', src('voix.wav')]),
  ]);
});

/** Projet neuf, avec des médias copiés depuis les sources communes. */
function projet(nom: string, medias: string[] = [], champs: Partial<Projet> = {}) {
  creerProjet(nom, nom, 'youtube');
  for (const m of medias) writeFileSync(join(dossierDe(nom), 'medias', m), readFileSync(src(m)));
  for (const d of ['montages', 'originaux']) mkdirSync(join(dossierDe(nom), d), { recursive: true });
  ecrireProjet({ ...lireProjet(nom), format: { largeur: 320, hauteur: 180, ips: 30 }, ...champs });
  return nom;
}
const plan = (id: string, source: string, debut: number, duree: number, plus: Partial<CalqueVideo> = {}): CalqueVideo => ({ id, type: 'video', source: `medias/${source}`, debut, duree, ...plus });
const rude = async (...args: string[]) => {
  const r = await promisify(execFile)(join(import.meta.dirname, '../bin/rude'), args, { env: process.env }).catch((e: { stdout: string }) => e);
  return JSON.parse(r.stdout);
};

test('le son porté par les calques vidéo est contrôlé, au rendu comme en déclinant', async () => {
  projet('porte', ['moitie.mov'], { calques: [plan('a', 'moitie.mov', 0, 8, { gain: 0, parle: true })] });
  const r = await rude('rendre', 'porte');
  assert.match(JSON.stringify(r), /"ok":false/);
  assert.match(JSON.stringify(r), /Silence de /);
  const d = await decliner('porte', ['youtube'], { brouillon: true });
  assert.match(d.rendus[0]!.problemes.join(), /Silence de /);
  // Vidéo sans son demandé : le silence reste voulu.
  projet('muet', ['moitie.mov'], { calques: [plan('a', 'moitie.mov', 0, 3)] });
  const m = await rude('rendre', 'muet');
  assert.doesNotMatch(JSON.stringify(m), /Silence|muet \(/);
});

test('monter-musique : aucun plan plus long que sa source, même avec des clips courts', async () => {
  const noms = [1, 2, 3, 4, 5, 6].map((i) => `court${i}.mov`);
  projet('courts', ['musique.wav']);
  for (const [i, n] of noms.entries()) await ffmpeg(['-f', 'lavfi', '-i', `testsrc2=s=320x180:r=30:d=1.5,hue=h=${i * 60}`, ...x264, join(dossierDe('courts'), 'medias', n)]);
  const r = await monterMusique('courts', { musique: 'medias/musique.wav', sources: noms.map((n) => `medias/${n}`), duree: 18, rythme: 'calme' });
  for (const p of r.plans) assert.ok(p.depart + p.duree <= 1.5 + 1 / 30, `${p.id} figé : ${p.depart} + ${p.duree} s`);
  assert.ok(!(r.avertissements ?? []).some((a) => /figé/.test(a)));
  assert.ok(Math.abs(r.plans.reduce((s, p) => s + p.duree, 0) - r.duree) < 0.01);

  projet('breve', ['breve.wav', 'court.mov']);
  await assert.rejects(monterMusique('breve', { musique: 'medias/breve.wav', sources: ['medias/court.mov'] }), /trop courte/);
});

test('--sortie ne remplace ni un média, ni un original, ni projet.json', async () => {
  projet('garde', ['moitie.mov'], { calques: [plan('a', 'moitie.mov', 0, 2)] });
  const d = dossierDe('garde'), media = join(d, 'medias/moitie.mov');
  writeFileSync(join(d, 'originaux/o.mov'), 'original');
  const lien = join(dossier, 'lien.png'), lienDossier = join(dossier, 'raccourci');
  symlinkSync(media, lien);
  symlinkSync(join(d, 'medias'), lienDossier);
  const avant = [readFileSync(media), readFileSync(join(d, 'projet.json'))];
  for (const sortie of ['medias/moitie.mov', media, join(d, 'originaux/o.mov'), join(d, 'projet.json'), lien, join(lienDossier, 'moitie.mov'), join(d, 'MEDIAS/moitie.mov')]) {
    // Sur un disque sensible à la casse, le dernier chemin ne désigne rien.
    if (!existsSync(sortie) && !sortie.startsWith('medias/')) continue;
    await assert.rejects(apercu('garde', [0], { sortie }), /ne remplace/, sortie);
    await assert.rejects(regarder(join(d, 'medias/moitie.mov'), { nombre: 2, sortie }), /ne remplace/, sortie);
    await assert.rejects(rendre('garde', { sortie }), /ne remplace/, sortie);
    await assert.rejects(vignette('garde', { t: 0, sortie }), /ne remplace/, sortie);
    await assert.rejects(gif('garde', { de: 0, a: 1, format: 'mp4', sortie }), /ne remplace|--sortie/, sortie);
  }
  assert.deepEqual([readFileSync(media), readFileSync(join(d, 'projet.json'))], avant);
  assert.equal(readFileSync(join(d, 'originaux/o.mov'), 'utf8'), 'original');
  // Hors d'un projet, la source regardée ne se fait pas écraser non plus.
  await assert.rejects(regarder(src('court.mov'), { sortie: src('court.mov') }), /ne remplace/);
});

test('verifier après des fondus enchaînés : ni voix coupée, ni voix superposées', async () => {
  projet('fondus', ['voix.wav']);
  const wav = join(dossierDe('fondus'), 'medias/voix.wav');
  const mots: Mot[] = Array.from({ length: 20 }, (_, i) => ({ texte: `m${i}`, debut: i * 0.5 + 0.05, fin: i * 0.5 + 0.4 }));
  ecrireFiche(wav, { fichier: 'medias/voix.wav', outil: 'importer', cree: new Date().toISOString(), demande: {}, mots });
  ecrireJson(join(dossierDe('fondus'), 'montages/voix.json'), { source: 'medias/voix.wav', passages: [{ debut: 0, fin: 3, garder: true }, { debut: 6, fin: 9, garder: true }] });
  await assembler('fondus', { plan: 'voix', transitions: 'fondu:0.8' });
  const p = lireProjet('fondus');
  p.calques.push({ id: 'f', type: 'forme', forme: 'rectangle', debut: 0, duree: 5.2, couleur: '#fff' } as Calque);
  const r = (await conseiller('fondus', p)).join('\n');
  assert.doesNotMatch(r, /coupé|coupe la voix|parlent ensemble/);
  // Deux voix vraiment superposées, et une voix vraiment tronquée, restent signalées.
  p.sons = [{ id: 'v1', role: 'voix', source: 'medias/voix.wav', debut: 0, duree: 3 }, { id: 'v2', role: 'voix', source: 'medias/voix.wav', debut: 1, depart: 6, duree: 3 }];
  assert.match((await conseiller('fondus', p)).join('\n'), /parlent ensemble/);
  p.sons = [{ id: 'v1', role: 'voix', source: 'medias/voix.wav', debut: 0, duree: 3 }];
  assert.match((await conseiller('fondus', p)).join('\n'), /coupe la voix/);
});

test('assembler --remplacer décale la suite, et refuse un plan vide avant de toucher au projet', async () => {
  projet('suite', ['moitie.mov', 'voix.wav']);
  const d = dossierDe('suite'), ecrire = (n: string, source: string, fin: number) => ecrireJson(join(d, `montages/${n}.json`), { source: `medias/${source}`, passages: [{ debut: 0, fin, garder: true }] });
  ecrire('a', 'moitie.mov', 1.5);
  ecrire('b', 'voix.wav', 2);
  await assembler('suite', { plan: 'a' });
  await assembler('suite', { plan: 'b' });
  const titre = { id: 'titre', type: 'texte', texte: 'fin', debut: 3, duree: 0.5 } as Calque;
  ecrireProjet({ ...lireProjet('suite'), calques: [...lireProjet('suite').calques, titre] });
  ecrire('a', 'moitie.mov', 4);
  await assembler('suite', { plan: 'a', remplacer: true });
  let p = lireProjet('suite');
  assert.equal(p.sons[0]!.debut, 4);
  assert.equal(p.calques.find((c) => c.id === 'titre')!.debut, 5.5);
  ecrire('a', 'moitie.mov', 1);
  await assembler('suite', { plan: 'a', remplacer: true });
  p = lireProjet('suite');
  assert.equal(p.sons[0]!.debut, 1);

  const avant = readFileSync(join(d, 'projet.json'), 'utf8');
  ecrire('a', 'moitie.mov', 0.01);
  await assert.rejects(assembler('suite', { plan: 'a', remplacer: true }), /plus court qu’une image/);
  assert.equal(readFileSync(join(d, 'projet.json'), 'utf8'), avant);
});

test('regarder prend le dernier rendu, pas l’extrait d’un gif', async () => {
  projet('dernier', ['moitie.mov'], { calques: [plan('a', 'moitie.mov', 0, 2)] });
  const rendu = await rendre('dernier', { brouillon: true });
  const vieux = new Date(Date.now() - 60_000);
  utimesSync(rendu.fichier, vieux, vieux);
  await gif('dernier', { de: 0, a: 1, format: 'mp4' });
  // Un extrait d'avant, sous l'ancien nom.
  writeFileSync(join(dossierDe('dernier'), 'rendus/dernier-0-1.mp4'), readFileSync(rendu.fichier));
  assert.equal((await regarder('dernier', { nombre: 2 })).source, rendu.fichier);
});

test('extraire : dernière image atteinte, et un morceau plus court qu’une image est refusé', async () => {
  projet('tirer', []);
  const d = join(dossierDe('tirer'), 'medias');
  // Le son dépasse l'image : la durée du fichier n'est pas celle de la vidéo.
  await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=64x64:r=10:d=8', '-f', 'lavfi', '-i', 'sine=d=8.3', ...x264, '-c:a', 'aac', join(d, 'long.mov')]);
  for (const t of [7.95, 8.2]) {
    const i = await extraire('tirer', { source: 'medias/long.mov', image: true, t });
    assert.ok(statSync(i.chemin).size > 0);
    assert.equal(i.largeur, 64);
  }
  const avant = readdirSync(d).length;
  await assert.rejects(extraire('tirer', { source: 'medias/long.mov', de: 7.999, a: 9 }), /Aucune image/);
  assert.equal(readdirSync(d).length, avant);
});

test('un échec ne laisse pas de fichier vide, et les réglages absurdes sont dits', async () => {
  projet('echecs', ['court.mov'], { calques: [plan('a', 'court.mov', 0, 1)] });
  const d = join(dossierDe('echecs'), 'medias');
  // Côtés impairs : l'encodage en 4:2:0 échoue.
  await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=65x49:r=10:d=1,format=rgb24', '-c:v', 'ffv1', join(d, 'impair.mov')]);
  const avant = readdirSync(d).sort();
  await assert.rejects(ameliorer('echecs', { source: 'medias/impair.mov' }));
  assert.deepEqual(readdirSync(d).sort(), avant);

  await assert.rejects(preparerHabillage('echecs', 'rude:habillage/compteur', { decimales: -1 }), /decimales/);
  assert.throws(() => infographie(import.meta.url, { elements: [{ type: 'compteur', valeur: 3, decimales: -1 }] }), /decimales/);

  await assert.rejects(gif('echecs', { de: 0, a: 1, ips: 0 }), /--ips/);
  await assert.rejects(gif('echecs', { de: 0, a: 1, sortie: join(dossier, 'sans') }), /--sortie.*\.gif/);
  await assert.rejects(gif('echecs', { de: 0, a: 1, format: 'mp4', sortie: join(dossier, 'x.gif') }), /--sortie.*\.mp4/);
  assert.ok(!existsSync(join(dossier, 'sans')) && !existsSync(join(dossier, 'x.gif')), basename(dossier));
});

// ── Essai réel « pain au levain » : redites, plan sur rush nettoyé, sous-titres mot à mot ──

const { hesitationsDuTexte } = await import('../src/montage/texte.ts');
const { nettoyerSon } = await import('../src/montage/nettoyer.ts');
const { relire, corriger, sousTitrerProjet } = await import('../src/langue/index.ts');
const { lireFiche } = await import('../src/noyau/projet.ts');

/** Phrases dites à la suite : « texte » ou un silence en secondes. */
function dire(...suite: (string | number)[]): Mot[] {
  const mots: Mot[] = [];
  let t = 0;
  for (const s of suite) {
    if (typeof s === 'number') t += s;
    else for (const texte of s.split(' ')) { mots.push({ texte, debut: t, fin: t + 0.25 }); t += 0.3; }
  }
  return mots;
}
const coupes = (m: Mot[]) => hesitationsDuTexte(m).filter((h) => h.genre === 'faux-depart' || h.genre === 'reprise').map((h) => [h.genre, h.texte]);
const doutes = (m: Mot[]) => hesitationsDuTexte(m).filter((h) => h.genre === 'a-verifier').length;

test('faux départs et redites de l’essai : coupés, la dernière prise reste', () => {
  assert.deepEqual(coupes(dire('Salut à tous.', 0.1, 'Aujourd’hui, je vais vous parler de…', 2.1, 'Salut à tous\u00a0!', 0.2, 'Aujourd’hui,', 0.5, 'trois erreurs avec mon pain.')),
    [['faux-depart', 'Salut à tous.'], ['faux-depart', 'Aujourd’hui, je vais vous parler de…']]);
  assert.deepEqual(coupes(dire('La première erreur, c’est que mon levain n’était pas, il n’était pas,', 1.1, 'La première erreur, c’est d’utiliser un levain trop jeune.', 2.1, 'La première erreur, c’est d’utiliser un levain trop jeune,', 0.7, 'attendez qu’il double.')),
    [['faux-depart', 'La première erreur, c’est que mon levain n’était pas, il n’était pas,'], ['reprise', 'La première erreur, c’est d’utiliser un levain trop jeune.']]);
  assert.deepEqual(coupes(dire('Et la troisième…', 0.2, 'euh, la troisième erreur\u00a0?', 1.1, 'La troisième erreur,', 0.5, 'c’est de couper le pain chaud.')),
    [['faux-depart', 'Et la troisième…'], ['faux-depart', 'la troisième erreur\u00a0?']]);
  assert.deepEqual(coupes(dire('Deuxième erreur,', 0.6, 'ajouter de la farine parce que la pâte, euh, parce que la pâte…', 1.6, 'Deuxième erreur, rajouter de la farine parce que la pâte colle.')).map((c) => c[1]),
    ['Deuxième erreur,', 'ajouter de la farine parce que la pâte, parce que la pâte…']);
});

test('répétitions voulues : rien n’est coupé, au plus signalé', () => {
  for (const m of [
    dire('Il y a des gens qui aiment.', 0.5, 'Il y a des gens qui détestent.'),
    dire('Il y a des gens qui aiment,', 0.8, 'il y a des gens qui détestent.'),
    dire('Il y a la mer…', 1.2, 'Il y a la montagne…', 1, 'et le reste.'),
    dire('Il y a le pain, il y a le vin.'),
    dire('Il y a le pain.', 1.5, 'Il y a le vin.'),
  ]) {
    assert.deepEqual(coupes(m), [], m.map((x) => x.texte).join(' '));
    assert.ok(doutes(m) >= 1, `non signalé : ${m.map((x) => x.texte).join(' ')}`);
  }
  for (const m of [dire('C’est très, très bon.'), dire('Non, jamais jamais.'), dire('La première erreur.', 2, 'La troisième erreur.')]) assert.deepEqual(coupes(m), []);
});

test('assembler pose le plan d’un rush sur sa version nettoyée, et seulement elle', async () => {
  projet('net', ['moitie.mov', 'court.mov']);
  ecrireJson(join(dossierDe('net'), 'montages/moitie.json'), { source: 'medias/moitie.mov', passages: [{ debut: 0, fin: 2, garder: true }] });
  const n = await nettoyerSon('net', { source: 'medias/moitie.mov', modele: 'ffmpeg' });
  assert.match(n.conseil!, /--plan montages\/moitie\.json --source medias\/moitie-nettoye\.mov/);
  await assembler('net', { plan: 'moitie', source: n.source });
  assert.equal((lireProjet('net').calques[0] as CalqueVideo).source, n.source);
  await assert.rejects(assembler('net', { plan: 'moitie', source: 'medias/court.mov', remplacer: true }), /même rush/);
  ecrireFiche(join(dossierDe('net'), 'medias/court.mov'), { ...lireFiche(n.chemin)!, fichier: 'medias/court.mov' });
  await assert.rejects(assembler('net', { plan: 'moitie', source: 'medias/court.mov', remplacer: true }), /ne tombent plus juste/);
  await assert.rejects(assembler('net', { plan: 'moitie', source: 'medias/moitie.mp4', remplacer: true }), (e: { aide?: string }) => /medias\/moitie\.mov/.test(e.aide ?? ''));
});

test('sous-titres mot à mot : un mot seul tient 0,7 s, le débit parlé passe, un mot corrigé est connu', async () => {
  projet('mots', ['voix.wav']);
  const wav = join(dossierDe('mots'), 'medias/voix.wav');
  const mots = [...dire('Voilà.'), ...dire(2, 'Une phrase dite extrêmement rapidement.').map((m, i) => ({ ...m, debut: 2 + i * 0.25, fin: 2.25 + i * 0.25 })), { texte: 'Clode.', debut: 5, fin: 5.2 }, { texte: 'Fin.', debut: 5.4, fin: 5.6 }];
  ecrireFiche(wav, { fichier: 'medias/voix.wav', outil: 'voix', cree: '', demande: {}, mots, texte: mots.map((m) => m.texte).join(' ') });
  ecrireProjet({ ...lireProjet('mots'), duree: 8, sons: [{ id: 'v', role: 'voix', source: 'medias/voix.wav', debut: 0 }] });
  const s = (await sousTitrerProjet('mots')).segments;
  const de = (t: string) => s.find((x) => x.texte === t)!;
  assert.equal(de('Voilà.').fin, 0.7);
  assert.equal(de('Voilà.').mots[0]!.fin, 0.7);
  // La place manque : on s'arrête au suivant.
  assert.equal(de('Clode.').fin, 5.4);
  const avant = await relire('mots');
  assert.deepEqual(avant.problemes, []);
  assert.ok(avant.ok && avant.avertissements.some((a) => a.genre === 'vitesse' || a.genre === 'court'));
  await corriger('mots', { source: 'fr', remplacer: ['clode=Claude'] });
  assert.deepEqual((await relire('mots')).problemes, []);
});

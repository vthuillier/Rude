// Modèles de sous-titres (pixels réels) et outils : import, correction, export, chapitres, relecture.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import type { Mot, Segment, StyleSousTitres } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-soustitres-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, lireProjet, ecrireProjet, nouveauMedia, ecrireFiche, lireSousTitres, dossierDe } = await import('../src/noyau/projet.ts');
const { erreursDe } = await import('../src/noyau/validation.ts');
const { creerSousTitres, ecransDe } = await import('../src/rendu/soustitres.ts');
const { versSrt } = await import('../src/langue/formats.ts');
const { lireSrtVtt } = await import('../src/langue/import.ts');
const { corrigerSegments, lireRegle } = await import('../src/langue/corriger.ts');
const { texteChapitres } = await import('../src/langue/chapitres.ts');
const { relireSegments } = await import('../src/langue/relire.ts');
const { exporter, importerSousTitres, corriger, chapitres, relire, sousTitrerProjet } = await import('../src/langue/index.ts');

/** Un mot par seconde, qui dure 0,8 s. */
const mots = (texte: string, depuis = 0): Mot[] => texte.split(' ').map((t, i) => ({ texte: t, debut: depuis + i, fin: depuis + i + 0.8 }));
const segment = (texte: string, depuis = 0): Segment => { const m = mots(texte, depuis); return { texte, debut: depuis, fin: m.at(-1)!.fin, mots: m }; };

const W = 540, H = 960;
function image(style: StyleSousTitres, t: number, texte = 'bonjour tout monde') {
  const c = createCanvas(W, H), x = c.getContext('2d');
  creerSousTitres({ langue: 'fr', segments: [segment(texte)] }, style, { W, H, petit: W, ips: 30 }).dessiner(x, t);
  const d = x.getImageData(0, 0, W, H).data;
  /** Pixels opaques proches d'une couleur : combien, et où en moyenne. */
  const de = (r: number, v: number, b: number) => {
    let n = 0, sx = 0, sy = 0, haut = H, bas = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3]! < 180 || Math.abs(d[i]! - r) > 30 || Math.abs(d[i + 1]! - v) > 30 || Math.abs(d[i + 2]! - b) > 30) continue;
      const py = Math.floor(i / 4 / W);
      n++; sx += (i / 4) % W; sy += py; haut = Math.min(haut, py); bas = Math.max(bas, py);
    }
    return { n, x: sx / n, y: sy / n, haut, bas };
  };
  const opaques = d.reduce((n, v, i) => n + (i % 4 === 3 && v > 0 ? 1 : 0), 0);
  return { de, opaques, alphaMax: d.reduce((m, v, i) => (i % 4 === 3 ? Math.max(m, v) : m), 0) };
}

const BASE = { motsParLigne: 3, taille: 0.06 };

test('boite : la pastille suit le mot dit', () => {
  const s: StyleSousTitres = { ...BASE, modele: 'boite', fond: '#00ff00' };
  const premier = image(s, 0.5).de(0, 255, 0), deuxieme = image(s, 1.5).de(0, 255, 0);
  assert.ok(premier.n > 500 && deuxieme.n > 500);
  assert.ok(deuxieme.x > premier.x + 50 || deuxieme.y > premier.y + 30);
});

test('bandeau : un cartouche de la couleur demandée, en fondu à chaque écran', () => {
  const s: StyleSousTitres = { ...BASE, modele: 'bandeau', fond: '#0000ff' };
  assert.ok(image(s, 1).de(0, 0, 255).n > 4000);
  assert.ok(image(s, 0).alphaMax < 120);
});

test('apparition : les mots arrivent un par un et restent', () => {
  const s: StyleSousTitres = { ...BASE, modele: 'apparition' };
  const [a, b, c] = [0.5, 1.5, 2.5].map((t) => image(s, t).de(255, 255, 255).n);
  assert.ok(a! > 100 && b! > a! * 1.3 && c! > b! * 1.2);
});

test('remplissage : la couleur avance de gauche à droite dans le mot', () => {
  const s: StyleSousTitres = { ...BASE, modele: 'remplissage', couleurActive: '#ff0000' };
  const debut = image(s, 0.2, 'extraordinaire').de(255, 0, 0), fin = image(s, 0.79, 'extraordinaire').de(255, 0, 0);
  assert.ok(debut.n > 50 && fin.n > debut.n * 2.5);
  assert.ok(debut.x < W / 2 - 40 && Math.abs(fin.x - W / 2) < 20);
});

test('neon : une lueur de la couleur active dépasse autour des lettres', () => {
  const s: StyleSousTitres = { ...BASE, modele: 'neon', couleurActive: '#00ffff' };
  const lueur = image(s, 0.5);
  assert.ok(lueur.de(0, 255, 255).n > 200);
  assert.ok(lueur.opaques > image({ ...BASE, modele: 'remplissage' }, 0.5).opaques * 1.15);
});

test('accents, entrée, lignesMax et positions agissent sur l’image', () => {
  const accents = { mots: ['ETE'], couleur: '#00ff00' };
  for (const modele of ['karaoke', 'classique', 'bandeau', 'boite'] as const) {
    assert.ok(image({ ...BASE, modele, accents }, 2.5, 'voici l’été chaud').de(0, 255, 0).n > 50, modele);
  }
  const s: StyleSousTitres = { ...BASE, modele: 'classique' };
  const ici = image(s, 0.5).de(255, 255, 255);
  assert.ok(image({ ...s, positions: [{ de: 0, a: 1, y: 0.2 }] }, 0.5).de(255, 255, 255).y < ici.y - H * 0.4);
  assert.ok(Math.abs(image({ ...s, positions: [{ de: 0, a: 1, y: 0.2 }] }, 1.5).de(255, 255, 255).y - ici.y) < 2);
  assert.ok(image({ ...s, entree: 'montee' }, 0.05).de(255, 255, 255).n < ici.n / 2);
  const long = 'anticonstitutionnellement parlant magnifiquement extraordinaire';
  const large = { modele: 'classique' as const, taille: 0.08 };
  const tout = image(large, 0.5, long).de(255, 255, 255), une = image({ ...large, lignesMax: 1 }, 0.5, long).de(255, 255, 255);
  assert.ok(tout.bas - tout.haut > 1.8 * (une.bas - une.haut));
});

test('equilibre : le mot-outil passe à l’écran suivant, sans toucher les projets existants', () => {
  const st = { langue: 'fr', segments: [segment('je parle de la mer et du vent.')] };
  const textes = (equilibre: boolean) => ecransDe(st, 3, equilibre).map((e) => e.mots.map((m) => m.texte).join(' '));
  assert.deepEqual(textes(false), ['je parle de', 'la mer et', 'du vent.']);
  assert.deepEqual(textes(true), ['je parle', 'de la mer', 'et du vent.']);
});

test('la validation accepte les nouveaux champs et refuse le reste', () => {
  const p = creerProjet('valide', 'Valide', 'short');
  const avec = (style: object) => erreursDe({ ...p, sousTitres: { fichier: 'a.json', style } });
  assert.deepEqual(avec({ modele: 'neon', fond: '#000', accents: { mots: ['a'], couleur: 'red' }, entree: 'rebond', lignesMax: 2, equilibre: false, positions: [{ de: 1, a: 2, y: 0.3 }] }), []);
  assert.match(avec({ modele: 'disco' })[0]!, /modele/);
  assert.match(avec({ positions: [{ de: 1, a: 2, y: 300 }] })[0]!, /positions/);
});

const SRT = '\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Bonjour</i> à tous !\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\n{\\an8}Voici Clode &amp; moi.\r\n';
const VTT = 'WEBVTT\n\nNOTE 00:00 --> ignoré\n\nun\n00:01.000 --> 00:02.500 align:start\n<v Val>Bonjour</v>\nà tous !\n\n00:00:03.000 --> 00:00:04.000\nVoici Clode &amp; moi.\n';

test('SRT (BOM, CRLF, balises) et VTT donnent les mêmes répliques', () => {
  const lues = [SRT, VTT].map((t) => lireSrtVtt(Buffer.from(t)).map((s) => [s.texte, s.debut, s.fin]));
  assert.deepEqual(lues[0], [['Bonjour à tous !', 1, 2.5], ['Voici Clode & moi.', 3, 4]]);
  assert.deepEqual(lues[1], lues[0]);
  assert.equal(lireSrtVtt(Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nété\n', 'latin1'))[0]!.texte, 'été');
});

test('corriger garde ponctuation et calage, d’un ou plusieurs mots', () => {
  const s = [segment('Clode, c’est l’agent de clode code\u00a0!')];
  const un = corrigerSegments(s, ['clode code=Claude', 'clode=claude'].map(lireRegle));
  assert.equal(un.segments[0]!.texte, 'Claude, c’est l’agent de Claude\u00a0!');
  assert.deepEqual(un.comptes, [1, 1]);
  assert.equal(un.segments[0]!.mots[0]!.debut, 0);
  assert.equal(un.segments[0]!.mots.at(-1)!.debut, s[0]!.mots[4]!.debut);
  assert.equal(un.segments[0]!.mots.at(-1)!.fin, s[0]!.mots.at(-1)!.fin);
  const deux = corrigerSegments(s, [lireRegle('agent=petit agent')]).segments[0]!;
  const [a, b] = deux.mots.slice(2, 4);
  assert.deepEqual([a!.texte, b!.texte, a!.debut, b!.fin], ['l’petit', 'agent', 2, 2.8]);
  assert.ok(a!.fin === b!.debut && b!.debut > 2);
  assert.equal(corrigerSegments([segment('oui euh.')], [lireRegle('euh=')]).segments[0]!.texte, 'oui.');
  assert.deepEqual(corrigerSegments(s, [], 0.25).segments[0]!.mots[1]!.debut, 1.25);
  assert.throws(() => lireRegle('sans egal'), /illisible/);
});

test('SRT : 42 caractères et deux lignes au plus, sans « ? » orphelin', () => {
  const texte = `${'voici une phrase vraiment très longue pour un seul sous-titre '.repeat(3)}non ?`;
  const n = texte.split(' ').length;
  const srt = versSrt([{ texte, debut: 0, fin: n, mots: [] }]);
  const blocs = srt.trim().split('\n\n').map((b) => b.split('\n').slice(2));
  assert.ok(blocs.length > 1);
  assert.ok(blocs.every((l) => l.length <= 2 && l.every((x) => x.length <= 42 && !/^[?!]/.test(x))));
  assert.equal(blocs.flat().join(' '), texte);
});

test('chapitres : instants et mots, avec des refus clairs', () => {
  const segments = [segment('bonjour', 0), segment('ensuite la suite', 15), segment('enfin fin', 3700)];
  const liste = [{ t: 0, titre: 'Introduction' }, { mot: 'Ensuite', titre: 'La suite' }, { mot: 'enfin', titre: 'Fin' }];
  assert.equal(texteChapitres(liste, segments, 3720), '0:00 Introduction\n0:15 La suite\n1:01:40 Fin\n');
  assert.throws(() => texteChapitres(liste.slice(0, 2), segments, 100), /au moins 3/);
  assert.throws(() => texteChapitres([{ t: 2, titre: 'a' }, ...liste.slice(1)], segments, 0), /0:00/);
  assert.throws(() => texteChapitres([liste[0], { t: 5, titre: 'b' }, { t: 30, titre: 'c' }], null, 100), /10 s/);
  assert.throws(() => texteChapitres([liste[0], { mot: 'jamais', titre: 'b' }, liste[2]], segments, 0), /n’est pas dit/);
  assert.throws(() => texteChapitres([liste[0], { t: 20, titre: 'b' }, { t: 40, titre: 'c' }], null, 45), /moins de 10 s/);
});

test('relire signale chaque défaut à son endroit', () => {
  const s = (texte: string, debut: number, fin: number): Segment => ({ texte, debut, fin, mots: [] });
  const vus = relireSegments([s('Bonjour', 0, 2), s('une phrase bien trop longue pour ce temps', 1.5, 2.5), s('vite', 3, 3.2), s('intrus', 9, 12)], { duree: 10, voix: ['Bonjour, une phrase bien trop longue pour ce temps, vite.'] });
  assert.deepEqual(vus.map((p) => `${p.segment} ${p.genre}`), ['2 vitesse', '2 chevauchement', '3 court', '4 trou', '4 hors-duree', '4 inconnu']);
  assert.deepEqual(relireSegments([s('Tout va bien', 0, 2)], { duree: 10, voix: ['tout va bien'] }), []);
});

test('les commandes écrivent dans le projet sans rien perdre', async () => {
  creerProjet('outils', 'Outils', 'short');
  const srt = join(dossier, 'x.srt');
  writeFileSync(srt, SRT);
  const lire = (f: string) => readFileSync(join(dossierDe('outils'), f), 'utf8');

  const i = await importerSousTitres('outils', { fichier: srt });
  assert.equal(i.fichier, 'soustitres/fr.json');
  assert.equal(lireProjet('outils').sousTitres?.fichier, i.fichier);
  assert.equal((await importerSousTitres('outils', { fichier: srt })).ancien, undefined);

  const c = await corriger('outils', { source: 'fr', remplacer: ['clode=Claude', 'absent=rien'], decaler: 0.5 });
  assert.deepEqual([c.remplacements, c.introuvables, c.ancien], [1, ['absent=rien'], 'soustitres/fr-avant.json']);
  assert.match(lire(c.fichier), /Claude/);
  assert.match(lire(c.ancien), /Clode/);
  assert.equal(lireSousTitres(join(dossierDe('outils'), c.fichier)).segments[0]!.debut, 1.5);
  await assert.rejects(corriger('outils', { source: 'fr', remplacer: ['absent=rien'] }), /Introuvable/);

  await exporter('outils', { source: 'fr', format: 'txt' });
  assert.equal(lire('soustitres/fr.txt'), 'Bonjour à tous ! Voici Claude & moi.\n');

  const projet = lireProjet('outils');
  const voix = nouveauMedia('outils', 'voix', 'wav');
  writeFileSync(voix.chemin, '');
  ecrireFiche(voix.chemin, { fichier: voix.relatif, outil: 'voix', cree: '', demande: {}, texte: 'Bonjour à tous ! Voici Claude.' });
  ecrireProjet({ ...projet, duree: 60, sons: [{ id: 'v', role: 'voix', source: voix.relatif, debut: 0 }], sousTitres: { fichier: i.fichier, style: { modele: 'remplissage', couleurActive: '#ff0000' } } });
  const r = await relire('outils');
  assert.ok(r.voixComparee && !r.ok);
  assert.match(r.problemes.find((p) => p.genre === 'inconnu')!.detail, /moi/);

  await exporter('outils', { source: 'fr', format: 'ass' });
  const ass = lire('soustitres/fr.ass');
  assert.match(ass, /PlayResX: 1080\nPlayResY: 1920/);
  assert.match(ass, /Dialogue: 0,0:00:01\.50,.*\{\\kf\d+\}BONJOUR/);
  assert.match(ass, /&H000000FF,&H00FFFFFF/);
  // ffmpeg n'a pas forcément libass : on vérifie la structure du fichier.
  const champs = (debut: string) => ass.split('\n').find((l) => l.startsWith(debut))!.split(',').length;
  assert.equal(champs('Style: '), champs('Format: Name'));
  const cs = (h: string) => h.split(':').reduce((n, v) => n * 60 + Number(v), 0) * 100;
  const repliques = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.ok(repliques.length >= 2);
  for (const l of repliques) {
    const [, de, a] = l.split(',');
    const chante = [...l.matchAll(/\\kf(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0);
    assert.ok(chante > 0 && chante <= Math.round(cs(a!) - cs(de!)), l);
  }

  const titres = join(dossier, 'chapitres.json');
  writeFileSync(titres, JSON.stringify([{ t: 0, titre: 'A' }, { t: 12, titre: 'B' }, { t: 30, titre: 'C' }]));
  assert.equal((await chapitres('outils', { titres })).fichier, 'rendus/chapitres.txt');
  assert.equal((await chapitres('outils', { titres })).fichier, 'rendus/chapitres-2.txt');
  assert.equal(lire('rendus/chapitres.txt'), '0:00 A\n0:12 B\n0:30 C\n');
});

/** Un projet avec une voix dont la fiche donne les mots : sous-titrer ne demande aucun modèle. */
function avecVoix(nom: string, texte: string) {
  const p = creerProjet(nom, nom, 'short');
  const voix = nouveauMedia(nom, 'voix', 'wav');
  writeFileSync(voix.chemin, '');
  ecrireFiche(voix.chemin, { fichier: voix.relatif, outil: 'voix', cree: '', demande: {}, mots: mots(texte) });
  ecrireProjet({ ...p, sons: [{ id: 'v', role: 'voix', source: voix.relatif, debut: 0 }] });
  return (f: string) => readFileSync(join(dossierDe(nom), f), 'utf8');
}

test('retranscrire par-dessus une correction la garde, sans écraser les copies précédentes', async () => {
  const lire = avecVoix('relance', 'salut Clode');
  assert.equal((await sousTitrerProjet('relance')).ancien, undefined);
  await corriger('relance', { source: 'fr', remplacer: ['clode=Claude'] });
  const r = await sousTitrerProjet('relance');
  assert.equal(r.ancien, 'soustitres/fr-avant-2.json');
  assert.match(lire(r.ancien), /Claude/);
  assert.match(lire('soustitres/fr-avant.json'), /Clode/);
  assert.equal((await sousTitrerProjet('relance')).ancien, undefined);
});

test('relire et chapitres acceptent des segments sans mots', () => {
  const nus = [{ texte: 'bonjour', debut: 0, fin: 2 }, { texte: 'puis la suite', debut: 15, fin: 18 }, { texte: 'enfin fin', debut: 30, fin: 33 }] as Segment[];
  assert.deepEqual(relireSegments(nus.slice(0, 1), { duree: 10 }), []);
  assert.equal(texteChapitres([{ t: 0, titre: 'a' }, { mot: 'suite', titre: 'b' }, { mot: 'enfin', titre: 'c' }], nus, 0), '0:00 a\n0:16 b\n0:30 c\n');
});

test('lignesMax doit être entier ; motsParLigne à virgule marche toujours', () => {
  const p = creerProjet('entiers', 'Entiers', 'short');
  const avec = (style: object) => erreursDe({ ...p, sousTitres: { fichier: 'a.json', style } });
  assert.match(avec({ lignesMax: 1.5 })[0]!, /entier/);
  assert.deepEqual(avec({ motsParLigne: 2.5 }), []);
  for (const modele of ['karaoke', 'classique', 'boite', 'bandeau', 'apparition'] as const) assert.ok(image({ modele, motsParLigne: 1.5 }, 0.5).opaques > 100, modele);
});

test('les fichiers refusés disent lequel et quoi faire', async () => {
  creerProjet('messages', 'Messages', 'short');
  const soustitres = join(dossierDe('messages'), 'soustitres');
  writeFileSync(join(soustitres, 'x.srt'), SRT);
  writeFileSync(join(soustitres, 'fr.json'), '{ cassé');
  await assert.rejects(relire('messages', { source: 'fr' }), /illisibles : .*fr\.json/);
  for (const essai of [exporter('messages', { source: 'soustitres/x.srt', format: 'txt' }), corriger('messages', { source: 'soustitres/x.srt', decaler: 1 })]) {
    await assert.rejects(essai, (e: Error & { aide?: string }) => /fichier SRT/.test(e.message) && /importer-sous-titres messages --fichier/.test(e.aide!));
  }
});

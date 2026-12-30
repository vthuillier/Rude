// Sous-titres sans aucun modèle : découpage, SRT, VTT, traduction fournie, assemblage des voix.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Mot, Segment } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-langue-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, lireProjet, ecrireProjet, nouveauMedia, ecrireFiche, lireSousTitres, dossierDe } = await import('../src/noyau/projet.ts');
const { decouper, ranger, repartir, LIGNE_MAX } = await import('../src/langue/segments.ts');
const { versSrt, versVtt, enLignes } = await import('../src/langue/formats.ts');
const { motsDeJetons } = await import('../src/langue/whisper.ts');
const { sousTitrerProjet, traduire, exporter } = await import('../src/langue/index.ts');
const { genererMusique, genererVoix } = await import('../src/generation/son.ts');

/** Un mot toutes les 0,4 s. */
const mots = (texte: string, depuis = 0): Mot[] =>
  texte.split(' ').map((t, i) => ({ texte: t, debut: depuis + i * 0.4, fin: depuis + i * 0.4 + 0.3 }));

function coherents(segments: Segment[]) {
  let precedent = 0;
  for (const s of segments) {
    assert.ok(s.debut >= precedent - 1e-9 && s.fin > s.debut, `temps incohérents : ${s.texte}`);
    assert.equal(s.texte, s.mots.map((m) => m.texte).join(' '));
    precedent = s.fin;
  }
}

test('les segments se coupent aux phrases, aux silences, à 42 caractères et 7 s', () => {
  const suite = [...mots('Bonjour à tous. Voici une très longue phrase qui continue encore, sans jamais vouloir finir avant la toute dernière limite'), ...mots('après un silence', 20)];
  const segments = decouper(suite);
  coherents(segments);
  assert.equal(segments[0]!.texte, 'Bonjour à tous.');
  assert.equal(segments.at(-1)!.texte, 'après un silence');
  assert.ok(segments.every((s) => s.texte.length <= LIGNE_MAX && s.fin - s.debut <= 7));
  assert.equal(segments.flatMap((s) => s.mots).length, suite.length);
  const lent = decouper(Array.from({ length: 30 }, (_, i) => ({ texte: 'a', debut: i * 0.5, fin: i * 0.5 + 0.45 })));
  assert.ok(lent.length > 1 && lent.every((s) => s.fin - s.debut <= 7));
});

test('deux voix qui se recouvrent ne donnent pas de sous-titres superposés', () => {
  coherents(ranger([...decouper(mots('un deux trois quatre')), ...decouper(mots('cinq six', 0.5))]));
});

test('la répartition suit la longueur des mots et garde la ponctuation', () => {
  const s = repartir('Extraordinaire , oui !', 2, 4);
  assert.deepEqual(s.mots.map((m) => m.texte), ['Extraordinaire ,', 'oui !']);
  assert.equal(s.mots[0]!.debut, 2);
  assert.equal(s.mots.at(-1)!.fin, 4);
  assert.ok(s.mots[0]!.fin - 2 > 4 - s.mots[0]!.fin);
});

test('SRT et VTT sont valides', () => {
  const segments = [repartir('Une ligne & <deux>', 0, 1.5), repartir('mot '.repeat(20), 3661.0005, 3662)];
  const srt = versSrt(segments);
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:01,500\nUne ligne & <deux>\n\n2\n01:01:01,00\d --> 01:01:02,000\n/);
  const vtt = versVtt(segments);
  assert.ok(vtt.startsWith('WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nUne ligne &amp; &lt;deux&gt;\n'));
  assert.ok(enLignes('mot '.repeat(20)).split('\n').every((l) => l.length <= LIGNE_MAX));
});

test('les jetons de whisper redeviennent des mots, accents coupés compris', () => {
  const octets = (t: string) => Buffer.from(t).toString('latin1');
  const e = Buffer.from('é').toString('latin1');
  const j = (text: string, from: number, to: number) => ({ text, offsets: { from, to } });
  const rendus = motsDeJetons([{ tokens: [j('[_BEG_]', 0, 0), j(' Aujourd', 0, 400), j("'", 400, 450), j('hui', 450, 600), j(',', 900, 950), j(octets(' l'), 1000, 1100), j("'", 1100, 1150), j(e[0]!, 1150, 1200), j(e[1]!, 1200, 1250), j(octets('té'), 1250, 1500), j(' !', 1800, 1900)] }]);
  assert.deepEqual(rendus.map((m) => m.texte), ["Aujourd'hui,", "l'été !"]);
  assert.equal(rendus[0]!.fin, 0.6);
});

test('sous-titrage depuis les fiches des voix, traduction fournie, export', async () => {
  creerProjet('essai', 'Essai', 'short');
  const poser = (base: string, liste: Mot[]) => {
    const { chemin, relatif } = nouveauMedia('essai', base, 'wav');
    writeFileSync(chemin, '');
    ecrireFiche(chemin, { fichier: relatif, outil: 'voix', cree: '', demande: {}, mots: liste });
    return relatif;
  };
  const a = poser('a', mots("L'été, aujourd'hui !"));
  const b = poser('b', mots('jamais un deux trois jamais'));
  const projet = lireProjet('essai');
  // La seconde voix : on saute le premier mot (depart) et on coupe avant le dernier (duree).
  projet.sons = [
    { id: 'v2', role: 'voix', source: b, debut: 5, depart: 0.4, duree: 1.2 },
    { id: 'v1', role: 'voix', source: a, debut: 1 },
    { id: 'm', role: 'musique', source: a, debut: 0 },
  ];
  ecrireProjet(projet);

  const r = await sousTitrerProjet('essai');
  assert.equal(r.fichier, 'soustitres/fr.json');
  assert.deepEqual(r.segments.map((s) => s.texte), ["L'été, aujourd'hui !", 'un deux trois']);
  assert.equal(r.segments[0]!.debut, 1);
  assert.equal(r.segments[1]!.debut, 5);
  assert.ok(r.segments[1]!.fin <= 6.2 + 1e-9);
  coherents(r.segments);
  assert.equal(lireProjet('essai').sousTitres?.fichier, 'soustitres/fr.json');

  await assert.rejects(traduire('essai', { vers: 'en', textes: ['un seul'] }), /Il faut 2 textes/);
  const t = await traduire('essai', { vers: 'en', textes: ['Summer, today!', 'one two three'] });
  assert.equal(t.fichier, 'soustitres/en.json');
  assert.deepEqual(t.segments.map((s) => [s.debut, s.fin]), r.segments.map((s) => [s.debut, s.fin]));
  assert.equal(lireSousTitres(join(dossierDe('essai'), t.fichier)).langue, 'en');

  const srt = await exporter('essai', { source: t.fichier, format: 'srt' });
  assert.equal(srt.fichier, 'soustitres/en.srt');
  assert.match(readFileSync(join(dossierDe('essai'), srt.fichier), 'utf8'), /Summer, today!/);
  assert.equal((await exporter('essai', { source: 'fr', format: 'vtt' })).fichier, 'soustitres/fr.vtt');
});

test('les demandes impossibles sont refusées avant tout modèle', async () => {
  creerProjet('refus', 'Refus', 'short');
  await assert.rejects(genererMusique('refus', { prompt: 'piano', duree: 300, fichier: 'm' }), /jusqu'à 120 s/);
  await assert.rejects(genererVoix('refus', { texte: 'Bonjour', voix: 'inconnue', fichier: 'v' }), /Voix inconnue/);
  await assert.rejects(sousTitrerProjet('refus'), /Aucune piste/);
});

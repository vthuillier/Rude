import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Segment, SousTitres } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-doubler-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { doubler, repliques, VITESSE_MAX } = await import('../src/langue/doubler.ts');
const { creerProjet, dossierDe, ecrireFiche, ecrireJson, ecrireProjet, lireProjet, nouveauMedia } = await import('../src/noyau/projet.ts');
const { repartir } = await import('../src/langue/segments.ts');
const { ffmpeg } = await import('../src/noyau/processus.ts');
const { apercu } = await import('../src/rendu/index.ts');

const media = (p: string, n: string) => join(dossierDe(p), 'medias', n);
const appels: string[] = [];
/** Voix factice : 0,4 s de silence, 0,3 s de son par mot, 0,5 s de silence. */
const generer = async (nom: string, { texte, voix, langue, fichier }: { texte: string; voix?: string; langue?: string; fichier: string }) => {
  appels.push(texte);
  const mots = texte.split(' ');
  const parle = 0.3 * mots.length;
  const { chemin, relatif } = nouveauMedia(nom, fichier, 'wav');
  await ffmpeg(['-f', 'lavfi', '-i', `sine=f=300:d=${parle}`, '-af', `adelay=400,apad=pad_dur=0.5`, '-ar', '24000', chemin]);
  ecrireFiche(chemin, { fichier: relatif, outil: 'voix', cree: '', duree: parle + 0.9, texte, langue: langue!, demande: { texte, voix, langue }, mots: mots.map((m, i) => ({ texte: m, debut: 0.4 + 0.3 * i, fin: 0.4 + 0.3 * (i + 1) })) });
  return { source: relatif, chemin, duree: parle + 0.9 };
};

const seg = (texte: string, debut: number, fin: number): Segment => repartir(texte, debut, fin);

test('les segments d’une même phrase sont dits ensemble', () => {
  assert.deepEqual(repliques([seg('Un début', 0, 1), seg('et sa suite.', 1.1, 2), seg('Autre', 2.1, 3), seg('après un silence', 5, 6)]), [[0, 1], [2], [3]]);
});

async function monter() {
  creerProjet('fr', 'f', 'short');
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=f=200:d=8', media('fr', 'voix.wav')]);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=72x128:d=8', '-f', 'lavfi', '-i', 'sine=f=100:d=8', '-shortest', media('fr', 'rush.mp4')]);
  ecrireJson(join(dossierDe('fr'), 'soustitres/fr.json'), { langue: 'fr', segments: [seg('Première phrase,', 0.5, 1.6), seg('en deux morceaux.', 1.7, 2.8), seg('La deuxième.', 4, 5), seg('La fin.', 6, 7)] });
  ecrireProjet({
    ...lireProjet('fr'),
    calques: [
      { id: 'v', type: 'video', source: 'medias/rush.mp4', debut: 0, duree: 8, gain: -3, parle: true },
      { id: 't', type: 'texte', texte: 'Titre', debut: 0, duree: 2 },
    ],
    sons: [{ id: 'voix', role: 'voix', source: 'medias/voix.wav', debut: 0.5, gain: 2 }, { id: 'nappe', role: 'musique', source: 'medias/voix.wav', debut: 0, gain: -8 }],
    sousTitres: { fichier: 'soustitres/fr.json', style: { modele: 'classique' } },
  });
}

test('copie doublée : voix dans leur créneau, sous-titres calés, original intact', async () => {
  await monter();
  const avant = readFileSync(join(dossierDe('fr'), 'projet.json'), 'utf8');
  const stAvant = readFileSync(join(dossierDe('fr'), 'soustitres/fr.json'), 'utf8');
  // Réplique 1 : 8 mots = 2,4 s pour un créneau de 3,42 s. 2 : 6 mots = 1,8 s pour 1,92 s. 3 : 9 mots = 2,7 s pour 2 s.
  const textes = ['The first sentence comes', 'in two separate pieces.', 'And here is the second one.', 'This ending is far too long to fit in here.'];
  const r = await doubler('fr', { vers: 'en', textes }, generer);

  assert.equal(readFileSync(join(dossierDe('fr'), 'projet.json'), 'utf8'), avant);
  assert.equal(readFileSync(join(dossierDe('fr'), 'soustitres/fr.json'), 'utf8'), stAvant);
  assert.equal(r.projet, 'fr-en');
  assert.equal(r.voix, 'aiden');
  assert.deepEqual(appels, ['The first sentence comes in two separate pieces.', 'And here is the second one.', 'This ending is far too long to fit in here.']);

  const p = lireProjet('fr-en');
  assert.equal(p.langue, 'en');
  assert.deepEqual(p.sons.map((s) => s.id), ['nappe', 'voix-en-01', 'voix-en-02', 'voix-en-03']);
  const [, a, b, c] = p.sons;
  assert.equal(a!.debut, 0.5);
  assert.equal(a!.gain, 2);
  assert.ok(Math.abs(a!.depart! - 0.37) < 0.03, `silence d’attaque retiré : ${a!.depart}`);
  assert.equal(a!.vitesse, undefined);
  assert.ok(b!.vitesse === undefined || b!.vitesse <= VITESSE_MAX);
  assert.ok(b!.debut + b!.duree! <= 6, 'ne mord pas sur la suivante');
  assert.equal(c!.vitesse, VITESSE_MAX);

  assert.equal(r.ok, false);
  assert.deepEqual(r.repliques.map((l) => l.ok), [true, true, false]);
  const vise = Number(/à (\d+) caractères/.exec((r.repliques[2] as { conseil: string }).conseil)![1]);
  assert.ok(vise < textes[3]!.length && vise > 20, `${vise}`);

  const video = p.calques[0] as { gain?: number; parle?: boolean };
  assert.deepEqual([video.gain, video.parle], [undefined, undefined]);
  assert.match(r.avertissements!.join(' '), /restés en fr.*: t/);

  const st = JSON.parse(readFileSync(join(dossierDe('fr-en'), 'soustitres/en.json'), 'utf8')) as SousTitres;
  assert.equal(p.sousTitres!.fichier, 'soustitres/en.json');
  assert.deepEqual(st.segments.map((s) => s.texte), textes);
  // Calés sur les mots de la voix : le premier à son début, le cinquième après quatre mots de 0,3 s.
  assert.ok(Math.abs(st.segments[0]!.debut - 0.53) < 0.03, `${st.segments[0]!.debut}`);
  assert.ok(Math.abs(st.segments[1]!.debut - 1.73) < 0.03, `${st.segments[1]!.debut}`);
  assert.ok(st.segments.every((s, i) => s.fin <= (st.segments[i + 1]?.debut ?? Infinity) + 1e-6), 'sans chevauchement');
  await apercu('fr-en', [1]);

  // Relance avec un texte raccourci : seule la réplique changée est redite, dans la même copie.
  ecrireProjet({ ...p, calques: p.calques.map((x) => (x.type === 'texte' ? { ...x, texte: 'Title' } : x)) });
  appels.length = 0;
  const bis = await doubler('fr', { vers: 'en', textes: [...textes.slice(0, 3), 'The very end.'] }, generer);
  assert.deepEqual(appels, ['The very end.']);
  assert.equal(bis.ok, true);
  const apres = lireProjet('fr-en');
  assert.deepEqual(apres.sons.map((s) => s.id), ['nappe', 'voix-en-01', 'voix-en-02', 'voix-en-03']);
  assert.equal(apres.sons.at(-1)!.source, 'medias/doublage-en-03-2.wav');
  assert.equal((apres.calques[1] as { texte: string }).texte, 'Title', 'la retouche de la copie reste');
  assert.doesNotMatch((bis.avertissements ?? []).join(' '), /restés en fr/);
});

test('refus clairs', async () => {
  await assert.rejects(doubler('fr', { vers: 'fr' }, generer), /déjà en/);
  await assert.rejects(doubler('fr', { vers: 'es', textes: ['un'] }, generer), /4 textes/);
  await assert.rejects(doubler('fr', { vers: 'en', voix: 'antoine', textes: [] }, generer), /ne parle que français/);
  creerProjet('pris', 'p', 'short');
  await assert.rejects(doubler('fr', { vers: 'es', projet: 'pris', textes: ['a', 'b', 'c', 'd'] }, generer), /pas un doublage/);
  creerProjet('nu', 'n', 'short');
  await assert.rejects(doubler('nu', { vers: 'en' }, generer), /sous-titres/);
});

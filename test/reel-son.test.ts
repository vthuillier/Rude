// Vrais modèles : RUDE_REEL=1 node --test test/reel-son.test.ts
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dossier = mkdtempSync(join(tmpdir(), 'rude-reel-son-'));
process.env.RUDE_PROJETS = dossier;
const options = { skip: process.env.RUDE_REEL === '1' ? false : 'RUDE_REEL=1 pour lancer les vrais modèles', timeout: 20 * 60_000 };
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, lireFiche } = await import('../src/noyau/projet.ts');
const { lancer } = await import('../src/noyau/processus.ts');
const { genererVoix, genererMusique, genererBruitage, VOIX_PAR_DEFAUT } = await import('../src/generation/son.ts');
const { transcrire, traduire } = await import('../src/langue/index.ts');

const PROJET = 'reel';
if (!options.skip) creerProjet(PROJET, 'Essai réel', 'short');

const TEXTE = "Aujourd'hui, l'été commence ! Nous testons un studio vidéo qui fonctionne sur cet ordinateur. « Est-ce vraiment possible ? » Écoutez bien la réponse.";
const normaliser = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((m) => m.length > 1);

/** Crête et niveau moyen en dB. */
async function niveaux(chemin: string) {
  const { erreurs } = await lancer('ffmpeg', ['-hide_banner', '-nostdin', '-i', chemin, '-af', 'volumedetect', '-f', 'null', '-']);
  const lire = (nom: string) => Number(new RegExp(`${nom}: (-?[\\d.]+) dB`).exec(erreurs)?.[1]);
  return { moyen: lire('mean_volume'), crete: lire('max_volume') };
}

test('voix française : le texte est dit, les mots sont calés, la graine reproduit', options, async () => {
  const media = await genererVoix(PROJET, { texte: TEXTE, fichier: 'voix', graine: 11 });
  const fiche = lireFiche(media.chemin)!;
  assert.equal(fiche.demande!.voix, VOIX_PAR_DEFAUT.fr, 'en français, la voix par défaut doit être native');
  const mots = fiche.mots!;
  assert.equal(mots.map((m) => m.texte).join(' '), TEXTE);
  let precedent = 0;
  for (const m of mots) {
    assert.ok(m.debut >= precedent && m.fin > m.debut && m.fin <= media.duree! + 1e-6, `temps incohérents : ${JSON.stringify(m)}`);
    precedent = m.fin;
  }
  assert.ok(mots[0]!.debut < 0.3 && media.duree! - precedent < 0.4, 'silences non rognés');

  const r = await transcrire(PROJET, { source: media.source, langue: 'fr' });
  const entendus = new Set(normaliser(r.segments.map((s) => s.texte).join(' ')));
  const attendus = normaliser(TEXTE);
  const part = attendus.filter((m) => entendus.has(m)).length / attendus.length;
  assert.ok(part > 0.8, `seulement ${Math.round(part * 100)} % des mots entendus`);

  // Le calage (modèle aligneur) et whisper doivent placer le dernier mot au même endroit.
  const dernier = r.segments.at(-1)!.mots.at(-1)!;
  assert.ok(Math.abs(dernier.debut - mots.at(-1)!.debut) < 0.8);

  const bis = await genererVoix(PROJET, { texte: TEXTE, fichier: 'voix', graine: 11 });
  assert.notEqual(bis.chemin, media.chemin);
  assert.ok(readFileSync(bis.chemin).equals(readFileSync(media.chemin)), 'même graine, son différent');

  const t = await traduire(PROJET, { vers: 'en', source: r.fichier });
  assert.equal(t.segments.length, r.segments.length);
});

// L'ancienne voix lisait certaines phrases françaises à l'anglaise. La mesure d'accent (reconnaissance de phonèmes,
// 2,5 Go et PyTorch) n'est pas embarquée : on vérifie ici que les phrases qui la faisaient déraper sont bien entendues.
test('voix françaises : les phrases pièges sont dites en français, sigles et nombres compris', options, async () => {
  const PIEGES = 'Les sous-titres suivent chaque mot, et se traduisent. Alors, on tourne quoi, maintenant ? La SNCF a vendu 2 500 billets en 1998.';
  for (const voix of ['antoine', 'claire']) {
    const media = await genererVoix(PROJET, { texte: PIEGES, voix, fichier: `pieges-${voix}`, graine: 11 });
    const r = await transcrire(PROJET, { source: media.source, langue: 'fr' });
    const entendus = new Set(normaliser(r.segments.map((s) => s.texte).join(' ').replace(/(\d)\s(\d{3})/g, '$1$2')));
    const attendus = normaliser(PIEGES.replace('2 500', '2500'));
    const manquants = attendus.filter((m) => !entendus.has(m));
    assert.ok(manquants.length <= 2, `${voix} : mots non entendus : ${manquants.join(', ')}`);
  }
});

for (const [titre, generer, prompt, duree] of [
  ['musique', genererMusique, 'calm lofi hip hop with soft piano, 80 BPM', 10],
  ['bruitage', genererBruitage, 'a wooden door creaking open slowly', 4],
] as const) {
  test(`${titre} : ni silencieux ni saturé`, options, async () => {
    const media = await generer(PROJET, { prompt, duree, fichier: titre, graine: 3 });
    assert.ok(Math.abs(media.duree! - duree) < 0.1);
    const { moyen, crete } = await niveaux(media.chemin);
    assert.ok(moyen > -50 && crete <= -0.5, `niveaux : moyen ${moyen} dB, crête ${crete} dB`);
    // Des échantillons collés à la crête trahiraient un écrêtage.
    const { erreurs } = await lancer('ffmpeg', ['-hide_banner', '-nostdin', '-i', media.chemin, '-af', 'astats', '-f', 'null', '-']);
    assert.ok(Number(/Peak count: ([\d.]+)/.exec(erreurs)?.[1]) < 100);
  });
}

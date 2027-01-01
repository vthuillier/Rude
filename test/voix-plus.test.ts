// Diction, pauses, reprise, dialogue et contrôle des voix, sans aucun modèle : des bips tiennent lieu de parole.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dossier = mkdtempSync(join(tmpdir(), 'rude-voix-plus-'));
process.env.RUDE_PROJETS = dossier;
after(() => rmSync(dossier, { recursive: true, force: true }));

const { genererVoix, genererDialogue } = await import('../src/generation/son.ts');
type Moteur = import('../src/generation/son.ts').Moteur;
type DemandeVoix = import('../src/generation/son.ts').DemandeVoix;
const { ecartsTexte } = await import('../src/montage/texte.ts');
const { decouperTexte, diction, eclater, ecrireWavMono, formeEntendue, lireDialogue, lireLexique, lirePauses, motsPerdus, niveau, sansPauses } = await import('../src/generation/voix.ts');
const { creerProjet, dossierDe, ecrireProjet, lireFiche, lireProjet, lireSousTitres } = await import('../src/noyau/projet.ts');
const { sousTitrerProjet } = await import('../src/langue/index.ts');
const { Wav } = await import('../src/montage/commun.ts');

const HZ = 24000;
creerProjet('voix', 'Voix', 'short');

const dits = (texte: string, langue = 'fr') => diction(texte, {}, langue).map((p) => p[1]).join(' ');

test('diction : seules les lectures ratées sont réécrites, et chaque mot affiché garde sa forme', () => {
  assert.equal(dits('250 Mo, 1 Go, 3 min 20, 1min30 à 60 km/h'), '250 mégaoctets, 1 gigaoctet, 3 minutes 20, 1 minute 30 à 60 kilomètres heure');
  assert.equal(dits('Il fait -5 °C, n° 3, x3 : a@b.fr'), 'Il fait moins 5 °C, numéro 3, fois 3 : a arobase b.fr');
  assert.equal(dits('Voir https://rude.app/aide maintenant'), 'Voir rude.app slash aide maintenant');
  // Ce que le modèle lit déjà bien reste tel quel.
  const intact = 'Le 31/12/2026 à 14h30, 19,99 € et 45 % pour la SNCF, Aix-Marseille, Go !';
  assert.equal(dits(intact), intact);
  assert.equal(dits('250 Mo', 'en'), '250 Mo');
  const paires = diction('Allez sur https://rude.app : 250 Mo !');
  assert.equal(paires.map((p) => p[0]).join(' '), 'Allez sur https://rude.app : 250 Mo !');
});

test('lexique : mot entier, sigle exact, plusieurs mots ; celui du projet l’emporte', () => {
  const lexique = { GitHub: 'guite-heube', cache: 'kache', 'Visual Studio Code': 'vijoual studio code', IA: 'i a' };
  assert.deepEqual(diction('GitHub, Cache, caches, ia, l’IA.', lexique).map((p) => p[1]), ['guite-heube,', 'kache,', 'caches,', 'ia,', 'l’i a.']);
  const [p] = diction('Visual Studio Code', lexique);
  assert.deepEqual(p, ['Visual Studio Code', 'vijoual studio code']);
  const mots = eclater([{ texte: p![0], debut: 1, fin: 2.6 }]);
  assert.deepEqual(mots.map((m) => m.texte), ['Visual', 'Studio', 'Code']);
  assert.equal(mots[0]!.debut, 1);
  assert.equal(mots[2]!.fin, 2.6);
  writeFileSync(join(dossierDe('voix'), 'lexique.json'), '{"GitHub": "guite-heube"}');
  assert.equal(lireLexique('voix').GitHub, 'guite-heube');
  writeFileSync(join(dossierDe('voix'), 'lexique.json'), '{"GitHub": 3}');
  assert.throws(() => lireLexique('voix'), /mal formé/);
  rmSync(join(dossierDe('voix'), 'lexique.json'));
});

test('pauses : lues, jamais affichées, refusées hors bornes', () => {
  assert.deepEqual(lirePauses('Un. [pause 0,8] Deux [pause]'), [{ texte: 'Un.', pause: 0.8 }, { texte: 'Deux', pause: 0.5 }, { texte: '', pause: null }]);
  assert.equal(sansPauses('Un. [PAUSE 2 s] Deux [note]'), 'Un. Deux [note]');
  assert.throws(() => lirePauses('a [pause 60] b'), /Pause illisible/);
});

test('coupe aux phrases, et les morceaux inchangés gardent leur coupe quand une phrase change', () => {
  const phrase = (n: number) => `Voici la phrase numéro ${n} de ce long texte, qui doit être assez longue pour la coupe.`;
  const texte = Array.from({ length: 12 }, (_, i) => phrase(i)).join(' ');
  const avant = decouperTexte(texte);
  assert.ok(avant.length >= 4 && avant.every((m) => m.texte.length <= 280 && m.texte.endsWith('.')));
  assert.equal(avant.map((m) => m.texte).join(' '), texte);
  const apres = decouperTexte(texte.replace(phrase(1), 'Courte.'), new Set(avant.map((m) => m.texte)));
  assert.equal(apres.filter((m) => !avant.some((a) => a.texte === m.texte)).length, 1, 'un seul morceau neuf');
});

test('dialogue : une réplique par ligne, ou en JSON', () => {
  assert.deepEqual(lireDialogue('# essai\nClaire: Bonjour : ça va ?\n\nlouis : [pause 1] Oui.'), [
    { voix: 'claire', texte: 'Bonjour : ça va ?' }, { voix: 'louis', texte: '[pause 1] Oui.' },
  ]);
  assert.equal(lireDialogue('[{"voix":"claire","texte":"Oui","pause":1}]')[0]!.pause, 1);
  assert.throws(() => lireDialogue('Bonjour tout le monde'), /sans voix/);
  assert.throws(() => lireDialogue('[{"voix":"claire"}]'), /obligatoires/);
});

test('contrôle : un mot avalé se voit, une autre écriture ou un nombre non', () => {
  assert.deepEqual(motsPerdus(['Le chat noir dort.', 'Il est tard ce soir.'], 'le chat dort. Il est tard ce soir'), [{ morceau: 0, mot: 'noir' }]);
  assert.deepEqual(motsPerdus(['Il y a 2 500 places, vingt-deux rangs.'], 'il y a 2500 place, 22 rangs'), []);
});

test('écarts : la forme écrite ou la forme dite, sans faux écart', () => {
  const voulu = 'Sur GitHub : 250 Mo à 60 km/h, 1,5 Go.';
  const ecarts = (entendu: string) => ecartsTexte(formeEntendue(voulu, entendu, { GitHub: 'guite-heube' }), entendu);
  const rien = { manquants: [], ajoutes: [], changes: [] };
  assert.deepEqual(ecarts('sur GitHub 250 mégaoctets à 60 km heure, 1,5 gigaoctets'), rien);
  assert.deepEqual(ecarts('Sur guite heube, 250 Mo à 60 kilomètres heure, 1,5 Go'), rien);
  assert.deepEqual(ecarts('sur GitHub 250 mots à 60 km heure 1,5 Go').changes, [{ voulu: 'Mo', entendu: 'mots' }]);
});

/** Un bip par mot (0,2 s puis 0,1 s de blanc), marges de 50 ms ; le volume alterne d'un morceau à l'autre. */
function moteurFactice(entendre?: (demandes: DemandeVoix[]) => string) {
  const demandes: DemandeVoix[] = [];
  const moteur: Moteur = {
    verrou: (_t, action) => action(),
    async synthetiser(demande) {
      demandes.push(demande);
      return {
        frequence: HZ,
        morceaux: demande.morceaux.map((m) => {
          const x = new Float32Array(Math.round((0.05 + m.paires.length * 0.3 - 0.1 + 0.05) * HZ));
          const volume = /Deux/.test(m.texte) ? 0.15 : 0.5, hauteur = m.voix === 'louis' ? 110 : 220;
          const mots = m.paires.map(([texte], k) => {
            const debut = 0.05 + k * 0.3;
            for (let i = 0; i < 0.2 * HZ; i++) x[Math.round(debut * HZ) + i] = volume * Math.sin((2 * Math.PI * hauteur * i) / HZ);
            return { texte, debut, fin: debut + 0.2 };
          });
          ecrireWavMono(m.sortie, x, HZ);
          return { mots };
        }),
      };
    },
    entendre: async () => entendre?.(demandes) ?? demandes.flatMap((d) => d.morceaux.map((m) => m.texte)).join(' '),
  };
  return { moteur, demandes };
}

const lire = (chemin: string) => { const w = new Wav(chemin); return w.lire(0, w.echantillons); };
/** Plus long silence numérique, en secondes. */
function silence(x: Float32Array) {
  let max = 0, n = 0;
  for (const v of x) { n = Math.abs(v) < 1e-3 ? n + 1 : 0; max = Math.max(max, n); }
  return max / HZ;
}
/** Fréquence d'un bip, aux passages par zéro. */
function frequence(x: Float32Array, de: number, a: number) {
  const s = x.subarray(Math.round(de * HZ), Math.round(a * HZ));
  let n = 0;
  for (let i = 1; i < s.length; i++) if (s[i - 1]! < 0 && s[i]! >= 0) n++;
  return n / (s.length / HZ);
}

test('sans option, la sortie garde sa forme ; la pause est exacte, jamais dite, et les niveaux se valent', async () => {
  const { moteur, demandes } = moteurFactice();
  const simple = await genererVoix('voix', { texte: 'Un mot.', fichier: 'simple', graine: 1 }, moteur);
  assert.deepEqual(Object.keys(simple).sort(), ['chemin', 'duree', 'source']);

  const m = await genererVoix('voix', { texte: 'Un deux trois. [pause 0.9] Deux fois 250 Mo.', fichier: 'pause', graine: 1 }, moteur);
  assert.deepEqual(demandes.at(-1)!.morceaux.map((x) => x.texte), ['Un deux trois.', 'Deux fois 250 mégaoctets.']);
  const fiche = lireFiche(m.chemin)!;
  assert.equal(fiche.texte, 'Un deux trois. Deux fois 250 Mo.');
  assert.equal(fiche.demande.texte, fiche.texte);
  assert.match(String(fiche.demande.saisi), /\[pause 0.9\]/);
  assert.equal(fiche.mots!.map((x) => x.texte).join(' '), fiche.texte, 'les mots portent le texte d’origine');
  const x = lire(m.chemin);
  assert.ok(Math.abs(silence(x) - 0.9) < 0.02, `silence de ${silence(x)} s`);
  assert.ok(Math.abs(x.length / HZ - m.duree!) < 0.002);
  const [a, b] = fiche.morceaux!.map((p) => niveau(x.subarray(Math.round(p.de * HZ), Math.round(p.a * HZ)), HZ));
  assert.ok(Math.abs(20 * Math.log10(a! / b!)) < 0.5, `10 dB d’écart au départ, ${20 * Math.log10(a! / b!)} dB à l’arrivée`);
  // Le calage suit le montage : chaque mot tombe sur son bip.
  for (const mot of fiche.mots!) assert.ok(niveau(x.subarray(Math.round(mot.debut * HZ), Math.round(mot.fin * HZ)), HZ) > 0.2, mot.texte);
});

test('débit : plus lent, même hauteur, pause inchangée ; borné', async () => {
  const { moteur } = moteurFactice();
  const o = { texte: 'Un deux trois quatre cinq six. [pause 0.5] Sept huit.', graine: 1 };
  const normal = await genererVoix('voix', { ...o, fichier: 'normal' }, moteur);
  const lent = await genererVoix('voix', { ...o, fichier: 'lent', debit: 0.8 }, moteur);
  assert.ok(Math.abs((lent.duree! - 0.5) / (normal.duree! - 0.5) - 1.25) < 0.05, `${normal.duree} puis ${lent.duree}`);
  assert.ok(Math.abs(silence(lire(lent.chemin)) - 0.5) < 0.06);
  const mot = lireFiche(lent.chemin)!.mots![1]!;
  const hz = frequence(lire(lent.chemin), mot.debut + 0.03, mot.fin - 0.03);
  assert.ok(Math.abs(hz - 220) < 8, `hauteur ${hz} Hz`);
  await assert.rejects(genererVoix('voix', { ...o, fichier: 'x', debit: 2 }, moteur), /de 0.75 à 1.3/);
});

test('reprise : seule la phrase corrigée est redite', async () => {
  const { moteur, demandes } = moteurFactice();
  const texte = 'Bonjour à tous ici.\nDeux choses à voir.\nAu revoir et merci.';
  const a = await genererVoix('voix', { texte, fichier: 'long', voix: 'louis', graine: 5 }, moteur);
  const b = await genererVoix('voix', { texte: texte.replace('Deux choses', 'Trois choses'), fichier: 'long', reprendre: a.source }, moteur);
  assert.deepEqual(b.reprise, { repris: 2, redits: 1 });
  assert.deepEqual(demandes[1]!.morceaux.map((m) => [m.texte, m.voix]), [['Trois choses à voir.', 'louis']]);
  assert.notEqual(b.source, a.source);
  const fiche = lireFiche(b.chemin)!;
  assert.equal(fiche.mots!.length, 12);
  assert.equal(fiche.graine, 5);
  const x = lire(b.chemin);
  for (const mot of fiche.mots!) assert.ok(niveau(x.subarray(Math.round(mot.debut * HZ), Math.round(mot.fin * HZ)), HZ) > 0.2, mot.texte);
  assert.ok(Math.abs(b.duree! - a.duree!) < 0.05);
  await assert.rejects(genererVoix('voix', { texte, fichier: 'y', reprendre: 'medias/absent.wav' }, moteur), /Rien à reprendre/);
});

test('contrôle : un mot avalé fait redire son seul morceau, deux fois au plus', async () => {
  const texte = 'Le chat noir dort.\nIl est tard ce soir.';
  const tout = 'Le chat noir dort Il est tard ce soir';
  const repare = moteurFactice((d) => (d.length < 2 ? tout.replace(' noir', '') : tout));
  const a = await genererVoix('voix', { texte, fichier: 'c', graine: 3 }, repare.moteur);
  assert.equal(a.avertissements, undefined);
  assert.deepEqual(repare.demandes[1]!.morceaux.map((m) => [m.texte, m.graine]), [['Le chat noir dort.', 10_003]]);

  const tenace = moteurFactice(() => tout.replace(' noir', ''));
  const b = await genererVoix('voix', { texte, fichier: 'c', graine: 3 }, tenace.moteur);
  assert.equal(tenace.demandes.length, 3);
  assert.match(b.avertissements![0]!, /noir/);
  assert.deepEqual(lireFiche(b.chemin)!.morceaux!.map((m) => m.graine), [3, 4], 'un essai sans progrès est défait');

  const sans = moteurFactice(() => { throw new Error('ne doit pas écouter'); });
  assert.equal((await genererVoix('voix', { texte, fichier: 'c', controle: false }, sans.moteur)).avertissements, undefined);
});

test('dialogue : un son, un locuteur par mot, sous-titres séparés', async () => {
  const { moteur } = moteurFactice();
  const chemin = join(dossier, 'd.txt');
  writeFileSync(chemin, 'claire: Salut toi\nlouis: Salut à toi\n');
  const d = await genererDialogue('voix', { texte: chemin, fichier: 'dial', graine: 1, enchainement: 0.4 }, moteur);
  assert.deepEqual(d.repliques!.map((r) => r.locuteur), ['claire', 'louis']);
  const x = lire(d.chemin);
  assert.ok(Math.abs(silence(x) - 0.4) < 0.02, `enchaînement de ${silence(x)} s`);
  const mots = lireFiche(d.chemin)!.mots!;
  assert.deepEqual(mots.map((m) => m.locuteur), ['claire', 'claire', 'louis', 'louis', 'louis']);
  assert.ok(Math.abs(frequence(x, mots[2]!.debut + 0.02, mots[2]!.fin - 0.02) - 110) < 10);

  const p = lireProjet('voix');
  ecrireProjet({ ...p, sons: [{ id: 'd', role: 'voix', source: d.source, debut: 0 }], sousTitres: { fichier: 'soustitres/fr.json', style: { locuteurs: { louis: '#00ff00' } } } });
  await sousTitrerProjet('voix');
  const st = lireSousTitres(join(dossierDe('voix'), 'soustitres/fr.json'));
  assert.deepEqual(st.segments.map((s) => [s.texte, s.mots[0]!.locuteur]), [['Salut toi', 'claire'], ['Salut à toi', 'louis']]);
  assert.match(readFileSync(join(dossierDe('voix'), 'projet.json'), 'utf8'), /00ff00/);

  const { createCanvas } = await import('@napi-rs/canvas');
  const { creerSousTitres } = await import('../src/rendu/soustitres.ts');
  const verts = (t: number) => {
    const toile = createCanvas(540, 960), ctx = toile.getContext('2d');
    creerSousTitres(st, { modele: 'classique', locuteurs: { louis: '#00ff00' } }, { W: 540, H: 960, petit: 540, ips: 30 }).dessiner(ctx, t);
    const px = ctx.getImageData(0, 0, 540, 960).data;
    let n = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i + 1]! > 200 && px[i]! < 60 && px[i + 2]! < 60 && px[i + 3]! > 200) n++;
    return n;
  };
  assert.equal(verts(st.segments[0]!.debut + 0.05), 0);
  assert.ok(verts(st.segments[1]!.debut + 0.05) > 200);
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { CalqueTexte, Mot } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-gabarits-test-'));
const sources = mkdtempSync(join(tmpdir(), 'rude-gabarits-src-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => { rmSync(dossier, { recursive: true, force: true }); rmSync(sources, { recursive: true, force: true }); });

const { gabarit, ajuster, caler, phrases, GABARITS, listeGabarits } = await import('../src/montage/gabarits.ts');
const { lireProjet, ecrireProjet, dossierDe, ecrireJson } = await import('../src/noyau/projet.ts');
const { historique } = await import('../src/noyau/historique.ts');
const { RACINE } = await import('../src/noyau/config.ts');
const { apercu } = await import('../src/rendu/index.ts');

const ff = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const image = (nom: string, couleur: string, taille = '1600x1600') => ff('-f', 'lavfi', '-i', `color=${couleur}:s=${taille}`, '-frames:v', '1', join(sources, nom));
image('rouge.png', 'red');
image('bleu.png', 'blue');
image('couchee.png', 'green', '2400x1350');
// 120 à la minute.
ff('-f', 'lavfi', '-i', "aevalsrc='sin(2*PI*80*t)*exp(-12*mod(t,0.5))':s=48000:d=20", join(sources, 'musique.wav'));
ff('-f', 'lavfi', '-i', 'sine=f=220:d=12', join(sources, 'voix.wav'));

/** Un mot toutes les 0,4 s, une pause après chaque phrase. */
function motsDe(texte: string): Mot[] {
  let t = 0;
  return texte.split(' ').map((m) => {
    const mot = { texte: m, debut: t, fin: t + 0.35 };
    t += /[.!?]$/.test(m) ? 1 : 0.4;
    return mot;
  });
}
const DIT = 'Voici trois gestes pour monter vite. Coupez les silences sans pitié. Ajoutez des titres bien nets. Soignez enfin le son.';
ecrireJson(join(sources, 'voix.wav.json'), { fichier: 'voix.wav', outil: 'voix', cree: '', duree: 12, demande: {}, mots: motsDe(DIT) });

const src = (n: string) => join(sources, n);
const CONTENUS: Record<string, Record<string, unknown>> = {
  classement: { titre: 'Trois gestes pour mieux monter', surtitre: 'Top 3', elements: [{ titre: 'Couper les silences', detail: 'Le rythme avant tout', image: src('rouge.png') }, { titre: 'Ajouter des titres' }, { titre: 'Soigner le son', detail: 'La voix passe devant' }], conclusion: 'Lequel essayer ?' },
  citation: { titre: 'Phrase du jour', texte: 'Le montage, c’est choisir ce qu’on garde.', auteur: 'Camille Martin', role: 'Monteuse', portrait: src('rouge.png'), accents: ['choisir'] },
  'avant-apres': { titre: 'Le même plan, étalonné', avant: src('rouge.png'), apres: src('bleu.png'), conclusion: 'Deux minutes de réglages' },
  audiogramme: { titre: 'Pourquoi couper les silences', surtitre: 'Épisode 4', auteur: 'Avec Camille Martin', voix: src('voix.wav'), pochette: src('rouge.png') },
  diaporama: { titre: 'Une semaine à la mer', surtitre: 'Bretagne', photos: [src('rouge.png'), { image: src('bleu.png'), legende: 'Le port au petit matin' }, src('couchee.png'), src('rouge.png'), src('bleu.png'), src('rouge.png'), src('bleu.png')], musique: src('musique.wav'), fin: 'À l’été prochain' },
  annonce: { titre: 'Rude arrive', surtitre: 'Nouveau', sousTitre: 'Le montage qui écoute', points: [{ titre: 'Coupe seul', detail: 'Les silences disparaissent' }, { titre: 'Sous-titre tout', detail: 'Calé au mot près' }, 'Reste chez vous'], fin: { titre: 'Essayez dès ce soir', detail: 'rude.local' } },
};
const contenu = (type: string, plus: Record<string, unknown> = {}) => ({ ...CONTENUS[type], ...plus });

for (const type of Object.keys(GABARITS)) {
  test(`${type} : aucun conseil de verifier dans les trois formats`, async () => {
    for (const format of ['short', 'youtube', 'carre']) {
      const r = await gabarit(`${type}-${format}`, { type, contenu: contenu(type), format });
      assert.deepEqual(r.conseils, [], `${type} ${format}`);
      const p = lireProjet(`${type}-${format}`);
      assert.ok(p.calques.length >= 3 && p.duree! > 4, `${type} : montage trop maigre`);
      assert.equal(p.format.largeur / p.format.hauteur, { short: 9 / 16, youtube: 16 / 9, carre: 1 }[format]);
    }
  });
}

test('avec une voix, les parties arrivent à leurs phrases', async () => {
  const r = await gabarit('cale', { type: 'classement', contenu: contenu('classement', { voix: src('voix.wav'), conclusion: undefined }) });
  assert.deepEqual(r.conseils, []);
  const p = lireProjet('cale');
  const debuts = phrases(motsDe(DIT));
  assert.equal(debuts.length, 4);
  // Du dernier au premier : la carte n° 3 s'ouvre sur la 2e phrase, la n° 1 sur la 4e.
  for (const [rang, phrase] of [[3, 1], [2, 2], [1, 3]] as const) {
    const c = p.calques.find((x) => x.id === `rang${rang}_rond`)!;
    assert.ok(Math.abs(c.debut - debuts[phrase]!) < 0.2, `rang ${rang} à ${c.debut}, attendu ${debuts[phrase]}`);
  }
  assert.deepEqual(p.sons.map((s) => [s.role, s.debut]), [['voix', 0.25]]);
  // Les trois formes de la voix : les autres types passent aussi sans conseil.
  for (const type of ['citation', 'avant-apres', 'annonce', 'diaporama']) {
    const v = await gabarit(`voix-${type}`, { type, contenu: contenu(type, { voix: src('voix.wav') }), format: 'short' });
    assert.ok(lireProjet(`voix-${type}`).duree! >= 11, `${type} plus court que sa voix`);
    assert.ok(v.conseils.every((c) => !/recouvrement|sous-titres/.test(c)), v.conseils.join('\n'));
  }
});

test('caler : mot demandé, titre retrouvé, parts réparties', () => {
  const mots = motsDe(DIT);
  const t = (i: number) => mots[i]!.debut + 0.1;
  const coupez = mots.findIndex((m) => m.texte === 'Coupez'), titres = mots.findIndex((m) => m.texte === 'titres');
  const r = caler(mots, [{ titre: 'x', mot: 'coupez' }, { titre: 'Des titres' }]);
  assert.ok(Math.abs(r[0]! - t(coupez)) < 1e-6);
  assert.ok(Math.abs(r[1]! - t(titres - 1)) < 1e-6, 'le titre entier « des titres » est dit');
  // Aucun mot reconnu et plus de parties que de phrases : réparties dans l'ordre.
  const six = caler(mots, Array.from({ length: 7 }, (_, i) => ({ titre: `zzz ${i}` })));
  six.forEach((v, i) => assert.ok(v >= 0 && (!i || v > six[i - 1]!), `ordre : ${six}`));
  assert.throws(() => caler(mots, [{ titre: 'a', mot: 'girafe' }]), /« girafe » introuvable/);
});

test('ajuster : le texte tient dans sa boîte, sinon une erreur', () => {
  const format = { largeur: 1080, hauteur: 1920 };
  const regle = { taille: 0.1, largeur: 0.8, hauteur: 0.2, lignes: 3 };
  const court = ajuster('Oui', regle, format);
  assert.equal(court.taille, 0.1);
  const long = ajuster('Une phrase nettement plus longue, qui doit rétrécir pour tenir en trois lignes', regle, format);
  assert.ok(long.taille < 0.1 && long.taille >= 0.034);
  assert.ok(long.h <= 0.2 && long.l <= 0.8 && long.largeurMax <= 0.81);
  assert.throws(() => ajuster('mot '.repeat(200), regle, format), /Texte trop long/);
});

test('un contenu incomplet montre un exemple et ne crée rien', async () => {
  await assert.rejects(gabarit('rien', { type: 'classement', contenu: { titre: 'x', elements: [{ titre: 'seul' }] } }), (e: Error & { aide?: string }) => {
    assert.match(e.message, /elements.*3 à 5/);
    assert.match(e.aide!, /Exemple de contenu : \{"titre"/);
    return true;
  });
  await assert.rejects(gabarit('rien', { type: 'citation', contenu: { texte: 'a', auter: 'b' } }), /clé inconnue « auter »/);
  await assert.rejects(gabarit('rien', { type: 'audiogramme', contenu: { titre: 'a' } }), /« voix » manque/);
  await assert.rejects(gabarit('rien', { type: 'avant-apres', contenu: { titre: 'a', avant: 'medias/non.png', apres: src('bleu.png') } }), /Média introuvable : medias\/non\.png/);
  await assert.rejects(gabarit('rien', { type: 'inconnu', contenu: {} }), /Gabarit inconnu/);
  assert.ok(!existsSync(dossierDe('rien')));
});

test('un montage existant n’est refait qu’avec --remplacer ; le média copié ne se multiplie pas', async () => {
  const fichier = src('contenu.json');
  // Chemin relatif au fichier de contenu : le média est copié dans medias/.
  writeFileSync(fichier, JSON.stringify({ texte: 'Première', portrait: 'rouge.png' }));
  await gabarit('refaire', { type: 'citation', contenu: fichier });
  const p = lireProjet('refaire');
  ecrireProjet({ ...p, titre: 'Retouché à la main' });
  await assert.rejects(gabarit('refaire', { type: 'citation', contenu: fichier }), /déjà un montage/);
  assert.equal(lireProjet('refaire').titre, 'Retouché à la main');
  writeFileSync(fichier, JSON.stringify({ texte: 'Seconde', portrait: 'rouge.png' }));
  await gabarit('refaire', { type: 'citation', contenu: fichier, remplacer: true });
  assert.equal((lireProjet('refaire').calques.find((c) => c.id === 'phrase') as CalqueTexte).texte, 'Seconde');
  assert.deepEqual(readdirSync(join(dossierDe('refaire'), 'medias')), ['rouge.png']);
  assert.ok(historique(dossierDe('refaire')).versions.length >= 2);
});

/** Couleur au point (fractions du cadre) de l'aperçu à l'instant t. */
async function pixel(nom: string, t: number, x: number, y: number) {
  const { fichier } = await apercu(nom, [t]);
  const img = await loadImage(fichier);
  const toile = createCanvas(img.width, img.height), ctx = toile.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return [...ctx.getImageData(Math.round(x * img.width), Math.round(y * img.height), 1, 1).data.slice(0, 3)];
}

test('avant-apres : le volet découvre la seconde image de droite à gauche', async () => {
  await gabarit('volet', { type: 'avant-apres', contenu: contenu('avant-apres'), format: 'carre' });
  const volet = lireProjet('volet').calques.find((c) => c.id === 'apres')!;
  const rouge = (v: number[]) => v[0]! > 200 && v[2]! < 60, bleu = (v: number[]) => v[2]! > 200 && v[0]! < 60;
  const [g, d] = [0.2, 0.8];
  assert.ok(rouge(await pixel('volet', volet.debut - 0.1, g, 0.7)) && rouge(await pixel('volet', volet.debut - 0.1, d, 0.7)));
  const milieu = volet.debut + volet.entree!.duree / 2;
  assert.ok(rouge(await pixel('volet', milieu, g, 0.7)), 'à gauche, encore avant');
  assert.ok(bleu(await pixel('volet', milieu, d, 0.7)), 'à droite, déjà après');
  assert.ok(bleu(await pixel('volet', volet.debut + 2, g, 0.7)));
});

const sansPython = !existsSync(join(RACINE, 'python/rythme/.venv/bin/python')) && 'environnement python/rythme absent';

test('diaporama : les coupes tombent sur les temps de la musique', { skip: sansPython }, async () => {
  await gabarit('temps', { type: 'diaporama', contenu: contenu('diaporama') });
  const p = lireProjet('temps');
  const rythme = JSON.parse(readFileSync(join(dossierDe('temps'), 'analyses/musique.rythme.json'), 'utf8')) as { temps: number[] };
  const photos = p.calques.filter((c) => c.id.startsWith('photo'));
  assert.equal(photos.length, 7);
  for (const c of photos.slice(1)) {
    // La coupe est au milieu du passage.
    const coupe = c.debut + 0.225;
    assert.ok(Math.min(...rythme.temps.map((t) => Math.abs(t - coupe))) < 0.06, `${c.id} coupe à ${coupe.toFixed(2)} hors des temps`);
  }
  // Deux voisines ne bougent pas pareil, et un filé est joué des deux côtés.
  const cameras = photos.map((c) => JSON.stringify(c.type === 'image' && c.camera));
  assert.ok(cameras.every((v, i) => !i || v !== cameras[i - 1]));
  assert.deepEqual(photos[1]!.sortie, photos[2]!.entree);
});

test('audiogramme : sous-titres calés et onde qui écoute la voix', async () => {
  await gabarit('son', { type: 'audiogramme', contenu: contenu('audiogramme') });
  const p = lireProjet('son');
  const st = JSON.parse(readFileSync(join(dossierDe('son'), p.sousTitres!.fichier), 'utf8')) as { segments: { mots: Mot[] }[] };
  assert.equal(st.segments[0]!.mots[0]!.debut, 0.25);
  if (!sansPython) assert.ok(p.calques.some((c) => c.type === 'code' && c.module === 'rude:habillage/spectre' && c.son === 'voix'));
});

test('--liste et les exemples : un par type, à jour', () => {
  assert.deepEqual(listeGabarits().types.map((t) => t.type), ['classement', 'citation', 'avant-apres', 'audiogramme', 'diaporama', 'annonce']);
  for (const [type, g] of Object.entries(GABARITS)) assert.deepEqual(JSON.parse(readFileSync(join(RACINE, `exemples/gabarit-${type}.json`), 'utf8')), g.exemple);
  const sortie = JSON.parse(execFileSync(resolve(RACINE, 'bin/rude'), ['gabarit', '--liste']).toString()) as { types: unknown[] };
  assert.equal(sortie.types.length, 6);
});

// ── Thèmes, icônes, zone calme ──────────────────────────────────────────────

const { THEMES, contraste, surCouleur, lisibleSur } = await import('../src/montage/themes.ts');
const { charger } = await import('../src/rendu/montage.ts');
const { Scene } = await import('../src/rendu/scene.ts');

test('thèmes : chaque couple texte / fond tient 4,5, et l’accent d’une marque est corrigé s’il le faut', () => {
  assert.ok(Object.keys(THEMES).length >= 5);
  for (const [nom, t] of Object.entries(THEMES)) {
    for (const fond of t.fonds) for (const encre of [t.encre, t.doux, lisibleSur(t.accent, t.fonds)]) assert.ok(contraste(encre, fond) >= 4.5, `${nom} : ${encre} sur ${fond}`);
    for (const encre of [t.encreCarte, t.douxCarte]) assert.ok(contraste(encre, t.carte) >= 4.5, `${nom} : ${encre} sur la carte`);
    assert.ok(contraste(surCouleur(t.accent), t.accent) >= 4.5, `${nom} : pastille`);
  }
  for (const marque of ['#ffff00', '#000080', '#808080', '#ff0000']) for (const t of Object.values(THEMES)) {
    assert.ok(contraste(lisibleSur(marque, t.fonds), t.fonds[0]) >= 4.5);
    assert.ok(contraste(surCouleur(marque), marque) >= 4.5);
  }
});

test('thèmes : aucun conseil, et un contraste d’au moins 4,5 mesuré sur les pixels rendus', async () => {
  for (const theme of Object.keys(THEMES)) for (const type of ['annonce', 'citation', 'classement']) {
    const nom = `theme-${theme}-${type}`;
    const r = await gabarit(nom, { type, contenu: contenu(type, { theme }), format: 'short' });
    assert.deepEqual(r.conseils, [], nom);
    const p = lireProjet(nom);
    const textes = p.calques.filter((c): c is CalqueTexte => c.type === 'texte' && c.id !== 'guillemet');
    // Le même montage sans ses textes : ce qu'il y a derrière chacun.
    ecrireProjet({ ...p, calques: p.calques.filter((c) => c.type !== 'texte') });
    const m = await charger(nom);
    const scene = new Scene(m);
    try {
      for (const c of textes) {
        if (c.fond) { assert.ok(contraste(c.couleur!, c.fond.couleur) >= 4.5, `${nom} ${c.id} sur sa pastille`); continue; }
        const toile = await scene.image(Math.round((c.debut + c.duree * 0.7) * m.ips));
        const ctx = toile.getContext('2d');
        const haut = (c.taille! * Math.min(toile.width, toile.height)) / toile.height;
        const large = Math.min(0.5, c.texte.length * c.taille! * 0.5) * 0.4;
        let bas = 0, n = 0;
        for (let u = -1; u <= 1; u += 0.1) for (let v = -0.4; v <= 0.4; v += 0.2) {
          const [R, V, B] = ctx.getImageData(Math.round((c.x! as number + u * large) * toile.width), Math.round(((c.cles?.y?.at(-1)?.v ?? c.y!) as number + v * haut) * toile.height), 1, 1).data;
          n++;
          if (contraste(c.couleur!, `rgb(${R},${V},${B})`) < 4.5) bas++;
        }
        assert.ok(bas / n < 0.05, `${nom} ${c.id} : ${bas} points sur ${n} sous 4,5`);
      }
    } finally {
      scene.liberer();
    }
  }
});

test('debout, aucun texte sous 2,3 % de la hauteur ; dans chaque format les détails restent dans leur carte', async () => {
  for (const format of ['short', 'youtube', 'carre']) {
    const nom = `carte-${format}`;
    await gabarit(nom, { type: 'annonce', contenu: contenu('annonce', { points: [1, 2, 3].map((i) => ({ titre: `Sous-titre tout ${i}`, detail: 'Les silences disparaissent sans effort' })) }), format });
    const p = lireProjet(nom);
    const { largeur: W, hauteur: H } = p.format;
    for (const i of [1, 2, 3]) {
      const carte = p.calques.find((c) => c.id === `point${i}_carte`) as { y: number; hauteur: number };
      const d = p.calques.find((c) => c.id === `point${i}_detail`) as CalqueTexte;
      const h = ajuster(d.texte, { taille: d.taille!, largeur: d.largeurMax!, hauteur: 1, lignes: 9, graisse: d.graisse! }, p.format).h;
      assert.ok((d.y as number) + h / 2 <= carte.y + carte.hauteur / 2 - 0.005, `${format} point ${i} déborde`);
    }
    if (H > W) for (const c of p.calques) if (c.type === 'texte') assert.ok((c.taille! * W) / H >= 0.023, `${c.id} trop petit`);
  }
});

test('icone : à la place du numéro (annonce) ou de l’image (classement)', async () => {
  const points = ['horloge', 'ampoule', 'coeur'].map((icone) => ({ titre: 'Un point', icone }));
  const r = await gabarit('ic-a', { type: 'annonce', contenu: contenu('annonce', { points }) });
  assert.deepEqual(r.conseils, []);
  const a = lireProjet('ic-a').calques.map((c) => c.id);
  assert.ok(a.includes('point1_icone') && !a.includes('point1_numero'));
  const elements = ['horloge', 'ampoule', 'coeur'].map((icone) => ({ titre: 'Un geste', icone }));
  for (const format of ['short', 'youtube', 'carre']) assert.deepEqual((await gabarit(`ic-c-${format}`, { type: 'classement', contenu: contenu('classement', { elements }), format })).conseils, []);
  const c = lireProjet('ic-c-short').calques.find((x) => x.id === 'rang1_icone') as unknown as { module: string; parametres: { nom: string } };
  assert.deepEqual([c.module, c.parametres.nom], ['rude:habillage/icone', 'horloge']);
  await assert.rejects(gabarit('ic-x', { type: 'annonce', contenu: contenu('annonce', { points: points.map((p) => ({ ...p, icone: 'licorne' })) }) }), /licorne/);
  await assert.rejects(gabarit('th-x', { type: 'citation', contenu: contenu('citation', { theme: 'disco' }) }), /disco/);
});

const sansVision = process.platform !== 'darwin' && 'Apple Vision absent';

test('diaporama : le titre évite le sujet de la première photo', { skip: sansVision }, async () => {
  for (const [nom, yeux] of [['sujet-bas', 1300], ['sujet-haut', 350]] as const) {
    const toile = createCanvas(1080, 1920), ctx = toile.getContext('2d');
    ctx.fillStyle = '#9ab';
    ctx.fillRect(0, 0, 1080, 1920);
    ctx.fillStyle = '#d21';
    ctx.beginPath();
    ctx.arc(540, yeux, 260, 0, 7);
    ctx.fill();
    writeFileSync(src(`${nom}.png`), toile.toBuffer('image/png'));
    await gabarit(nom, { type: 'diaporama', contenu: { titre: 'Une semaine à la mer', photos: [src(`${nom}.png`), src('bleu.png')] } });
    const titre = lireProjet(nom).calques.find((c) => c.id === 'titre') as CalqueTexte;
    const y = titre.y as number, sujet = yeux / 1920;
    assert.ok(Math.abs(y - sujet) > 0.2, `${nom} : titre à ${y}, sujet à ${sujet}`);
    assert.ok(y > 0.12 && y < 0.8);
  }
});

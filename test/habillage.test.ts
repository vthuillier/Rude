import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { conseiller } from '../src/controle/verifier.ts';
import { boiteHabillage } from '../src/rendu/habillage.ts';
import type { Projet } from '../src/noyau/types.ts';
import { createCanvas } from '@napi-rs/canvas';

const dossier = mkdtempSync(join(tmpdir(), 'rude-habillage-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { catalogue, ELEMENTS, preparerHabillage } = await import('../src/rendu/habillage.ts');
const { infographie } = await import('../src/rendu/infographie.ts');
const { colorer } = await import('../src/rendu/blocs.ts');
const { chargerPolices } = await import('../src/rendu/polices.ts');
const { creerProjet, ecrireProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { charger } = await import('../src/rendu/montage.ts');
const { Scene } = await import('../src/rendu/scene.ts');
const { verifier } = await import('../src/controle/verifier.ts');
chargerPolices();

creerProjet('essai', 'essai', 'short');
const image = (nom: string, couleur: string) => {
  const chemin = join(dossierDe('essai'), 'medias', nom);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=${couleur}:s=200x200`, '-frames:v', '1', chemin]);
  return `medias/${nom}`;
};
const ROUGE = image('rouge.png', 'red'), BLEU = image('bleu.png', 'blue');

const SON = { volume: 0.7, graves: 0.8, mediums: 0.6, aigus: 0.4, depuisTemps: 0.1, depuisAttaque: 0.1, tempo: 120 };
/** Les paramètres sans lesquels un élément n'a rien à montrer. */
const MINIMUM: Record<string, Record<string, unknown>> = {
  'avant-apres': { avant: ROUGE, apres: BLEU },
  generique: { lignes: [['Montage', 'Claude'], 'Musique'] },
};

const infos = (t: number, largeur: number, hauteur: number, duree = 6) => ({ t, p: t / duree, duree, largeur, hauteur, parametres: {}, son: SON });

async function habillage(nom: string, parametres: Record<string, unknown> = {}, largeur = 270, hauteur = 480) {
  const dessin = await preparerHabillage('essai', `rude:habillage/${nom}`, { ...MINIMUM[nom], ...parametres }, true);
  const toile = createCanvas(largeur, hauteur);
  const ctx = toile.getContext('2d');
  return async (t: number, duree = 6) => {
    ctx.reset();
    await dessin(ctx, infos(t, largeur, hauteur, duree));
    return Buffer.from(toile.data());
  };
}

/** Lignes et colonnes extrêmes des pixels nettement opaques (les ombres ne comptent pas). */
function etendue(pixels: Buffer, largeur: number) {
  let x0 = Infinity, x1 = -1, y0 = Infinity, y1 = -1, n = 0;
  for (let i = 3, k = 0; i < pixels.length; i += 4, k++) {
    if (pixels[i]! < 200) continue;
    const x = k % largeur, y = Math.floor(k / largeur);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    n++;
  }
  return { x0, x1, y0, y1, n };
}

test('chaque élément dessine, bouge, et une image ne dépend que de t', async () => {
  for (const nom of Object.keys(ELEMENTS)) {
    const vue = await habillage(nom);
    const temps = [0.2, 1.6, 4];
    const avant = [];
    for (const t of temps) avant.push(await vue(t));
    for (const i of [2, 0, 1]) assert.ok((await vue(temps[i]!)).equals(avant[i]!), `${nom} à ${temps[i]} : dépend de l'ordre`);
    assert.ok(avant[2]!.some((v, i) => i % 4 === 3 && v > 0), `${nom} : rien à 4 s`);
    assert.ok(!avant[0]!.equals(avant[2]!), `${nom} : immobile`);
  }
});

test('en vertical, les éléments placés restent dans la zone sûre, texte long compris', async () => {
  const long = 'Un intitulé particulièrement long, qui doit passer à la ligne sans jamais sortir du cadre';
  const cas: [string, Record<string, unknown>][] = [
    ['nom', { nom: long, fonction: long }], ['nom', { nom: long, style: 'carte' }], ['chapitre', { titre: long }], ['alerte', { titre: long, texte: long }],
    ['localisation', { lieu: long }], ['reseaux', { pseudo: '@un.pseudo.vraiment.tres.long.pour.voir' }], ['compteur', { a: 123456789, libelle: long }],
    ['citation', { texte: long, auteur: 'Quelqu’un' }], ['abonnement', {}], ['progression', {}], ['progression', { position: 'bas' }],
  ];
  for (const [nom, p] of cas) {
    const e = etendue(await (await habillage(nom, p))(4), 270);
    assert.ok(e.n > 50, `${nom} : presque rien`);
    assert.ok(e.x0 >= 0.03 * 270 && e.x1 <= 0.97 * 270, `${nom} : déborde en largeur ${JSON.stringify(e)}`);
    assert.ok(e.y0 >= 0.11 * 480 && e.y1 <= 0.81 * 480, `${nom} : hors de la zone sûre ${JSON.stringify(e)}`);
  }
});

test('entrée et sortie suivent la durée du calque', async () => {
  const vue = await habillage('nom');
  const plein = etendue(await vue(2), 270).n;
  assert.ok(etendue(await vue(0.02), 270).n < plein / 3, 'pas encore entré');
  assert.ok(etendue(await vue(5.98), 270).n < plein / 3, 'sorti');
  // La même fin, sur un calque plus long : le bandeau est encore là.
  assert.ok(etendue(await vue(5.98, 9), 270).n > plein * 0.9);
  // Le fond reste plein jusqu'au bout.
  assert.equal(etendue(await (await habillage('fond'))(5.99), 270).n, 270 * 480);
});

test('la progression suit le calque, le volet découvre la seconde image, le rebours compte', async () => {
  const barre = await habillage('progression', { accent: '#00ff00' }, 480, 270);
  const verts = async (t: number) => {
    const p = await barre(t);
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (p[i + 1]! > 200 && p[i]! < 80 && p[i + 3]! > 200) n++;
    return n;
  };
  const [a, b] = [await verts(1.5), await verts(4.5)];
  assert.ok(b > a * 2.4 && b < a * 3.6, `${a} puis ${b}`);

  const volet = await habillage('avant-apres', { libelleAvant: '', libelleApres: '' }, 480, 270);
  const rouges = async (t: number) => {
    const p = await volet(t);
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (p[i]! > 200 && p[i + 2]! < 80 && p[i + 3]! > 200) n++;
    return n;
  };
  assert.ok((await rouges(0.6)) > 5 * (await rouges(3.4)), 'le volet balaie vers « après »');

  const rebours = await habillage('rebours');
  assert.ok(!(await rebours(0.5)).equals(await rebours(1.5)));
});

test('nom, paramètre, type et choix inconnus sont refusés en disant quoi faire', async () => {
  const essai = (nom: string, p: Record<string, unknown>, motif: RegExp, ecoute = false) =>
    assert.rejects(preparerHabillage('essai', `rude:habillage/${nom}`, p, ecoute), (e: Error & { aide?: string }) => e.name === 'ErreurRude' && motif.test(`${e.message} ${e.aide ?? ''}`));
  await essai('bandeau', {}, /inconnu.*nom, titre/);
  await essai('nom', { prenom: 'a' }, /paramètre inconnu « prenom ».*fonction/);
  await essai('nom', { echelle: 'grand' }, /attend un nombre/);
  await essai('nom', { style: 'neon' }, /style inconnu.*bandeau/);
  await essai('spectre', {}, /"son"/);
  await essai('avant-apres', {}, /« avant » manque/);
  await essai('avant-apres', { avant: 'medias/absent.png', apres: BLEU }, /introuvable/);
  await assert.rejects((await preparerHabillage('essai', 'rude:habillage/generique', { lignes: [3] }))(createCanvas(10, 10).getContext('2d'), infos(1, 10, 10)) as Promise<void>, /liste/);
});

test('le catalogue donne chaque élément et ses valeurs par défaut, toutes acceptées', async () => {
  const c = catalogue();
  assert.equal(c.elements.length, Object.keys(ELEMENTS).length);
  for (const e of c.elements) {
    assert.ok(e.description);
    if (e.nom !== 'avant-apres') await preparerHabillage('essai', `rude:habillage/${e.nom}`, e.parametres, true);
  }
});

test('un projet pose les habillages sans écrire de module : verifier, rendu, et l’exemple', async () => {
  const exemple = JSON.parse(readFileSync(resolve(import.meta.dirname, '../exemples/habillage-projet.json'), 'utf8'));
  const p = creerProjet('pose', 'pose', 'short');
  ecrireProjet({ ...p, ...exemple, nom: 'pose', format: { largeur: 270, hauteur: 480, ips: 30 } });
  assert.equal((await verifier('pose')).ok, true);
  const scene = new Scene(await charger('pose'));
  const a = Buffer.from((await scene.image(75)).data()), b = Buffer.from((await scene.image(240)).data());
  assert.ok(!a.equals(b));
  scene.liberer();
  ecrireProjet({ ...p, calques: [{ id: 'x', type: 'code', module: 'rude:habillage/nom', debut: 0, duree: 2, parametres: { prenom: 'a' } }] });
  await assert.rejects(verifier('pose'), /paramètre inconnu/);
  await assert.rejects(charger('pose'), /paramètre inconnu/);
});

test('textes très longs en vertical : abonnement, citation et fin restent dans le cadre', async () => {
  const phrase = { texte: 'Abonne-toi pour ne rien rater', apres: 'Merci, à très vite !' };
  const colle = 'Anticonstitutionnellement'.repeat(5);
  const bords = async (nom: string, p: Record<string, unknown>, t: number, haut: number, bas: number) => {
    const e = etendue(await (await habillage(nom, p, 1080, 1920))(t), 1080);
    assert.ok(e.n > 500 && e.x0 >= 30 && e.x1 <= 1050 && e.y0 >= haut * 1920 && e.y1 <= bas * 1920, `${nom} à ${t} s : ${JSON.stringify(e)}`);
  };
  for (const t of [1.5, 4.5]) {
    await bords('abonnement', phrase, t, 0.12, 0.81);
    await bords('abonnement', { texte: colle, apres: colle }, t, 0.12, 0.81);
    await bords('abonnement', { echelle: 1.5 }, t, 0.12, 0.81);
  }
  await bords('citation', { texte: colle.repeat(3), auteur: colle, role: colle }, 4, 0.11, 0.81);
  await bords('citation', { texte: 'Une phrase qui se répète encore et toujours. '.repeat(16), auteur: 'Moi' }, 4, 0.11, 0.81);
  // Le fond de « fin » couvre tout : on mesure les pixels clairs, ceux du texte et des boutons.
  const p = await (await habillage('fin', { titre: colle, abonner: colle, videos: [colle, colle] }, 1080, 1920))(4);
  for (let i = 0; i < p.length; i += 4) {
    if (p[i]! < 225 || p[i + 1]! < 225 || p[i + 2]! < 225) continue;
    const x = (i / 4) % 1080, y = Math.floor(i / 4 / 1080);
    assert.ok(x >= 30 && x <= 1050 && y >= 0.11 * 1920 && y <= 0.81 * 1920, `fin : texte en ${x}, ${y}`);
  }
});

test('`echelle` grossit le contenu des éléments plein cadre, pas leur fond', async () => {
  const cas: [string, Record<string, unknown>][] = [['titre', {}], ['titre', { style: 'contour' }], ['spectre', {}], ['spectre', { style: 'cercle' }], ['generique', { lignes: ['Musique'] }], ['fin', {}]];
  for (const [nom, p] of cas) {
    const t = nom === 'generique' ? 3 : 4;
    const [un, petit] = [await (await habillage(nom, p))(t), await (await habillage(nom, { ...p, echelle: 0.5 }))(t)];
    assert.ok(!un.equals(petit), `${nom} : echelle ignorée`);
    // Le coin appartient au fond (ou reste transparent) : il ne change pas.
    assert.deepEqual([...petit.subarray(0, 4)], [...un.subarray(0, 4)], `${nom} : le fond a bougé`);
  }
  const blanc = async (echelle: number) => etendue(await (await habillage('titre', { style: 'contour', echelle }))(4), 270).n;
  assert.ok((await blanc(0.5)) < 0.45 * (await blanc(1)));
});

test('une police inconnue ou une couleur invalide est refusée avant le rendu', async () => {
  const essai = (nom: string, p: Record<string, unknown>, motif: RegExp) =>
    assert.rejects(preparerHabillage('essai', `rude:habillage/${nom}`, p, true), (e: Error & { aide?: string }) => e.name === 'ErreurRude' && motif.test(`${e.message} ${e.aide ?? ''}`));
  await essai('nom', { police: 'Policequinexistepas' }, /police inconnue.*Poppins.*Anton/);
  await essai('nom', { accent: 'orangé' }, /« accent » : couleur invalide/);
  await essai('titre', { couleur: '#zz0000' }, /« couleur »/);
  await essai('fin', { fond2: 'bleu nuit' }, /« fond2 »/);
  await essai('progression', { fond: 'x' }, /« fond »/);
  await essai('fond', { couleurs: ['#000', 'rouge'] }, /« couleurs ».*rouge/);
  await essai('fond', { couleurs: [3] }, /couleur invalide 3/);
  for (const couleur of ['red', '#abc', 'rgba(1,2,3,0.5)', 'hsl(10,50%,50%)', 'transparent', '#000001']) {
    await (await habillage('titre', { accent: couleur, police: 'Anton' }))(1);
  }
});

// ── Blocs de l'infographie ──────────────────────────────────────────────────

// Comme un module du projet : les images sont relatives à son dossier.
const url = pathToFileURL(join(dossierDe('essai'), 'module.mjs')).href;

async function bloc(element: Record<string, unknown>, largeur = 960, hauteur = 540) {
  const scene = infographie(url, { fond: false, elements: [{ entree: 'aucune', ...element } as unknown as { type: string }] });
  const toile = createCanvas(largeur, hauteur);
  const ctx = toile.getContext('2d');
  return async (t: number) => {
    ctx.reset();
    await scene(ctx, infos(t, largeur, hauteur));
    return Buffer.from(toile.data());
  };
}
const oranges = (p: Buffer) => {
  let n = 0;
  for (let i = 0; i < p.length; i += 4) if (p[i]! > 220 && p[i + 1]! > 60 && p[i + 1]! < 190 && p[i + 2]! < 100 && p[i + 3]! > 200) n++;
  return n;
};

test('les graphiques se dessinent seuls, et `avancement` les règle quand on l’anime', async () => {
  for (const e of [
    { type: 'barres', valeurs: [1, 2, 4] }, { type: 'courbe', valeurs: [1, 5, 9] }, { type: 'anneau', valeur: 0.8 },
    { type: 'chronologie', etapes: ['a', 'b', 'c'] },
  ]) {
    const vue = await bloc(e);
    const debut = oranges(await vue(0.3)), fin = oranges(await vue(5));
    assert.ok(fin > debut * 1.5 && fin > 200, `${e.type} : ${debut} puis ${fin}`);
    const fige = await bloc({ ...e, avancement: 0, etats: [{ t: 2, duree: 0.5, avancement: 1 }] });
    assert.ok((await fige(1.5)).equals(await fige(0.5)), `${e.type} : avance sans qu’on le demande`);
    assert.ok(oranges(await fige(5)) === fin, `${e.type} : à la fin, comme le dessin spontané`);
  }
  // La barre mise en avant est la seule en couleur.
  const toutes = oranges(await (await bloc({ type: 'barres', valeurs: [4, 4] }))(5));
  const une = oranges(await (await bloc({ type: 'barres', valeurs: [4, 4], enAvant: 2 }))(5));
  assert.ok(une > toutes * 0.4 && une < toutes * 0.6, `${une} / ${toutes}`);
});

test('coloration : commentaires, chaînes, mots-clés, sans perdre un caractère', () => {
  for (const [langage, code] of [['js', "const a = 'x'; // fin\n/* b\nc */ f(2)"], ['python', 'def f():\n  return """a\nb"""  # c'], ['shell', 'ls -la | grep "a"'], ['json', '{"a": "b", "c": 1}']] as const) {
    const lignes = colorer(code, langage);
    assert.equal(lignes.map((l) => l.map((j) => j.s).join('')).join('\n'), code, langage);
    assert.ok(new Set(lignes.flat().map((j) => j.c)).size >= 3, langage);
  }
  const teinte = (code: string, mot: string) => colorer(code, 'js')[0]!.find((j) => j.s === mot)!.c;
  assert.notEqual(teinte('const a', 'const'), teinte('const a', 'a'));
  const json = colorer('{"a": "b"}', 'json')[0]!;
  assert.notEqual(json.find((j) => j.s === '"a"')!.c, json.find((j) => j.s === '"b"')!.c);
});

test('code, terminal, conversation, tableau, liste : le contenu arrive dans le temps et rien n’attend à vide', async () => {
  const pleins = (p: Buffer) => etendue(p, 960);
  for (const e of [
    { type: 'code', code: 'a\nb\nc\nd\ne\nf\ng\nh', frappe: 4 },
    { type: 'terminal', lignes: ['$ ls', 'a', 'b', 'c', 'd', 'e', 'f', 'g'], frappe: 2 },
    { type: 'tableau', colonnes: ['', 'x'], lignes: [['a', true], ['b', false], ['c', 'd'], ['e', 1]] },
  ]) {
    const vue = await bloc(e);
    const debut = pleins(await vue(0.3)), fin = pleins(await vue(5.5));
    assert.ok(fin.y1 > debut.y1 + 40, `${e.type} : la fenêtre grandit (${debut.y1} puis ${fin.y1})`);
    assert.ok(Math.abs(fin.y0 - debut.y0) <= 2, `${e.type} : ancrée en haut`);
  }
  for (const e of [
    { type: 'bulles', messages: [{ texte: 'Salut', cote: 'droite' }, { texte: 'Bonjour' }] },
    { type: 'liste', items: ['un', 'deux', 'trois'] },
    { type: 'citation', texte: 'Une phrase assez longue pour tenir sur plusieurs lignes à l’écran.', auteur: 'Moi' },
  ]) {
    const vue = await bloc(e);
    const debut = pleins(await vue(0.35)).n, fin = pleins(await vue(5.5)).n;
    assert.ok(fin > debut * 1.3 && debut >= 0, `${e.type} : ${debut} puis ${fin}`);
  }
  // `temps` cale chaque ligne.
  const cale = await bloc({ type: 'liste', items: ['un', 'deux'], temps: [1, 4] });
  assert.equal(pleins(await cale(0.9)).n, 0);
  assert.ok(pleins(await cale(5)).n > pleins(await cale(3.9)).n * 1.4);
});

test('les appareils rognent leurs enfants à l’écran et montrent leur image', async () => {
  for (const type of ['telephone', 'navigateur']) {
    const taille = type === 'telephone' ? { h: 500 } : { l: 500, h: 400 };
    const vue = await bloc({ type, ...taille, source: ROUGE, enfants: [{ type: 'carte', l: 3000, h: 100, style: 'claire' }] });
    const p = await vue(1);
    const pixel = (x: number, y: number) => [...p.subarray((y * 960 + x) * 4, (y * 960 + x) * 4 + 4)];
    assert.ok(pixel(480, 330)[0]! > 200 && pixel(480, 330)[2]! < 60, `${type} : image à l’écran`);
    // La carte, bien plus large que l'appareil, s'arrête au bord de l'écran.
    assert.ok(pixel(480, 270)[2]! > 200, `${type} : enfant à l’écran`);
    assert.ok(pixel(60, 270)[3]! < 30, `${type} : enfant rogné`);
  }
});

test('un bloc mal décrit est refusé à la construction', () => {
  const essai = (e: Record<string, unknown>, motif: RegExp) => assert.throws(() => infographie(url, { elements: [e as { type: string }] }), motif);
  essai({ type: 'barres' }, /« valeurs »/);
  essai({ type: 'barres', valeurs: [1], couleurs: [] }, /clé inconnue « couleurs »/);
  essai({ type: 'courbe', valeurs: [1] }, /au moins deux/);
  essai({ type: 'anneau' }, /« valeur »/);
  essai({ type: 'code', code: 'a', langage: 'cobol' }, /langage inconnu/);
  essai({ type: 'bulles', messages: [{ texte: 'a', cote: 'haut' }] }, /« messages »/);
  essai({ type: 'tableau', colonnes: ['a', 'b'], lignes: [['x']] }, /2 cases/);
  essai({ type: 'chronologie', etapes: ['a'] }, /au moins deux/);
  essai({ type: 'liste', items: ['a'], etats: [{ t: 1, avancement: 1 }] }, /clé inconnue « avancement »/);
});

test('l’exemple des blocs se rend depuis un projet hors du dépôt', async () => {
  const p = creerProjet('blocs', 'blocs', 'short');
  copyFileSync(resolve(import.meta.dirname, '../exemples/habillage-blocs.mjs'), join(dossierDe('blocs'), 'habillage-blocs.mjs'));
  ecrireProjet({ ...p, format: { largeur: 270, hauteur: 480, ips: 30 }, calques: [{ id: 'c', type: 'code', module: 'habillage-blocs.mjs', debut: 0, duree: 16 }] });
  const scene = new Scene(await charger('blocs'));
  const vues = [];
  for (const n of [75, 195, 330, 450]) vues.push(Buffer.from((await scene.image(n)).data()));
  assert.equal(new Set(vues.map((v) => v.toString('base64'))).size, 4);
  scene.liberer();
});

test('depart « pose » : en place dès la première image, sortie inchangée ; « anime » reste le défaut', async () => {
  for (const [nom, params] of [['titre', { style: 'contour' }], ['titre', { style: 'plein' }], ['nom', {}], ['localisation', {}], ['reseaux', {}], ['citation', {}], ['fleche', { texte: 'Ici' }]] as const) {
    const anime = await habillage(nom, params), pose = await habillage(nom, { ...params, depart: 'pose' }), defaut = await habillage(nom, { ...params, depart: 'anime' });
    assert.ok(etendue(await pose(0), 1080), `${nom} : vide à l'image 0`);
    assert.ok((await anime(0)).equals(await defaut(0)), nom);
    assert.ok((await anime(5.8)).equals(await pose(5.8)), `${nom} : sortie changée`);
  }
});

test('boiteHabillage : le rectangle annoncé contient ce qui est dessiné', async () => {
  const zones: [string, Record<string, unknown>][] = [['nom', {}], ['nom', { style: 'carte', y: 0.3 }], ['chapitre', {}], ['compteur', { libelle: 'vues' }], ['abonnement', {}], ['reseaux', {}], ['localisation', {}], ['alerte', { texte: 'Détail' }], ['citation', {}], ['rebours', {}], ['progression', {}], ['titre', { style: 'contour', surtitre: 'Neuf', echelle: 1.25 }]];
  for (const [l, h] of [[1080, 1920], [1920, 1080]] as [number, number][]) {
    for (const [nom, params] of zones) {
      const b = boiteHabillage(`rude:habillage/${nom}`, params, { largeur: l, hauteur: h })!;
      const dessine = await (await habillage(nom, { ...params, depart: 'pose' }, l, h))(nom === 'progression' ? 3 : 4.5);
      // Les traits opaques seulement : l'ombre portée dépasse.
      let g = l, d = 0, haut = h, bas = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < l; x++) if (dessine[(y * l + x) * 4 + 3]! > 200) { g = Math.min(g, x); d = Math.max(d, x); haut = Math.min(haut, y); bas = Math.max(bas, y); }
      const marge = 0.015;
      assert.ok(g / l >= b.g - marge && d / l <= b.d + marge && haut / h >= b.haut - marge && bas / h <= b.bas + marge, `${nom} ${l}x${h} : ${[g / l, d / l, haut / h, bas / h].map((v) => v.toFixed(3))} hors de ${JSON.stringify(b)}`);
    }
  }
  for (const nom of ['fond', 'fin', 'generique', 'fleche', 'titre']) assert.equal(boiteHabillage(nom, {}, { largeur: 1080, hauteur: 1920 }), null, nom);
});

test('verifier signale les habillages qui se chevauchent, et se tait quand ils sont séparés', async () => {
  const bloc = (id: string, module: string, parametres = {}) => ({ id, type: 'code' as const, debut: 0, duree: 4, module: `rude:habillage/${module}`, parametres });
  const conseils = async (calques: unknown[]) => (await conseiller('essai', { version: 1, nom: 'essai', titre: 'e', langue: 'fr', format: { largeur: 1080, hauteur: 1920, ips: 30 }, calques, sons: [] } as unknown as Projet)).filter((c) => /chevauchent/.test(c));
  assert.equal((await conseils([bloc('a', 'nom'), bloc('b', 'reseaux')])).length, 1);
  assert.equal((await conseils([bloc('a', 'nom'), bloc('b', 'chapitre')])).length, 0);
  assert.equal((await conseils([bloc('a', 'compteur'), { id: 't', type: 'texte', debut: 0, duree: 4, texte: 'Au milieu', y: 0.46 }])).length, 1);
  assert.equal((await conseils([bloc('a', 'compteur'), bloc('f', 'fond'), { id: 't', type: 'texte', debut: 0, duree: 4, texte: 'Au milieu', y: 0.46 }])).length, 0);
});

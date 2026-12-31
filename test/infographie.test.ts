import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';

const dossier = mkdtempSync(join(tmpdir(), 'rude-infographie-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { cascade, infographie, quand, suivre } = await import('../src/rendu/infographie.ts');
const { chargerPolices } = await import('../src/rendu/polices.ts');
const { creerProjet, ecrireProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { charger } = await import('../src/rendu/montage.ts');
const { Scene } = await import('../src/rendu/scene.ts');
chargerPolices();

type Options = Parameters<typeof infographie>[1];
const url = pathToFileURL(join(dossier, 'module.mjs')).href;
const infos = (t: number, largeur = 1920, hauteur = 1080) => ({ t, p: 0, duree: 8, largeur, hauteur, parametres: {} });

/** Une image à la seconde t ; rend le lecteur d'un pixel. */
async function dessine(options: Options, t: number, largeur = 1920, hauteur = 1080) {
  const toile = createCanvas(largeur, hauteur);
  const ctx = toile.getContext('2d');
  await infographie(url, options)(ctx, infos(t, largeur, hauteur));
  return (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
}

/** La matrice reçue par un dessin libre : position et échelle à l'écran de son origine. */
async function repere(options: Omit<Options, 'elements'>, element: Record<string, unknown>, t: number, largeur = 1920, hauteur = 1080) {
  let m: ReturnType<SKRSContext2D['getTransform']> | undefined;
  await dessine({ ...options, elements: [{ entree: 'aucune', ...element, type: 'dessin', dessiner: (ctx: SKRSContext2D) => { m = ctx.getTransform(); } }] }, t, largeur, hauteur);
  return m && { x: m.e, y: m.f, s: Math.hypot(m.a, m.b) };
}

const proche = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-3, `${a} ≠ ${b}`);

test('la caméra place un élément à (p - caméra) × s, avec s = 1 / (1/zoom + profondeur)', async () => {
  const camera = [{ t: 0, x: 100, y: -50, zoom: 2, duree: 0 }];
  for (const profondeur of [0, 1, -0.3]) {
    const s = 1 / (0.5 + profondeur);
    const r = (await repere({ camera }, { x: 400, y: 100, profondeur }, 1))!;
    proche(r.x, 960 + 300 * s);
    proche(r.y, 540 + 150 * s);
    proche(r.s, s);
  }
  // Les unités suivent le petit côté : moitié moins de pixels en brouillon.
  const brouillon = (await repere({ camera }, { x: 400, y: 100 }, 1, 960, 540))!;
  proche(brouillon.x, 480 + 300);
  proche(brouillon.s, 1);
  // Derrière la caméra : rien.
  assert.equal(await repere({ camera }, { profondeur: -0.47 }, 1), undefined);
  // Avant sa clé, la caméra est au repos ; à mi-course, à mi-chemin, le zoom en proportion.
  const trajet = { camera: [{ t: 1, x: 200, zoom: 4, duree: 2 }] };
  proche((await repere(trajet, {}, 0.5))!.x, 960);
  const milieu = (await repere(trajet, {}, 2))!;
  proche(milieu.s, 2);
  proche(milieu.x, 960 - 100 * 2);
});

test('des états qui se chevauchent restent continus et finissent sur la dernière valeur', () => {
  const etats = [{ t: 1, duree: 1, x: 100 }, { t: 1.5, duree: 1, x: -40 }, { t: 1.7, duree: 0.4, x: 10, opacite: 0.5 }];
  const a = (t: number) => suivre({ x: 0, opacite: 1 }, etats, t);
  for (let t = 0.9; t < 2.6; t += 0.001) {
    assert.ok(Math.abs(a(t + 0.001).x - a(t).x) < 1.5, `saut de x à ${t.toFixed(3)}`);
  }
  assert.deepEqual(a(0.5), { x: 0, opacite: 1 });
  assert.deepEqual(a(3), { x: -40 + (10 - -40), opacite: 0.5 });
});

test('l’opacité d’une carte vaut pour l’ensemble, enfants compris', async () => {
  const carte = (x: number) => ({ type: 'carte', x, l: 400, h: 200, style: 'claire' });
  const lire = await dessine({
    fond: false, theme: { carteClaire: '#ff0000' },
    elements: [{ type: 'groupe', opacite: 0.5, entree: 'aucune', enfants: [carte(-100), carte(100)] }],
  }, 1);
  // Au milieu, les deux cartes se recouvrent : la même opacité qu'à un endroit où il n'y en a qu'une.
  // Assez à gauche pour échapper à l'ombre de la seconde carte.
  const seul = lire(960 - 250, 540), double = lire(960, 540);
  assert.deepEqual(double, seul);
  assert.ok(Math.abs(seul[3]! - 128) <= 1, `alpha ${seul[3]}`);
});

test('une image ne dépend que de t, quel que soit l’ordre des appels', async () => {
  const toile = createCanvas(480, 270);
  const ctx = toile.getContext('2d');
  const scene = infographie(url, {
    derive: true, camera: [{ t: 0.5, zoom: 1.4 }],
    elements: cascade([0, 1, 2].map((i) => ({ type: 'carte', x: (i - 1) * 400, flotte: true, enfants: [{ type: 'texte', texte: `Carte ${i}`, frappe: 6 }] })), { debut: 0.1, pas: 0.3 }),
  });
  const image = async (t: number) => {
    ctx.reset();
    await scene(ctx, infos(t, 480, 270));
    return Buffer.from(toile.data());
  };
  const temps = [0.15, 0.6, 1.2, 3];
  const avant = [];
  for (const t of temps) avant.push(await image(t));
  for (const i of [2, 0, 3, 1]) assert.ok((await image(temps[i]!)).equals(avant[i]!), `t=${temps[i]}`);
  assert.ok(!avant[1]!.equals(avant[2]!), 'l’animation avance');
});

test('`quand` trouve un mot ou une suite de mots, sans casse, accents ni ponctuation', () => {
  const mots = ['Voilà', 'l’IA,', 'elle', 'écrit.', 'L\'', 'IA', 'relit', 'aujourd’hui'].map((texte, i) => ({ texte, debut: i + 0.5, fin: i + 1 }));
  writeFileSync(join(dossier, 'voix.json'), JSON.stringify({ mots }));
  writeFileSync(join(dossier, 'st.json'), JSON.stringify({ langue: 'fr', segments: [{ mots: mots.slice(0, 4) }, { mots: mots.slice(4) }] }));
  for (const fichier of ['voix.json', 'st.json']) {
    const mot = quand(url, fichier);
    assert.equal(mot('voila'), 0.5);
    assert.equal(mot('L’IA'), 1.5);
    assert.equal(mot("l'ia", { n: 2 }), 4.5);
    assert.equal(mot('l’IA', { apres: 2 }), 4.5);
    assert.equal(mot('ECRIT', { decalage: -0.2 }), 3.3);
    assert.equal(mot('elle écrit l’ia'), 2.5);
    assert.equal(mot('Aujourd’hui !'), 7.5);
  }
  assert.equal(quand(url, 'voix.json', { origine: 4 })('ia'), 1.5);
  assert.throws(() => quand(url, 'voix.json')('écrite'), (e: Error & { aide: string }) => e.name === 'ErreurRude' && /écrite/.test(e.message) && /écrit\./.test(e.aide));
  assert.throws(() => quand(url, 'voix.json')('ia', { n: 3 }), /dit 2 fois/);
  assert.throws(() => quand(url, 'absent.json'), /illisible/);
});

test('une clé ou un type inconnu est refusé dès la construction ; une image absente nomme l’élément', async () => {
  const essai = (options: unknown, motif: RegExp) => assert.throws(() => infographie(url, options as Options), motif);
  essai({ elements: [{ type: 'cartes' }] }, /type inconnu « cartes »/);
  essai({ elements: [{ type: 'carte', largeur: 3 }] }, /clé inconnue « largeur »/);
  essai({ elements: [{ type: 'carte', enfants: [{ type: 'texte', texte: 'a', titre: 'b' }] }] }, /clé inconnue « titre »/);
  essai({ elements: [{ type: 'carte', etats: [{ t: 1, valeur: 2 }] }] }, /clé inconnue « valeur »/);
  essai({ elements: [], camera: [{ t: 1, z: 2 }] }, /clé de caméra 1 : clé inconnue « z »/);
  essai({ elements: [], cameras: [] }, /clé inconnue « cameras »/);
  essai({ elements: [{ type: 'texte', texte: 'a', entree: 'surgit' }] }, /entrée inconnue/);
  essai({ elements: [{ type: 'carte', x: '3' }] }, /doit être un nombre/);
  await assert.rejects(dessine({ elements: [{ type: 'icone', id: 'idee', source: 'absent.png' }] }, 0), /élément « idee » : image introuvable/);
});

test('l’exemple se rend en 16:9 et en 9:16 depuis un projet hors du dépôt', async () => {
  for (const [nom, largeur, hauteur] of [['large', 320, 180], ['haut', 180, 320]] as const) {
    const p = creerProjet(nom, nom, 'short');
    copyFileSync(resolve(import.meta.dirname, '../exemples/infographie.mjs'), join(dossierDe(nom), 'infographie.mjs'));
    ecrireProjet({ ...p, format: { largeur, hauteur, ips: 30 }, calques: [{ id: 'c', type: 'code', module: 'infographie.mjs', debut: 0, duree: 8 }] });
    const scene = new Scene(await charger(nom));
    const vues = [];
    for (const n of [48, 108, 192]) vues.push(Buffer.from((await scene.image(n)).data()));
    assert.ok(!vues[0]!.equals(vues[1]!) && !vues[1]!.equals(vues[2]!), nom);
    // La fenêtre claire de la fin est au centre du cadre.
    assert.ok(vues[2]![((hauteur / 2) * largeur + largeur / 2) * 4]! > 200, `${nom} : fenêtre`);
    scene.liberer();
  }
});

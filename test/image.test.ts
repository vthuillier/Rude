import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Calque, CalqueForme, CalqueImage, CalqueTexte, Effet, Effets, Projet } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-image-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, ecrireProjet } = await import('../src/noyau/projet.ts');
const { ffmpeg } = await import('../src/noyau/processus.ts');
const { erreursDe } = await import('../src/noyau/validation.ts');
const { charger } = await import('../src/rendu/montage.ts');
const { Scene } = await import('../src/rendu/scene.ts');
const { rendre } = await import('../src/rendu/index.ts');
const { lancer } = await import('../src/noyau/processus.ts');
const { hasard, tremblement } = await import('../src/rendu/animation.ts');
const { appliquerLut, creerLut, lutRapide } = await import('../src/rendu/etalonnage.ts');

const L = 270, H = 480;
const medias = join(dossier, 'medias-communs');
const media = (n: string) => join(medias, n);

before(async () => {
  mkdirSync(medias);
  // Quatre quarts : rouge, vert en haut ; bleu, blanc en bas.
  const quarts = ['red', 'lime', 'blue', 'white'].flatMap((c) => ['-f', 'lavfi', '-i', `color=${c}:s=160x90:r=30:d=1`]);
  const empiler = '[0][1]hstack[h];[2][3]hstack[b];[h][b]vstack';
  await Promise.all([
    ffmpeg([...quarts, '-filter_complex', empiler, '-frames:v', '1', media('quarts.png')]),
    ffmpeg([...quarts, '-filter_complex', `${empiler},scale=out_color_matrix=bt709,format=yuv420p[v]`, '-map', '[v]', '-colorspace', 'bt709', '-c:v', 'libx264', '-crf', '8', media('quarts.mp4')]),
    // Masque : blanc à gauche, noir à droite, sans transparence.
    ffmpeg(['-f', 'lavfi', '-i', 'color=black:s=100x100', '-vf', 'drawbox=x=0:y=0:w=50:h=100:color=white:t=fill', '-frames:v', '1', media('masque.png')]),
    // Un disque opaque sur fond transparent.
    ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=100x100', '-vf', "format=rgba,geq=r=255:g=0:b=0:a='if(lte(hypot(X-50,Y-50),40),255,0)'", '-frames:v', '1', media('disque.png')]),
  ]);
});

let numero = 0;
async function scene(calques: Calque[], reste: Partial<Projet> = {}) {
  const nom = `i${numero++}`;
  const p = creerProjet(nom, nom, 'short');
  ecrireProjet({ ...p, format: { largeur: L, hauteur: H, ips: 30 }, fond: '#000000', calques, sons: [], ...reste });
  return new Scene(await charger(nom));
}

/** Image n : pixels bruts et couleur en fractions du cadre. */
async function image(s: InstanceType<typeof Scene> | Promise<InstanceType<typeof Scene>>, n = 30) {
  const toile = await (await s).image(n);
  const brut = Buffer.from(toile.getContext('2d').getImageData(0, 0, L, H).data);
  const en = (x: number, y: number) => Array.from(brut.subarray(4 * (Math.floor(y * (H - 1)) * L + Math.floor(x * (L - 1)))).subarray(0, 3));
  /** Nombre de pixels qui répondent au critère, dans un rectangle en fractions. */
  const compter = (critere: (r: number, g: number, b: number) => boolean, x0 = 0, y0 = 0, x1 = 1, y1 = 1) => {
    let n = 0;
    for (let y = Math.floor(y0 * H); y < y1 * H; y++) for (let x = Math.floor(x0 * L); x < x1 * L; x++) {
      const i = 4 * (y * L + x);
      if (critere(brut[i]!, brut[i + 1]!, brut[i + 2]!)) n++;
    }
    return n;
  };
  return { brut, en, compter };
}

const clair = (r: number, g: number, b: number) => r + g + b > 600;
const allume = (r: number, g: number, b: number) => r + g + b > 30;
const proche = (vu: number[], voulu: number[], ecart = 16) => assert.ok(vu.every((v, i) => Math.abs(v - voulu[i]!) <= ecart), `couleur ${vu} au lieu de ${voulu}`);
const ROUGE = [255, 0, 0], VERT = [0, 255, 0], BLEU = [0, 0, 255], BLANC = [255, 255, 255], NOIR = [0, 0, 0];

const base = { debut: 0, duree: 4 };
const blanc = (reste: Partial<CalqueForme> = {}): CalqueForme => ({ ...base, id: 'b', type: 'forme', forme: 'rectangle', largeur: 1, hauteur: 1, couleur: '#ffffff', ...reste });
const quarts = (reste: Partial<CalqueImage> = {}): CalqueImage => ({ ...base, id: 'q', type: 'image', source: media('quarts.png'), ...reste });
const texte = (reste: Partial<CalqueTexte> = {}): CalqueTexte => ({ ...base, id: 't', type: 'texte', texte: 'UN DEUX TROIS', taille: 0.12, largeurMax: 1, ...reste });

const passage = (effet: Effet) => blanc({ largeur: 0.6, hauteur: 0.4, entree: { effet, duree: 2, courbe: 'lineaire' }, sortie: { effet, duree: 2, courbe: 'lineaire' } });

test('passages : chacun part de rien, arrive en place et se joue pareil à chaque lecture', async () => {
  const enPlace = await image(scene([blanc({ largeur: 0.6, hauteur: 0.4 })]), 60);
  for (const effet of ['iris', 'volets', 'zoom-flou', 'rotation', 'glitch', 'file-gauche', 'file-droite'] as const) {
    const s = await scene([passage(effet)]);
    const [debut, milieu, fin] = [await image(s, 0), await image(s, 30), await image(s, 60)];
    assert.ok(debut.compter(clair) < 200, `${effet} : visible dès le début`);
    assert.ok(!milieu.brut.equals(enPlace.brut), `${effet} : rien ne se passe`);
    assert.ok(milieu.compter(allume) > 500, `${effet} : rien à mi-course`);
    assert.ok(fin.brut.equals(enPlace.brut), `${effet} : n'arrive pas en place`);
    assert.ok(milieu.brut.equals((await image(s, 30)).brut), `${effet} : change d'une lecture à l'autre`);
  }
});

test('passages : formes de l’iris, des volets, du filé et du glitch', async () => {
  const iris = await image(scene([passage('iris')]), 15);
  proche(iris.en(0.5, 0.5), BLANC);
  proche(iris.en(0.22, 0.31), NOIR);
  const volets = await image(scene([passage('volets')]), 30);
  // Huit bandes à moitié ouvertes : seize changements sur une ligne.
  let changements = 0;
  for (let x = 1; x < L; x++) if (volets.brut[4 * (240 * L + x)]! > 128 !== volets.brut[4 * (240 * L + x - 1)]! > 128) changements++;
  assert.equal(changements, 16);
  // Le filé étale le bord : des gris apparaissent le long du mouvement. « file-gauche » arrive par la droite.
  const file = await image(scene([blanc({ largeur: 0.6, hauteur: 0.4, entree: { effet: 'file-gauche', duree: 0.5, courbe: 'lineaire' } })]), 6);
  assert.ok(file.compter((r) => r > 40 && r < 215, 0, 0.49, 1, 0.51) > 40, 'pas de traînée');
  assert.ok(file.compter(clair, 0.6, 0.4, 1, 0.6) > file.compter(clair, 0, 0.4, 0.4, 0.6), 'mauvais sens');
  // Le rouge et le bleu s'écartent sur les bords.
  const glitch = await image(scene([passage('glitch')]), 18);
  assert.ok(glitch.compter((r, _g, b) => Math.abs(r - b) > 60) > 100, 'couleurs non séparées');
});

test('secousse : lisse, bornée, et sans bord vide sur un calque plein cadre ou sur tout le cadre', async () => {
  for (let i = 0; i < 200; i++) {
    const a = tremblement(i / 100, 0.02), b = tremblement((i + 1) / 100, 0.02);
    assert.ok(Math.abs(a.x) <= 0.02 && Math.abs(a.y) <= 0.02);
    assert.ok(Math.abs(a.x - b.x) < 0.008, 'saut entre deux instants voisins');
  }
  const petit = await scene([blanc({ largeur: 0.2, hauteur: 0.1, secousse: { force: 0.05, amorti: 3 } })]);
  const repos = await image(scene([blanc({ largeur: 0.2, hauteur: 0.1 })]));
  assert.ok(!(await image(petit, 3)).brut.equals(repos.brut), 'ne tremble pas');
  assert.ok((await image(petit, 115)).brut.equals((await image(petit, 115)).brut));
  for (const s of [scene([blanc({ secousse: { force: 0.05 } })]), scene([blanc()], { effets: { secousse: { force: 0.05 } } })]) {
    const une = await s;
    for (const n of [3, 10, 17, 40]) assert.equal((await image(une, n)).compter(allume), L * H, `bord vide à l'image ${n}`);
  }
  const s = await scene([quarts()], { effets: { secousse: { force: [{ t: 0, v: 0.05 }, { t: 1, v: 0 }] } } });
  const sans = await scene([quarts()]);
  assert.ok(!(await image(s, 6)).brut.equals((await image(sans, 6)).brut));
  assert.ok((await image(s, 45)).brut.equals((await image(sans, 45)).brut), 'la secousse éteinte doit laisser l’image intacte');
});

test('miroir et rognage, sur une image comme sur une vidéo', async () => {
  for (const [type, source] of [['image', 'quarts.png'], ['video', 'quarts.mp4']] as const) {
    const calque = (reste: object) => scene([{ ...base, id: 'q', type, source: media(source), largeur: 1, hauteur: 0.4, ...reste } as Calque]);
    const miroir = await image(calque({ miroir: true }));
    proche(miroir.en(0.25, 0.4), VERT, 40);
    proche(miroir.en(0.75, 0.4), ROUGE, 40);
    // Moitié droite gardée : vert en haut, blanc en bas, sur toute la largeur.
    const cadres = type === 'video' ? [{ rogner: { gauche: 0.5 }, cadre: [{ t: 0, zoom: 1, x: 0.5, y: 0.5 }] }] : [];
    for (const reste of [{ rogner: { gauche: 0.5 } }, { rogner: { gauche: 0.5 }, cadrage: 'contenir' }, ...cadres]) {
      const r = await image(calque(reste));
      proche(r.en(0.4, 0.44), VERT, 40);
      proche(r.en(0.6, 0.56), BLANC, 40);
      assert.equal(r.compter((rouge, v) => rouge > 150 && v < 100), 0, `${type} ${JSON.stringify(reste)} : le rouge rogné reste visible`);
    }
  }
});

test('fondFlou : la vidéo contenue est entourée d’elle-même, floutée et assombrie', async () => {
  for (const calque of [quarts({ fondFlou: true }), { ...base, id: 'v', type: 'video' as const, source: media('quarts.mp4'), fondFlou: true }]) {
    const r = await image(scene([calque]));
    proche(r.en(0.25, 0.45), ROUGE, 30); // le média net, au milieu
    const [rouge, vert, bleu] = r.en(0.1, 0.05) as [number, number, number];
    assert.ok(rouge > 60 && rouge < 200 && vert < 80 && bleu < 80, `fond : ${r.en(0.1, 0.05)}`);
    assert.equal(r.compter(allume), L * H, 'des bords restent vides');
  }
});

test('masque en ovale ou par image, contour et ombre', async () => {
  const ovale = await image(scene([blanc({ id: 'f', couleur: '#404040' }), quarts({ largeur: 0.8, hauteur: 0.4, masque: 'ellipse' })]));
  proche(ovale.en(0.12, 0.31), [64, 64, 64]); // le coin de la boîte est découpé
  proche(ovale.en(0.35, 0.45), ROUGE);
  const masque = await image(scene([quarts({ largeur: 1, hauteur: 0.4, masque: { source: media('masque.png') } })]));
  proche(masque.en(0.25, 0.4), ROUGE);
  proche(masque.en(0.75, 0.4), NOIR);
  const cadre = await image(scene([blanc({ id: 'f', couleur: '#808080' }), quarts({ largeur: 0.5, hauteur: 0.25, contour: { couleur: '#ffff00', epaisseur: 0.03 }, ombre: { couleur: '#000000', flou: 0.04, dy: 0.06 } })]));
  proche(cadre.en(0.243, 0.45), [255, 255, 0]); // contour, à l'extérieur du média
  proche(cadre.en(0.27, 0.45), ROUGE);
  assert.ok(cadre.en(0.5, 0.655)[0]! < 80, `pas d'ombre sous le cadre : ${cadre.en(0.5, 0.655)}`);
  proche(cadre.en(0.5, 0.34), [128, 128, 128], 30);
  // L'ombre suit la transparence : rien dans le coin transparent, le disque est ombré.
  const disque = await image(scene([blanc({ id: 'f', couleur: '#808080' }), { ...quarts(), source: media('disque.png'), largeur: 0.8, hauteur: 0.45, ombre: { couleur: '#000000', flou: 0.005, dx: 0.1 } }]));
  assert.ok(disque.en(0.85, 0.5)[0]! < 70, `ombre du disque : ${disque.en(0.85, 0.5)}`);
  proche(disque.en(0.13, 0.3), [128, 128, 128]);
});

test('un masque introuvable est signalé avant tout calcul', async () => {
  await assert.rejects(scene([quarts({ masque: { source: 'medias/absent.png' } })]), /calque « q ».*introuvable/);
});

const jaune = (r: number, g: number, b: number) => r > 200 && g > 180 && b < 90;

test('texte : accents, dégradé, lueur et espacement', async () => {
  const accents = await image(scene([texte({ texte: 'UN, DEUX', accents: { mots: ['deux'], couleur: '#ffdd00' } })]));
  assert.ok(accents.compter(jaune, 0.5, 0, 1, 1) > 100, 'mot non coloré');
  assert.equal(accents.compter(jaune, 0, 0, 0.3, 1), 0, 'mauvais mot coloré');
  const degrade = await image(scene([texte({ degrade: { couleurs: ['#ff0000', '#0000ff'] } })]));
  const rouge = (r: number, _g: number, b: number) => r > 160 && b < 90, bleu = (r: number, _g: number, b: number) => b > 160 && r < 90;
  assert.ok(degrade.compter(rouge, 0, 0, 0.4, 1) > 100 && degrade.compter(bleu, 0.6, 0, 1, 1) > 100);
  assert.equal(degrade.compter(bleu, 0, 0, 0.3, 1), 0);
  const cyan = (r: number, g: number, b: number) => g > 60 && b > 60 && r < g / 2;
  assert.ok((await image(scene([texte({ lueur: { couleur: '#00ffff', rayon: 0.04 } })]))).compter(cyan) > 500);
  const largeur = async (espacement: number) => {
    const r = await image(scene([texte({ texte: 'ABC', espacement })]));
    const xs = Array.from({ length: L }, (_, x) => x).filter((x) => r.compter(clair, x / L, 0, (x + 1) / L, 1) > 0);
    return xs.at(-1)! - xs[0]!;
  };
  assert.ok(Math.abs((await largeur(0.05)) - (await largeur(0)) - 2 * 0.05 * L) <= 3);
});

test('texte : rebond, flou, vague, surligne et sortie en cascade', async () => {
  const pose = await image(scene([texte()]), 75);
  for (const animation of ['rebond', 'flou'] as const) {
    const s = await scene([texte({ animation, cadence: 0.4 })]);
    assert.ok((await image(s, 6)).compter(clair) < pose.compter(clair) / 2, `${animation} : tout est déjà là`);
    assert.ok(Math.abs((await image(s, 75)).compter(clair) - pose.compter(clair)) < 40, `${animation} : n'arrive pas en place`);
  }
  const vague = await scene([texte({ animation: 'vague' })]);
  assert.ok(!(await image(vague, 75)).brut.equals((await image(vague, 81)).brut), 'la vague est immobile');
  const surligne = await scene([texte({ animation: 'surligne', couleur: '#000000', cadence: 1 })]);
  const vus: number[] = [];
  for (const n of [0, 18, 75]) vus.push((await image(surligne, n)).compter(jaune));
  assert.ok(vus[0] === 0 && vus[1]! > 100 && vus[2]! > vus[1]! * 1.5, `marqueur : ${vus}`);
  for (const animation of ['aucune', 'mots', 'lettres', 'machine', 'surligne'] as const) {
    const s = await scene([texte({ animation, sortieAnimee: true, couleur: '#ffffff' })]);
    // Sous le marqueur le texte est noir : on compte tout ce qui n'est pas le fond.
    const vu = animation === 'surligne' ? allume : clair;
    const avant = (await image(s, 60)).compter(vu), pendant = (await image(s, 114)).compter(vu), fin = (await image(s, 119)).compter(vu);
    assert.ok(pendant < avant && fin < avant / 4, `${animation} : sortie ${avant} → ${pendant} → ${fin}`);
  }
});

test('surligne : le texte ne change de couleur que sous le marqueur, à l’arrivée comme au départ', async () => {
  const sombre = (r: number, g: number, b: number) => r < 60 && g < 60 && b < 60;
  const s = await scene([texte({ texte: 'MMMMMM', taille: 0.15, animation: 'surligne', cadence: 1, sortieAnimee: true })], { fond: '#505050' });
  // À mi-trait (0,65 s à l'aller) : moitié gauche marquée et écrite en noir, moitié droite encore blanche.
  for (const n of [20, 99]) {
    const r = await image(s, n);
    assert.ok(r.compter(jaune, 0, 0, 0.45, 1) > 200 && r.compter(sombre, 0, 0, 0.45, 1) > 100, `image ${n} : rien sous le marqueur`);
    assert.equal(r.compter(clair, 0, 0, 0.45, 1), 0, `image ${n} : blanc sur le marqueur`);
    assert.ok(r.compter(clair, 0.55, 0, 1, 1) > 100, `image ${n} : le texte hors marqueur n'est plus blanc`);
    assert.equal(r.compter(sombre, 0.55, 0, 1, 1) + r.compter(jaune, 0.55, 0, 1, 1), 0, `image ${n} : noir hors du marqueur`);
  }
  assert.equal((await image(s, 60)).compter(clair), 0);
  // Le trait est parti avant le texte.
  const fin = await image(s, 115);
  assert.ok(fin.compter(jaune) === 0 && fin.compter(clair) > 0, 'trait encore là quand le texte part');
});

test('surligne : des mots accentués voisins ne font qu’un trait', async () => {
  /** Nombre de groupes de colonnes contiguës qui portent du marqueur. */
  const groupes = async (mots: string[]) => {
    const r = await image(scene([texte({ animation: 'surligne', accents: { mots, couleur: '#000000' } })]), 90);
    const marquees = Array.from({ length: L }, (_, x) => r.compter(jaune, x / L, 0, (x + 1) / L, 1) > 0);
    return marquees.filter((v, x) => v && !marquees[x - 1]).length;
  };
  assert.equal(await groupes(['un deux']), 1);
  assert.equal(await groupes(['un', 'trois']), 2);
});

test('formes : ligne, flèche, triangle, étoile, polygone', async () => {
  const forme = (f: CalqueForme['forme'], reste: Partial<CalqueForme> = {}) => image(scene([blanc({ forme: f, largeur: 0.8, hauteur: 0.45, ...reste })]));
  const ligne = await forme('ligne');
  proche(ligne.en(0.5, 0.5), BLANC);
  proche(ligne.en(0.5, 0.45), NOIR);
  const fleche = await forme('fleche', { hauteur: 0.2 });
  assert.ok(fleche.compter(clair, 0.6, 0.4, 0.95, 0.48) > 20 && fleche.compter(clair, 0.05, 0.4, 0.4, 0.48) === 0, 'la pointe doit être à droite');
  const triangle = await forme('triangle');
  proche(triangle.en(0.5, 0.5), BLANC);
  proche(triangle.en(0.15, 0.3), NOIR);
  const surface = async (f: CalqueForme['forme'], cotes?: number) => (await forme(f, cotes ? { cotes } : {})).compter(clair);
  const [etoile, hexagone, carre] = [await surface('etoile'), await surface('polygone'), await surface('polygone', 4)];
  assert.ok(etoile < carre && carre < hexagone, `${etoile} ${carre} ${hexagone}`);
});

test('trace : le contour se dessine avec le temps', async () => {
  const s = await scene([blanc({ forme: 'ellipse', largeur: 0.6, hauteur: 0.34, couleur: undefined, contour: { couleur: '#ffffff', epaisseur: 0.02 }, trace: [{ t: 0, v: 0 }, { t: 2, v: 1 }] })]);
  const compte: number[] = [];
  for (const n of [0, 30, 60]) compte.push((await image(s, n)).compter(clair));
  assert.ok(compte[0] === 0 && Math.abs(compte[1]! / compte[2]! - 0.5) < 0.06, `${compte}`);
  // Départ en haut, sens des aiguilles : la moitié droite d'abord.
  const moitie = await image(s, 30);
  assert.ok(moitie.compter(clair, 0.52, 0, 1, 1) > 10 * moitie.compter(clair, 0, 0, 0.48, 1));
  // Sans contour, la couleur trace le trait et l'intérieur reste vide.
  const trait = await image(scene([blanc({ forme: 'ellipse', largeur: 0.6, hauteur: 0.34, trace: 1 })]));
  proche(trait.en(0.5, 0.5), NOIR);
  proche(trait.en(0.5, 0.33), BLANC, 60);
});

const gris = blanc({ couleur: '#808080' });
const avec = (effets: Effets, n = 30, calques: Calque[] = [gris]) => image(scene(calques, { effets }), n);

test('effets du cadre : grain, aberration, étalonnage, scintillement, flash et bandes', async () => {
  const sans = await avec({});
  for (const nul of [{ grain: 0 }, { aberration: 0 }, { scintillement: 0 }, { flash: { force: 0 } }, { etalonnage: {} }, { secousse: { force: 0 } }, { bandes: { ratio: 1, force: 0 } }]) {
    assert.ok(sans.brut.equals((await avec(nul)).brut), JSON.stringify(nul));
  }
  const s = await scene([gris], { effets: { grain: 1 } });
  const grain = await image(s, 10);
  const moyenne = grain.brut.reduce((a, v, i) => (i % 4 === 0 ? a + v : a), 0) / (L * H);
  assert.ok(Math.abs(moyenne - 128) < 2 && grain.compter((r) => Math.abs(r - 128) > 10) > L * H / 4, `grain : ${moyenne}`);
  assert.ok(!grain.brut.equals((await image(s, 11)).brut), 'grain figé');
  assert.ok(grain.brut.equals((await image(s, 10)).brut), 'grain au hasard');
  const bord = await avec({ aberration: 1 }, 30, [blanc({ largeur: 0.8, hauteur: 0.8 })]);
  assert.ok(bord.compter((r, _g, b) => Math.abs(r - b) > 200) > 200, 'pas de décalage de couleurs');
  proche(bord.en(0.5, 0.5), BLANC);
  const froid = (await avec({ etalonnage: { temperature: -1 } })).en(0.5, 0.5);
  assert.ok(froid[2]! > froid[0]! + 20, `étalonnage : ${froid}`);
  const clignote = await scene([gris], { effets: { scintillement: 1 } });
  const valeurs = new Set<number>();
  for (let n = 0; n < 8; n++) valeurs.add((await image(clignote, n)).en(0.5, 0.5)[0]!);
  assert.ok(valeurs.size > 4);
  const flash = { flash: { force: [{ t: 0, v: 0 }, { t: 1, v: 1 }], couleur: '#ff0000' } };
  proche((await avec(flash, 30)).en(0.5, 0.5), ROUGE, 2);
  proche((await avec(flash, 0)).en(0.5, 0.5), [128, 128, 128], 2);
  const bandes = await avec({ bandes: { ratio: 1 } });
  proche(bandes.en(0.5, 0.2), NOIR, 0);
  proche(bandes.en(0.5, 0.25), [128, 128, 128], 2);
  const piliers = await avec({ bandes: { ratio: 0.45, couleur: '#ff0000' } });
  proche(piliers.en(0.02, 0.5), ROUGE, 2);
});

test('étalonnage global : la table rapide donne les mêmes couleurs que celle des calques', async () => {
  const e = { contraste: 0.6, saturation: 0.5, temperature: 0.4, exposition: 0.2 };
  const lut = creerLut(e, null)!;
  const pixels = Uint8ClampedArray.from({ length: 4 * 5000 }, (_, i) => (i % 4 === 3 ? 255 : Math.floor(hasard(i) * 256)));
  const voulu = Uint8ClampedArray.from(pixels);
  appliquerLut(lut, voulu);
  lutRapide(lut)(pixels);
  assert.ok(pixels.every((v, i) => Math.abs(v - voulu[i]!) <= 1));
  const calque = await image(scene([quarts({ etalonnage: e })]));
  const global = await image(scene([quarts()], { effets: { etalonnage: e } }));
  for (const [x, y] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]] as const) proche(global.en(x, y), calque.en(x, y), 2);
});

/** Pixels RGBA de l'image n d'un rendu transparent, tel qu'exporté. */
async function exportee(nom: string, n: number, extrait: { de?: number; a?: number } = {}) {
  const { fichier } = await rendre(nom, { transparent: true, brouillon: true, ...extrait });
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', '-i', fichier, '-vf', `select=eq(n\\,${n})`, '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1']);
  // La taille du brouillon, arrondie au pair.
  const l = 2 * Math.round(L / 4), h = 2 * Math.round(H / 4);
  assert.equal(sortie.length, l * h * 4);
  const compter = (critere: (r: number, g: number, b: number, a: number) => boolean) => {
    let total = 0;
    for (let i = 0; i < sortie.length; i += 4) if (critere(sortie[i]!, sortie[i + 1]!, sortie[i + 2]!, sortie[i + 3]!)) total++;
    return total;
  };
  return { compter, alpha: (x: number, y: number) => sortie[4 * (Math.floor(y * (h - 1)) * l + Math.floor(x * (l - 1))) + 3]! };
}

test('effets du cadre sur fond transparent : ni image dédoublée, ni noir peint dans le vide', async () => {
  const pastille = blanc({ forme: 'ellipse', largeur: 0.2, hauteur: 0.11, couleur: '#ff0000', duree: 2 });
  const projet = async (effets: Effets) => {
    await scene([pastille], { effets });
    return `i${numero - 1}`;
  };
  const opaques = (e: Awaited<ReturnType<typeof exportee>>) => e.compter((_r, _g, _b, a) => a > 128);
  const seule = opaques(await exportee(await projet({}), 45));
  const secouee = await projet({ secousse: { force: 0.15, frequence: 6 } });
  const entier = await exportee(secouee, 45);
  // Agrandie de 30 %, la pastille couvre 1,69 fois sa surface ; dédoublée, bien davantage.
  assert.ok(Math.abs(opaques(entier) / seule - 1.69) < 0.15, `surface ${opaques(entier)} pour ${seule}`);
  // Et l'image ne dépend pas de celles qui l'ont précédée.
  assert.equal(opaques(await exportee(secouee, 0, { de: 1.5, a: 1.6 })), opaques(entier));

  const bloom = await exportee(await projet({ bloom: { force: 2, seuil: 0.2 } }), 30);
  assert.ok(bloom.compter((r, _g, _b, a) => a > 8 && r < 60) < 20, 'halo noir autour de la forme');
  const assombri = await exportee(await projet({ vignette: 1, scintillement: 1 }), 30);
  assert.equal(assombri.alpha(0.02, 0.02), 0);
  assert.equal(opaques(assombri), seule);
  const frange = await exportee(await projet({ aberration: 1 }), 30);
  assert.ok(opaques(frange) >= seule, 'la frange est rognée au bord de la forme');
});

test('vidéo : une image atteinte d’un saut est celle de la lecture continue', async () => {
  const source = media('mire.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=24:d=12', '-c:v', 'libx264', '-g', '40', '-pix_fmt', 'yuv420p', source]);
  // Départs et vitesses qui tombaient à côté : arrondi de 59/30, égalités entre 24 et 60 images par seconde.
  for (const reste of [{}, { depart: 59 / 30, vitesse: 2 }, { depart: 7, vitesse: 1.3, fin: 'boucler' as const, entree: { effet: 'fondu' as const, duree: 0.3 } }]) {
    const s = await scene([{ ...base, duree: 7, id: 'v', type: 'video', source, ...reste }], { format: { largeur: L, hauteur: H, ips: 60 } });
    const continu: Buffer[] = [];
    for (let n = 0; n < 400; n++) continu.push(Buffer.from((await s.image(n)).data()));
    s.liberer();
    for (const n of [59, 118, 182, 220, 298, 365, 399]) {
      assert.ok(continu[n]!.equals(Buffer.from((await s.image(n)).data())), `${JSON.stringify(reste)} : image ${n}`);
      s.liberer();
    }
  }
});

test('validation des nouveaux champs', () => {
  const p = (calques: unknown[], effets: unknown = {}) => erreursDe({ version: 1, nom: 'a', titre: 'a', langue: 'fr', format: { largeur: 320, hauteur: 568, ips: 30 }, calques, sons: [], effets });
  assert.deepEqual(p([
    { ...quarts(), secousse: { force: 0.02, frequence: 12, amorti: 2 }, miroir: true, rogner: { haut: 0.1 }, masque: { source: 'm.png' }, contour: { couleur: '#fff', epaisseur: 0.01 }, ombre: { couleur: '#000', flou: 0.02 }, fondFlou: true, entree: { effet: 'iris', duree: 1 } },
    { ...texte({ id: 'u', degrade: { couleurs: ['#f00', '#00f'] }, lueur: { couleur: '#fff', rayon: 0.02 }, accents: { mots: ['a'], couleur: '#ff0' }, espacement: 0.01, sortieAnimee: true, animation: 'surligne', surligneur: '#0f0' }) },
    blanc({ id: 'v', forme: 'etoile', cotes: 6, trace: [{ t: 0, v: 0 }] }),
  ], { secousse: { force: [{ t: 0, v: 0.1 }] }, etalonnage: { lut: 'a.cube' }, grain: 0.3, aberration: [{ t: 0, v: 1 }], scintillement: 0.2, flash: { force: 1, couleur: '#fff' }, bandes: { ratio: 2.39 } }), []);
  for (const faux of [{ secousse: { force: 1 } }, { rogner: { gauche: 0.6, droite: 0.5 } }, { masque: 'rond' }, { contour: { couleur: '#fff' } }, { fondFlou: 1 }]) assert.equal(p([{ ...quarts(), ...faux }]).length, 1, JSON.stringify(faux));
  for (const faux of [{ cotes: 2.5 }, { trace: 2 }, { forme: 'coeur' }]) assert.equal(p([{ ...blanc(), ...faux }]).length, 1, JSON.stringify(faux));
  for (const faux of [{ grain: 2 }, { etalonnage: { vignette: 1 } }, { bandes: {} }, { flash: {} }, { secousse: { force: 0.5 } }]) assert.equal(p([], faux).length, 1, JSON.stringify(faux));
});

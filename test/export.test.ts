import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import type { Calque, PisteSon, Projet } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-export-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, ecrireProjet, dossierDe, lireFiche } = await import('../src/noyau/projet.ts');
const { ffmpeg, lancer, sonder } = await import('../src/noyau/processus.ts');
const { rendre, apercu, destination, instantsAuto } = await import('../src/rendu/index.ts');
const { charger } = await import('../src/rendu/montage.ts');
const { cadrer, calmer, controlerRendu, decliner, vignette, gif, extraire } = await import('../src/rendu/exporter.ts');

const commun = join(dossier, 'commun');
const rvb = join(commun, 'rvb.mp4');

before(async () => {
  mkdirSync(commun);
  const couleurs = ['red', 'lime', 'blue'].flatMap((c) => ['-f', 'lavfi', '-i', `color=${c}:s=320x240:r=30:d=1`]);
  await ffmpeg([...couleurs, '-f', 'lavfi', '-i', 'sine=f=500:d=3', '-filter_complex', '[0][1][2]concat=n=3,scale=out_color_matrix=bt709,format=yuv420p[v]',
    '-map', '[v]', '-map', '3:a', '-colorspace', 'bt709', '-c:v', 'libx264', '-crf', '10', '-c:a', 'aac', rvb]);
});

const L = 320, H = 568;
function projet(nom: string, calques: Calque[], reste: Partial<Projet> = {}, sons: PisteSon[] = []): void {
  const p = creerProjet(nom, nom, 'short');
  ecrireProjet({ ...p, format: { largeur: L, hauteur: H, ips: 30 }, calques, sons, ...reste });
}
const forme = (id: string, couleur: string, debut: number, duree: number, reste = {}): Calque =>
  ({ id, type: 'forme', forme: 'rectangle', couleur, largeur: 1, hauteur: 1, debut, duree, ...reste });

/** Pixels RGBA d'une image ou d'un instant d'une vidéo, en coordonnées fractionnaires. */
async function pixels(fichier: string, t?: number) {
  const { video } = await sonder(fichier);
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', ...(t === undefined ? [] : ['-ss', String(t)]), '-i', fichier, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1']);
  const { largeur, hauteur } = video!;
  const en = (x: number, y: number) => Array.from(sortie.subarray((Math.floor(y * (hauteur - 1)) * largeur + Math.floor(x * (largeur - 1))) * 4).subarray(0, 4));
  return { en, largeur, hauteur, brut: sortie };
}
const proche = (vu: number[], voulu: number[], ecart = 14, message = '') => assert.ok(voulu.every((v, i) => Math.abs(vu[i]! - v) <= ecart), `${message} couleur ${vu} au lieu de ${voulu}`);

async function flux(fichier: string) {
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', fichier]);
  return (JSON.parse(sortie.toString()) as { streams: Record<string, string>[] }).streams;
}

test('codecs et qualités : bon encodage, nom distinct, contrôle sans faux problème en ProRes', async () => {
  projet('codecs', [forme('a', '#c83214', 0, 1)], {}, [{ id: 'm', role: 'musique', source: rvb, debut: 0, duree: 1 }]);
  for (const [options, codec, pixel, son, fin] of [
    [{ qualite: 'haute' as const }, 'h264', 'yuv420p', 'aac', /-haute\.mp4$/],
    [{ codec: 'hevc' as const }, 'hevc', 'yuv420p', 'aac', /-hevc\.mp4$/],
    [{ codec: 'prores' as const }, 'prores', 'yuv422p10le', 'pcm_s16le', /-prores\.mov$/],
    [{ codec: 'prores' as const, qualite: 'archive' as const }, 'prores', 'yuv444p1', 'pcm_s16le', /-archive-prores\.mov$/],
  ] as const) {
    const r = await rendre('codecs', options);
    assert.match(r.fichier, fin);
    const [v, a] = await flux(r.fichier);
    assert.equal(v!.codec_name, codec);
    assert.ok(v!.pix_fmt!.startsWith(pixel), `${v!.pix_fmt} au lieu de ${pixel}`);
    assert.equal(a!.codec_name, son);
    assert.equal(v!.nb_frames, '30');
    proche((await pixels(r.fichier, 0.5)).en(0.5, 0.5), [200, 50, 20], 8, codec);
    const c = await controlerRendu(r.fichier, { duree: r.duree, largeur: L, hauteur: H, extrait: true });
    assert.deepEqual(c.problemes.filter((p) => /Codec|pixels|MP4/.test(p)), []);
  }
});

test('--transparent : ProRes 4444, fond non peint, couleurs non prémultipliées', async () => {
  projet('alpha', [
    forme('plein', '#c83214', 0, 1, { largeur: 0.5, hauteur: 0.5, x: 0.25, y: 0.25 }),
    forme('demi', '#1464c8', 0, 1, { largeur: 0.5, hauteur: 0.5, x: 0.75, y: 0.75, opacite: 0.5 }),
  ], { fond: '#00ff00' });
  const r = await rendre('alpha', { transparent: true });
  assert.match(r.fichier, /-transparent\.mov$/);
  const [v] = await flux(r.fichier);
  assert.deepEqual([v!.codec_name, v!.profile], ['prores', '4444']);
  assert.ok(v!.pix_fmt!.startsWith('yuva'), v!.pix_fmt);
  const image = await pixels(r.fichier, 0.5);
  assert.ok(image.en(0.75, 0.25)[3]! <= 2, `le fond doit être transparent : ${image.en(0.75, 0.25)}`);
  proche(image.en(0.25, 0.25), [200, 50, 20, 255], 10, 'opaque');
  // Droit, pas prémultiplié : la couleur reste entière à demi-transparence.
  proche(image.en(0.75, 0.75), [20, 100, 200, 128], 10, 'demi');
  const c = await controlerRendu(r.fichier, { duree: r.duree, sonAttendu: true }, { transparent: true });
  assert.deepEqual(c.problemes, []);
});

test('instantsAuto : le milieu des plans, puis les vides', () => {
  const p = (calques: unknown[]) => ({ calques } as unknown as Projet);
  const plan = (debut: number, duree: number) => ({ type: 'image', debut, duree });
  assert.deepEqual(instantsAuto(p([plan(0, 2), plan(2, 4), { type: 'texte', debut: 0, duree: 1 }]), 2), [1, 4]);
  assert.equal(instantsAuto(p([plan(0, 10)]), 4).length, 4);
  const beaucoup = instantsAuto(p(Array.from({ length: 30 }, (_, i) => plan(i, 1))), 3);
  assert.deepEqual(beaucoup, [5.5, 15.5, 25.5]);
  assert.throws(() => instantsAuto(p([plan(0, 1)]), 0), /--auto/);
});

test('decliner : un MP4 par format, planche, et calques sortant du cadre signalés', async () => {
  projet('formats', [
    forme('fond', '#1464c8', 0, 1),
    // Une bande de 90 % de large collée à droite : elle dépasse partout ; le texte bas n'est sous l'interface qu'en vertical.
    forme('bande', '#ffffff', 0, 1, { largeur: 0.4, hauteur: 0.1, x: 0.9 }),
    { id: 'bas', type: 'texte', texte: 'En bas', debut: 0, duree: 1, y: 0.9 },
  ]);
  const r = await decliner('formats', ['short', 'carre'], { brouillon: true });
  assert.ok(existsSync(r.planche));
  assert.deepEqual(r.rendus.map((x) => [x.format, x.largeur, x.hauteur]), [['short', 540, 960], ['carre', 540, 540]]);
  for (const x of r.rendus) assert.ok(existsSync(x.fichier), x.fichier);
  assert.match(r.rendus[0]!.horsCadre.join(), /« bande ».*sort du cadre/);
  assert.match(r.rendus[0]!.horsCadre.join(), /« bas ».*interface/);
  assert.doesNotMatch(r.rendus[1]!.horsCadre.join(), /bas|fond/);
  await assert.rejects(decliner('formats', ['cinema']), /Format inconnu/);
});

test('vignette : taille, poids, texte qui contraste, styles distincts, source image', async () => {
  projet('mini', [forme('a', '#404040', 0, 2)], { format: { largeur: 640, hauteur: 360, ips: 30 } });
  const images = [];
  for (const style of ['choc', 'bandeau', 'epure']) {
    const r = await vignette('mini', { t: 1, texte: 'Le *grand* test', style }) as { fichier: string; largeur: number; hauteur: number };
    assert.deepEqual([r.largeur, r.hauteur], [1280, 720]);
    assert.ok(statSync(r.fichier).size < 2e6);
    const p = await pixels(r.fichier);
    let vifs = 0, noirs = 0;
    for (let i = 0; i < p.brut.length; i += 4) {
      const [rouge, vert, bleu] = [p.brut[i]!, p.brut[i + 1]!, p.brut[i + 2]!];
      if (Math.max(rouge, vert, bleu) > 220) vifs++;
      if (Math.max(rouge, vert, bleu) < 40) noirs++;
    }
    assert.ok(vifs > 5000 && noirs > 1000, `${style} : ${vifs} clairs, ${noirs} sombres`);
    images.push(p.brut);
  }
  assert.ok(!images[0]!.equals(images[1]!) && !images[1]!.equals(images[2]!));
  const sans = await vignette('mini', { t: 1 }) as { fichier: string };
  proche((await pixels(sans.fichier)).en(0.5, 0.5), [64, 64, 64], 6);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=magenta:s=200x200', '-frames:v', '1', join(dossierDe('mini'), 'medias', 'm.png')]);
  const source = await vignette('mini', { source: 'medias/m.png', format: 'short' }) as { fichier: string; largeur: number; hauteur: number };
  assert.deepEqual([source.largeur, source.hauteur], [1080, 1920]);
  proche((await pixels(source.fichier)).en(0.5, 0.5), [255, 0, 255], 8);
  await assert.rejects(vignette('mini', {}), /--t/);
});

test('vignette --texte annonce ce qu’elle retire du montage', async () => {
  projet('retrait', [
    forme('a', '#404040', 0, 2),
    { id: 'titre', type: 'texte', texte: 'Déjà là', debut: 0, duree: 2 },
    { id: 'plus-tard', type: 'texte', texte: 'Après', debut: 1.5, duree: 0.5 },
  ]);
  const r = await vignette('retrait', { t: 1, texte: 'Neuf' }) as { retires?: string[]; avertissement?: string };
  assert.deepEqual(r.retires, ['titre']);
  assert.match(r.avertissement!, /textes « titre »/);
  assert.equal((await vignette('retrait', { t: 1 }) as { retires?: string[] }).retires, undefined);
});

test('charger : un seul ffprobe par fichier, erreurs dans l’ordre des calques', async () => {
  const video = (id: string, source: string): Calque => ({ id, type: 'video', source, debut: 0, duree: 1 });
  projet('sondes', [video('a', rvb), video('b', rvb), video('c', rvb)], {}, [{ id: 's', role: 'musique', source: rvb, debut: 0, duree: 1 }]);
  // Un faux ffprobe note chaque appel avant de passer la main au vrai.
  const vrai = (await lancer('which', ['ffprobe'])).sortie.toString().trim();
  const faux = join(commun, 'bin'), journal = join(commun, 'appels');
  mkdirSync(faux);
  writeFileSync(join(faux, 'ffprobe'), `#!/bin/sh\necho x >> '${journal}'\nexec '${vrai}' "$@"\n`, { mode: 0o755 });
  const chemin = process.env.PATH;
  process.env.PATH = `${faux}:${chemin}`;
  try {
    await charger('sondes');
    assert.equal(readFileSync(journal, 'utf8').trim().split('\n').length, 1);
    projet('casses', [video('premier', 'medias/absent.mp4'), video('second', 'medias/faux.mp4'), video('troisieme', 'medias/faux.mp4')]);
    writeFileSync(join(dossierDe('casses'), 'medias', 'faux.mp4'), 'rien');
    await assert.rejects(charger('casses'), (e: Error) => /premier.*introuvable[^]*second.*inutilisable[^]*troisieme.*inutilisable/.test(e.message));
  } finally {
    process.env.PATH = chemin;
  }
});

test('cadrer : le texte ne touche jamais la tête, et l’image reste couvrante sans déformation', () => {
  for (const [W, H] of [[1280, 720], [1080, 1920]] as const) {
    for (const [fx, fy, fh] of [[0.5, 0.4, 0.25], [0.3, 0.5, 0.2], [0.75, 0.3, 0.3], [0.5, 0.55, 0.15]] as const) {
      for (const place of [undefined, 'gauche', 'droite', 'haut', 'bas'] as const) {
        if (place && (W > H) !== (place === 'gauche' || place === 'droite')) continue;
        const visage = { x: fx, y: fy, largeur: (fh * H) / W * 0.8, hauteur: fh };
        const r = cadrer(W, H, W, H, visage, place);
        const { image, zone } = r, cas = `${W}x${H} ${fx},${fy},${fh} ${r.place}`;
        assert.ok(image.x <= 0.001 && image.y <= 0.001 && image.x + image.l >= W - 0.001 && image.y + image.h >= H - 0.001, `bord visible ${cas}`);
        assert.ok(Math.abs(image.l / image.h - W / H) < 1e-9 && image.l <= W * 1.41, `déformé ou trop agrandi ${cas}`);
        const g = image.x + (visage.x - 0.55 * visage.largeur) * image.l, d = image.x + (visage.x + 0.55 * visage.largeur) * image.l;
        const haut = image.y + (visage.y - 0.7 * fh) * image.h, bas = image.y + (visage.y + 0.55 * fh) * image.h;
        assert.ok(zone!.x >= d || zone!.x + zone!.l <= g || zone!.y >= bas || zone!.y + zone!.h <= haut, `texte sur le visage ${cas}`);
        if (!place) assert.ok(W > H ? zone!.l > 0.25 * W : zone!.h > 0.15 * H, `zone trop petite ${cas} : ${zone!.l}x${zone!.h}`);
      }
    }
  }
  assert.deepEqual(cadrer(1920, 1080, 1280, 720, null), { image: { x: 0, y: 0, l: 1280, h: 720 } });
});

test('vignette --place : sans visage, le texte va du côté demandé', async () => {
  projet('cote', [forme('a', '#404040', 0, 1)], { format: { largeur: 640, hauteur: 360, ips: 30 } });
  for (const [place, attendu] of [['gauche', 'g'], ['droite', 'd']] as const) {
    const r = await vignette('cote', { t: 0, texte: 'Ici', place }) as { fichier: string; visage: boolean };
    assert.equal(r.visage, false);
    const p = await pixels(r.fichier);
    let g = 0, d = 0;
    for (let i = 0; i < p.brut.length; i += 4) if (p.brut[i]! > 220) { if ((i / 4) % p.largeur < p.largeur / 2) g++; else d++; }
    assert.ok(attendu === 'g' ? g > 1000 && d === 0 : d > 1000 && g === 0, `${place} : ${g}/${d}`);
  }
  await assert.rejects(vignette('cote', { t: 0, texte: 'x', place: 'milieu' }), /--place/);
});

test('calmer : le texte va à l’opposé du sujet, et reste à sa place sans sujet', () => {
  const carte = (sujet: (u: number, v: number) => boolean) => Array.from({ length: 64 * 64 }, (_, i) => (sujet((i % 64) / 64, Math.floor(i / 64) / 64) ? 1 : 0));
  assert.equal(calmer(carte((u) => u < 0.5), 64, 64, 1280, 720)!.place, 'droite');
  assert.equal(calmer(carte((u) => u > 0.5), 64, 64, 1280, 720)!.place, 'gauche');
  assert.equal(calmer(carte((_, v) => v > 0.45), 64, 64, 1080, 1920)!.place, 'haut');
  // Un sujet haut et centré : une colonne à côté, sans le toucher.
  const { zone } = calmer(carte((u, v) => u > 0.45 && u < 0.58 && v > 0.05), 64, 64, 1280, 720)!;
  assert.ok(zone.x + zone.l <= 0.45 * 1280 + 20 || zone.x >= 0.58 * 1280 - 20, `${zone.x} ${zone.l}`);
  assert.equal(calmer(carte(() => false), 64, 64, 1280, 720), null);
});

test('vignette sans visage : le texte évite le sujet', async () => {
  projet('sujet', [
    forme('fond', '#30343a', 0, 1),
    forme('objet', '#ff2020', 0, 1, { forme: 'etoile', largeur: 0.3, hauteur: 0.55, x: 0.25, y: 0.5 }),
  ], { format: { largeur: 640, hauteur: 360, ips: 30 } });
  const r = await vignette('sujet', { t: 0, texte: 'Ailleurs' }) as { fichier: string; visage: boolean; place?: string };
  assert.equal(r.visage, false);
  assert.equal(r.place, 'droite');
});

test('--sortie : medias/ et rendus/ sont ceux du projet, sans rien remplacer', async () => {
  projet('chemins', [forme('a', '#808080', 0, 1)]);
  const r = await vignette('chemins', { t: 0, sortie: 'medias/mini.jpg' }) as { fichier: string };
  assert.equal(r.fichier, join(dossierDe('chemins'), 'medias', 'mini.jpg'));
  await assert.rejects(vignette('chemins', { t: 0, sortie: 'medias/mini.jpg' }), /existe déjà/);
  assert.equal((await rendre('chemins', { sortie: 'rendus/x.mp4' })).fichier, join(dossierDe('chemins'), 'rendus', 'x.mp4'));
  assert.equal((await apercu('chemins', [0], { sortie: 'analyses/a.png' })).fichier, join(dossierDe('chemins'), 'analyses', 'a.png'));
  assert.equal(destination('chemins', 'ailleurs/y.png', 'z'), resolve('ailleurs/y.png'));
  rmSync(resolve('ailleurs'), { recursive: true, force: true });
});

test('decliner : signale ce qu’un format rogne en trop, pas ce qui est contenu', async () => {
  projet('rogne', [
    { id: 'haut', type: 'image', source: 'medias/h.png', debut: 0, duree: 1 },
    { id: 'entier', type: 'image', source: 'medias/h.png', debut: 0, duree: 1, cadrage: 'contenir' },
  ]);
  await ffmpeg(['-f', 'lavfi', '-i', 'color=gray:s=320x568', '-frames:v', '1', join(dossierDe('rogne'), 'medias', 'h.png')]);
  const r = await decliner('rogne', ['short', 'youtube'], { brouillon: true });
  assert.deepEqual(r.rendus[0]!.recadrage, []);
  assert.equal(r.rendus[1]!.recadrage.length, 1);
  assert.match(r.rendus[1]!.recadrage[0]!, /« haut ».*68 % de la source perdus.*contenir.*camera/);
});

test('vignette --t auto : préfère les images nettes et claires, et les propose en planche', async () => {
  projet('auto', [
    forme('noir', '#000000', 0, 4),
    ...Array.from({ length: 6 }, (_, i) => forme(`r${i}`, '#eeeeee', 2, 2, { largeur: 0.08, x: 0.1 + i * 0.16 })),
  ]);
  const r = await vignette('auto', { t: 'auto' }) as { planche: string; temps: number[] };
  assert.ok(existsSync(r.planche));
  assert.ok(r.temps[0]! >= 2, `la première proposition doit venir de la partie nette : ${r.temps}`);
});

test('gif : largeur, cadence, poids annoncé, autres formats', async () => {
  projet('anime', [{ id: 'v', type: 'video', source: rvb, debut: 0, duree: 3 }]);
  const r = await gif('anime', { de: 0.5, a: 1.5, largeur: 100 });
  const s = await sonder(r.fichier);
  assert.equal(s.video!.codec, 'gif');
  assert.equal(s.video!.largeur, 100);
  assert.equal((await flux(r.fichier))[0]!.nb_frames ?? '15', '15');
  assert.equal(r.octets, statSync(r.fichier).size);
  assert.match(r.taille, /Ko|Mo/);
  proche((await pixels(r.fichier, 0)).en(0.5, 0.5), [255, 0, 0], 10);
  const w = await gif('anime', { de: 0, a: 1, format: 'webm', largeur: 100 });
  assert.equal((await sonder(w.fichier)).video!.codec, 'vp9');
  await assert.rejects(gif('anime', { de: 0, a: 1, format: 'avi' }), /--format/);
});

test('extraire : image, son et morceau coupé à l’image près, avec fiche', async () => {
  projet('tirer', []);
  const image = await extraire('tirer', { source: rvb, image: true, t: 1.5 });
  assert.match(image.source, /^medias\/rvb-1-5s\.png$/);
  proche((await pixels(image.chemin)).en(0.5, 0.5), [0, 255, 0]);
  assert.equal(lireFiche(image.chemin)!.outil, 'extraire');

  const son = await extraire('tirer', { source: rvb, son: true, de: 0.5, a: 2 });
  const s = await sonder(son.chemin);
  assert.ok(!s.video && s.audio && Math.abs(s.duree - 1.5) < 0.03, `durée ${s.duree}`);

  const bout = await extraire('tirer', { source: rvb, de: 1.5, a: 2.5 });
  const v = await flux(bout.chemin);
  assert.equal(v[0]!.nb_frames, '30');
  proche((await pixels(bout.chemin, 0)).en(0.5, 0.5), [0, 255, 0]);
  proche((await pixels(bout.chemin, 0.55)).en(0.5, 0.5), [0, 0, 255]);
  proche((await pixels(bout.chemin, 0.45)).en(0.5, 0.5), [0, 255, 0]);
  // Deux fois la même demande : un nouveau nom.
  assert.notEqual((await extraire('tirer', { source: rvb, de: 1.5, a: 2.5 })).source, bout.source);
  await assert.rejects(extraire('tirer', { source: rvb }), /Que faut-il extraire/);
  await assert.rejects(extraire('tirer', { source: rvb, image: true, t: 9 }), /hors de la source/);
});

test('ligne de commande : apercu --auto et refus des options contradictoires', async () => {
  projet('cli', [forme('a', '#ffffff', 0, 1)]);
  const rude = join(import.meta.dirname, '..', 'bin', 'rude');
  const { sortie } = await lancer(rude, ['apercu', 'cli', '--auto', '3']);
  assert.ok(existsSync((JSON.parse(sortie.toString()) as { fichier: string }).fichier));
  await assert.rejects(lancer(rude, ['rendre', 'cli', '--transparent', '--codec', 'h264']), /ProRes/);
  await assert.rejects(lancer(rude, ['rendre', 'cli', '--codec', 'av1']), /--codec/);
});

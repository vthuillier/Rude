import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { Calque, PisteSon, Projet } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-rendu-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { creerProjet, ecrireProjet, dossierDe } = await import('../src/noyau/projet.ts');
const { ffmpeg, lancer, sonder } = await import('../src/noyau/processus.ts');
const { rendre, apercu } = await import('../src/rendu/index.ts');
const { ecransDe } = await import('../src/rendu/soustitres.ts');

const L = 320, H = 568;
const medias = join(dossier, 'medias-communs');
const media = (n: string) => join(medias, n);

before(async () => {
  const { mkdirSync } = await import('node:fs');
  mkdirSync(medias);
  const couleurs = ['red', 'lime', 'blue'].flatMap((c) => ['-f', 'lavfi', '-i', `color=${c}:s=160x120:r=30:d=1`]);
  const alpha = "color=black@0:s=100x100:r=30:d=1,format=rgba,drawbox=x=0:y=0:w=50:h=100:color=red@1:t=fill:replace=1";
  await Promise.all([
    // Rouge, puis vert, puis bleu : la couleur dit quelle seconde de la source est affichée.
    ffmpeg([...couleurs, '-f', 'lavfi', '-i', 'sine=f=500:d=3', '-filter_complex', '[0][1][2]concat=n=3,scale=out_color_matrix=bt709,format=yuv420p[v]',
      '-map', '[v]', '-map', '3:a', '-colorspace', 'bt709', '-c:v', 'libx264', '-crf', '10', '-c:a', 'aac', media('rvb.mp4')]),
    ffmpeg(['-f', 'lavfi', '-i', alpha, '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', media('alpha.mov')]),
    ffmpeg(['-f', 'lavfi', '-i', alpha, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', media('alpha.webm')]),
    ffmpeg(['-f', 'lavfi', '-i', 'color=yellow:s=400x100', '-frames:v', '1', media('large.png')]),
    ffmpeg(['-f', 'lavfi', '-i', 'sine=f=200:d=2', '-af', 'volume=4', media('musique.wav')]),
    ffmpeg(['-f', 'lavfi', '-i', 'sine=f=3000:d=2', '-af', 'volume=4', media('voix.wav')]),
  ]);
});

function projet(nom: string, calques: Calque[], reste: Partial<Projet> = {}, sons: PisteSon[] = []): void {
  const p = creerProjet(nom, nom, 'short');
  ecrireProjet({ ...p, format: { largeur: L, hauteur: H, ips: 30 }, calques, sons, ...reste });
}

const forme = (id: string, couleur: string, debut: number, duree: number, reste = {}): Calque =>
  ({ id, type: 'forme', forme: 'rectangle', couleur, largeur: 1, hauteur: 1, debut, duree, ...reste });

/** Pixels RGB d'une image (PNG) ou d'un instant d'une vidéo. */
async function pixels(fichier: string, t?: number) {
  const { video } = await sonder(fichier);
  const { sortie } = await lancer('ffmpeg', ['-v', 'error', ...(t === undefined ? [] : ['-ss', String(t)]), '-i', fichier, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  const { largeur, hauteur } = video!;
  const en = (x: number, y: number) => Array.from(sortie.subarray((Math.floor(y * (hauteur - 1)) * largeur + Math.floor(x * (largeur - 1))) * 3).subarray(0, 3));
  return { en, largeur, hauteur, brut: sortie };
}

function proche(vu: number[], voulu: number[], ecart = 12, message = '') {
  assert.ok(vu.every((v, i) => Math.abs(v - voulu[i]!) <= ecart), `${message} couleur ${vu} au lieu de ${voulu}`);
}

const ROUGE = [255, 0, 0], VERT = [0, 255, 0], BLEU = [0, 0, 255], NOIR = [0, 0, 0], BLANC = [255, 255, 255], JAUNE = [255, 255, 0];

/** Image de l'aperçu à l'instant t. */
const vue = async (nom: string, t: number) => pixels((await apercu(nom, [t])).fichier);

/** Volume moyen (dB) d'une bande de fréquences entre deux instants. */
async function volume(fichier: string, de: number, a: number, filtre = 'anull'): Promise<number> {
  const { erreurs } = await lancer('ffmpeg', ['-hide_banner', '-i', fichier, '-vn', '-af', `atrim=${de}:${a},${filtre},volumedetect`, '-f', 'null', '-']);
  return Number(/mean_volume: (-?[\d.]+|-inf)/.exec(erreurs)![1]!.replace('-inf', '-200'));
}

test('les couleurs et les instants sont fidèles, le fichier est étiqueté bt709 et dure ce qu’il faut', async () => {
  projet('couleurs', [forme('a', '#c83214', 0, 1), forme('b', '#1464c8', 1, 1)]);
  const r = await rendre('couleurs');
  assert.equal(r.images, 60);
  assert.equal(r.duree, 2);
  assert.match(r.fichier, /couleurs-320x568\.mp4$/);
  proche((await pixels(r.fichier, 0.5)).en(0.5, 0.5), [200, 50, 20], 6);
  proche((await pixels(r.fichier, 0.96)).en(0.5, 0.5), [200, 50, 20], 6);
  proche((await pixels(r.fichier, 1.0)).en(0.5, 0.5), [20, 100, 200], 6);
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', r.fichier]);
  const [v, a] = (JSON.parse(sortie.toString()) as { streams: Record<string, string>[] }).streams;
  assert.deepEqual([v!.color_space, v!.color_transfer, v!.color_primaries, v!.pix_fmt, v!.nb_frames], ['bt709', 'bt709', 'bt709', 'yuv420p', '60']);
  assert.deepEqual([a!.codec_name, a!.sample_rate, a!.duration], ['aac', '48000', '2.000000']);
  assert.ok((await volume(r.fichier, 0, 2)) < -80, 'sans son, la piste doit être muette');
  assert.deepEqual(readdirSync(join(dossierDe('couleurs'), 'rendus')).filter((n) => n.includes('.tmp')), []);
});

test('extrait, brouillon et format', async () => {
  const e = await rendre('couleurs', { de: 0.5, a: 1.5, brouillon: true });
  assert.deepEqual([e.images, e.duree, e.largeur, e.hauteur], [30, 1, 160, 284]);
  assert.match(e.fichier, /couleurs-320x568-extrait-brouillon\.mp4$/);
  proche((await pixels(e.fichier, 0.2)).en(0.5, 0.5), [200, 50, 20]);
  proche((await pixels(e.fichier, 0.8)).en(0.5, 0.5), [20, 100, 200]);
  assert.ok(Math.abs((await sonder(e.fichier)).duree - 1) < 0.05);
  const c = await rendre('couleurs', { format: 'carre', a: 0.2 });
  assert.deepEqual([c.largeur, c.hauteur], [1080, 1080]);
  assert.match(c.fichier, /couleurs-carre-extrait\.mp4$/);
  await assert.rejects(rendre('couleurs', { de: 3 }), /Extrait vide/);
  await assert.rejects(rendre('couleurs', { format: 'cinema' }), /Format inconnu/);
});

test('vidéo : départ, vitesse et fin, en aperçu comme au rendu', async () => {
  const video = (id: string, reste: object): Calque => ({ id, type: 'video', source: media('rvb.mp4'), debut: 0, duree: 5, ...reste });
  projet('figer', [video('v', {})]);
  projet('boucler', [video('v', { depart: 1, fin: 'boucler' })]);
  projet('masquer', [video('v', { vitesse: 2, fin: 'masquer' })], { fond: '#ffffff' });
  const attendu: [string, number, number[]][] = [
    ['figer', 0.5, ROUGE], ['figer', 1.5, VERT], ['figer', 2.5, BLEU], ['figer', 4.5, BLEU],
    ['boucler', 0.5, VERT], ['boucler', 1.5, BLEU], ['boucler', 2.5, VERT], ['boucler', 3.5, BLEU], ['boucler', 4.5, VERT],
    ['masquer', 0.25, ROUGE], ['masquer', 0.75, VERT], ['masquer', 1.25, BLEU], ['masquer', 2, BLANC],
  ];
  for (const [nom, t, couleur] of attendu) proche((await vue(nom, t)).en(0.5, 0.5), couleur, 8, `aperçu ${nom} à ${t} s :`);
  for (const nom of ['figer', 'boucler', 'masquer']) {
    const r = await rendre(nom);
    for (const [, t, couleur] of attendu.filter((a) => a[0] === nom)) proche((await pixels(r.fichier, t)).en(0.5, 0.5), couleur, 10, `rendu ${nom} à ${t} s :`);
  }
  // Un extrait tombé après la fin de la source garde la dernière image.
  const e = await rendre('figer', { de: 4, a: 4.5 });
  proche((await pixels(e.fichier, 0.2)).en(0.5, 0.5), BLEU, 10);
});

test('la transparence des vidéos est conservée (ProRes 4444 et VP9)', async () => {
  for (const [nom, fichier] of [['prores', 'alpha.mov'], ['vp9', 'alpha.webm']] as const) {
    projet(nom, [{ id: 'v', type: 'video', source: media(fichier), debut: 0, duree: 1, cadrage: 'contenir' }], { fond: '#0000ff' });
    const p = await vue(nom, 0.5);
    proche(p.en(0.25, 0.5), ROUGE, 10, nom);
    proche(p.en(0.75, 0.5), BLEU, 6, nom);
    proche(p.en(0.5, 0.05), BLEU, 6, `${nom}, hors de la boîte`);
  }
});

test('image : cadrage, coins arrondis, position, opacité, clés, entrée et sortie', async () => {
  projet('cadrage', [{ id: 'i', type: 'image', source: media('large.png'), debut: 0, duree: 1, cadrage: 'contenir' }]);
  let p = await vue('cadrage', 0);
  proche(p.en(0.5, 0.5), JAUNE);
  proche(p.en(0.5, 0.3), NOIR);
  projet('arrondi', [{ id: 'i', type: 'image', source: media('large.png'), debut: 0, duree: 1, arrondi: 0.2 }]);
  p = await vue('arrondi', 0);
  proche(p.en(0.5, 0.02), JAUNE);
  proche(p.en(0.01, 0.005), NOIR);

  projet('mouvement', [
    forme('fondu', '#ff0000', 0, 4, { hauteur: 0.2, y: 0.15, entree: { effet: 'fondu', duree: 1, courbe: 'lineaire' }, sortie: { effet: 'balayage-droite', duree: 1, courbe: 'lineaire' } }),
    forme('cle', '#00ff00', 0, 4, { largeur: 0.2, hauteur: 0.1, y: 0.5, cles: { x: [{ t: 0, v: 0.2 }, { t: 2, v: 0.8 }] } }),
    forme('glisse', '#0000ff', 0, 4, { hauteur: 0.2, y: 0.8, opacite: 0.5, entree: { effet: 'glisser-gauche', duree: 1, courbe: 'lineaire' } }),
  ]);
  p = await vue('mouvement', 0.5);
  proche(p.en(0.5, 0.15), [128, 0, 0], 8, 'fondu à mi-course');
  proche(p.en(0.35, 0.5), VERT, 8, 'clé à t=0,5');
  proche(p.en(0.25, 0.8), NOIR, 8, 'encore à droite');
  proche(p.en(0.75, 0.8), [0, 0, 128], 8, 'à moitié entré');
  p = await vue('mouvement', 3.5);
  proche(p.en(0.25, 0.15), NOIR, 8, 'effacé à gauche');
  proche(p.en(0.75, 0.15), ROUGE, 8, 'reste à droite');
  proche(p.en(0.8, 0.5), VERT, 8, 'dernière clé tenue');
});

test('texte long, flou, forme, fusion et dessin libre', async () => {
  projet('divers', [
    forme('fond', '#ff0000', 0, 2),
    forme('fusion', '#00ff00', 0, 2, { hauteur: 0.2, y: 0.1, fusion: 'screen', opacite: 1 }),
    forme('flou', '#ffffff', 0, 2, { largeur: 0.5, hauteur: 0.2, y: 0.4, flou: 0.05 }),
    { id: 'code', type: 'code', module: 'dessin.js', debut: 0, duree: 2, parametres: { c: '#0000ff' } },
    { id: 't', type: 'texte', texte: 'Unmotbeaucouptroplongpourtenirsuruneseulelignedutout et la suite du texte', taille: 0.09, y: 0.7, debut: 0, duree: 2 },
  ]);
  writeFileSync(join(dossierDe('divers'), 'dessin.js'),
    'export function dessiner(ctx, i) { ctx.fillStyle = i.parametres.c; ctx.fillRect(0, i.hauteur - 40, i.largeur * i.p, 40); ctx.globalAlpha = 0; }');
  const p = await vue('divers', 1);
  proche(p.en(0.5, 0.1), JAUNE, 8, 'fusion screen');
  const bord = p.en(0.25, 0.4);
  assert.ok(bord[1]! > 60 && bord[1]! < 200, `bord flouté attendu, vu ${bord}`);
  proche(p.en(0.25, 0.98), BLEU, 8, 'dessin libre');
  proche(p.en(0.75, 0.98), ROUGE, 8, 'dessin libre à mi-durée');
  projet('fond-flou', [forme('f', '#ffffff', 0, 1, { flou: 0.05 })]);
  const f = await vue('fond-flou', 0);
  for (const [x, y] of [[0, 0], [1, 1], [0, 0.5], [0.5, 1]] as const) proche(f.en(x, y), BLANC, 6, 'un fond flouté garde ses bords');
  // Le texte revient à la ligne sans toucher les bords.
  let blancs = 0;
  for (let y = 0.55; y < 0.85; y += 0.004) {
    proche(p.en(0, y), ROUGE, 8, 'bord gauche');
    proche(p.en(1, y), ROUGE, 8, 'bord droit');
    for (let x = 0.1; x < 0.9; x += 0.01) if (p.en(x, y).every((v) => v > 230)) blancs++;
  }
  assert.ok(blancs > 100, 'le texte doit être visible');
});

test('les sous-titres restent dans la zone sûre et surlignent le mot dit', async () => {
  const mots = ['Anticonstitutionnellement', 'voilà', 'un', 'sous-titre', '!'].map((texte, i) => ({ texte, debut: i, fin: i + 0.9 }));
  for (const modele of ['karaoke', 'classique', 'mot'] as const) {
    projet(`st-${modele}`, [forme('f', '#ffffff', 0, 5)], { sousTitres: { fichier: 'soustitres/fr.json', style: { modele } } });
    writeFileSync(join(dossierDe(`st-${modele}`), 'soustitres/fr.json'), JSON.stringify({ langue: 'fr', segments: [{ texte: '', debut: 0, fin: 5, mots }] }));
    for (const t of [0.5, 2.5]) {
      const p = await vue(`st-${modele}`, t);
      let sombres = 0, jaunes = 0;
      for (let y = 0; y < p.hauteur; y++) {
        for (let x = 0; x < p.largeur; x++) {
          const i = (y * p.largeur + x) * 3;
          const [r, g, b] = [p.brut[i]!, p.brut[i + 1]!, p.brut[i + 2]!];
          if (r > 200 && g > 200 && b < 150) jaunes++;
          if (r > 100) continue;
          sombres++;
          // Contour noir : lisible sur blanc, et jamais près des bords ni sous les boutons des plateformes.
          assert.ok(x > p.largeur * 0.04 && x < p.largeur * 0.96 && y > p.hauteur * 0.1 && y < p.hauteur * 0.8, `${modele} : pixel en ${x},${y}`);
        }
      }
      assert.ok(sombres > 200, `${modele} à ${t} s : sous-titre absent`);
      assert.equal(jaunes > 50, modele === 'karaoke', `${modele} : surlignage`);
    }
  }
  const ecrans = ecransDe({ langue: 'fr', segments: [{ texte: 'Prêt ? Oui , allons-y', debut: 0, fin: 2, mots: [] }] }, 3);
  assert.deepEqual(ecrans.map((e) => e.mots.map((m) => m.texte)), [['Prêt\u00a0?'], ['Oui,', 'allons-y']]);
});

test('le mixage baisse la musique sous la voix, boucle, normalise et couvre toute la durée', async () => {
  projet('son', [forme('f', '#000000', 0, 9)], {}, [
    { id: 'm', role: 'musique', source: media('musique.wav'), debut: 0, boucle: true, fonduSortie: 1 },
    { id: 'v', role: 'voix', source: media('voix.wav'), debut: 4 },
  ]);
  const r = await rendre('son');
  const grave = 'lowpass=f=300,lowpass=f=300,lowpass=f=300';
  const avant = await volume(r.fichier, 2.5, 3.5, grave);
  const pendant = await volume(r.fichier, 4.5, 5.5, grave);
  const apres = await volume(r.fichier, 7, 7.8, grave);
  assert.ok(avant - pendant > 6, `musique : ${avant} dB avant, ${pendant} dB pendant la voix`);
  assert.ok(Math.abs(avant - apres) < 2, `la musique revient : ${avant} puis ${apres} dB`);
  assert.ok((await volume(r.fichier, 8.9, 9)) < avant - 10, 'fondu de sortie');
  const { erreurs } = await lancer('ffmpeg', ['-hide_banner', '-i', r.fichier, '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  const resume = erreurs.slice(erreurs.lastIndexOf('Summary'));
  assert.ok(Math.abs(Number(/I:\s+(-?[\d.]+) LUFS/.exec(resume)![1]) + 14) < 1, resume);
  assert.ok(Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(resume)![1]) <= -1, resume);
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-show_entries', 'stream=duration', '-of', 'csv=p=0', r.fichier]);
  assert.deepEqual(sortie.toString().trim().split('\n'), ['9.000000', '9.000000']);
  // L'extrait porte le son du même passage.
  const e = await rendre('son', { de: 4, a: 5, sortie: join(dossier, 'extrait-son.mp4') });
  assert.ok(Math.abs((await volume(e.fichier, 0.3, 0.9, grave)) - (await volume(r.fichier, 4.3, 4.9, grave))) < 1.5);
});

test('le son d’une vidéo n’est entendu que si gain est donné', async () => {
  const v = (gain?: number): Calque => ({ id: 'v', type: 'video', source: media('rvb.mp4'), debut: 1, duree: 2, vitesse: 1.5, ...(gain === undefined ? {} : { gain }) });
  projet('muet', [v()]);
  projet('sonore', [v(0)]);
  assert.ok((await volume((await rendre('muet')).fichier, 1.2, 2.8)) < -80);
  const r = await rendre('sonore');
  assert.ok((await volume(r.fichier, 1.2, 2.8)) > -30);
  assert.ok((await volume(r.fichier, 0, 0.9)) < -60, 'silence avant le calque');
});

test('un média manquant est signalé avec son calque avant tout calcul', async () => {
  projet('manque', [
    { id: 'photo', type: 'image', source: 'medias/absente.png', debut: 0, duree: 1 },
    { id: 'faux', type: 'video', source: media('large.png') + '.absent', debut: 0, duree: 1 },
  ], {}, [{ id: 'nappe', role: 'ambiance', source: 'medias/nappe.wav', debut: 0 }]);
  await assert.rejects(rendre('manque'), (e: Error) => {
    assert.match(e.message, /calque « photo ».*medias\/absente\.png/);
    assert.match(e.message, /calque « faux »/);
    assert.match(e.message, /son « nappe ».*nappe\.wav/);
    return true;
  });
  assert.equal(existsSync(join(dossierDe('manque'), 'rendus', 'manque-320x568.mp4')), false);
});

test('une planche range plusieurs instants avec leur légende', async () => {
  const { fichier } = await apercu('couleurs', [1.5, 0.5]);
  assert.match(fichier, /planche\.png$/);
  const p = await pixels(fichier);
  assert.equal(p.largeur, 2 * (L + 12) + 12);
  proche(p.en(0.25, 0.4), [20, 100, 200], 6);
  proche(p.en(0.75, 0.4), [200, 50, 20], 6);
});

test('une vidéo parlante fait baisser la musique', async () => {
  await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=64x64:r=30:d=2', '-i', media('voix.wav'), '-shortest', '-pix_fmt', 'yuv420p', media('parlante.mp4')]);
  const ecart = async (nom: string, parle: boolean) => {
    projet(nom, [forme('f', '#000000', 0, 6), { id: 'v', type: 'video', source: media('parlante.mp4'), debut: 3, duree: 2, gain: 0, parle }], {}, [
      { id: 'm', role: 'musique', source: media('musique.wav'), debut: 0, boucle: true },
    ]);
    const { fichier } = await rendre(nom);
    const grave = 'lowpass=f=300,lowpass=f=300,lowpass=f=300';
    return (await volume(fichier, 1.5, 2.5, grave)) - (await volume(fichier, 3.5, 4.5, grave));
  };
  const [avec, sans] = await Promise.all([ecart('parlante', true), ecart('bruyante', false)]);
  assert.ok(avec > 6 && sans < 2, `baisse : ${avec} dB si elle parle, ${sans} dB sinon`);
});

test('une police garde ses vraies graisses et une police inconnue est refusée', async () => {
  const { fonte } = await import('../src/rendu/polices.ts');
  assert.match(fonte(800, 10, 'Anton'), /^400 /);
  assert.match(fonte(800, 10, 'Poppins'), /^800 /);
  assert.throws(() => fonte(400, 10, 'Police Imaginaire'), /Police inconnue/);
});

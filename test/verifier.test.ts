import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const dossier = mkdtempSync(join(tmpdir(), 'rude-verifier-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { verifier } = await import('../src/controle/verifier.ts');
const { regarder } = await import('../src/controle/regarder.ts');
const { controler } = await import('../src/controle/controle.ts');
const { etatPolices } = await import('../src/controle/docteur.ts');
const { creerProjet, dossierDe, ecrireJson } = await import('../src/noyau/projet.ts');
const { ffmpeg } = await import('../src/noyau/processus.ts');

// Des médias fabriqués une fois, recopiés dans chaque projet d'essai.
const communs = join(dossier, '_communs');
mkdirSync(communs);
const fabriquer = (nom: string, args: string[]) => ffmpeg([...args, join(communs, nom)]);
await Promise.all([
  fabriquer('court.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=2', '-pix_fmt', 'yuv420p']),
  fabriquer('petite.png', ['-f', 'lavfi', '-i', 'color=red:size=200x200', '-frames:v', '1']),
  fabriquer('grande.png', ['-f', 'lavfi', '-i', 'color=blue:size=1920x1080', '-frames:v', '1']),
  fabriquer('long.wav', ['-f', 'lavfi', '-i', 'sine=duration=20']),
  fabriquer('voix.wav', ['-f', 'lavfi', '-i', 'sine=duration=3']),
]);

let numero = 0;
async function conseils(contenu: Record<string, unknown>, format = 'youtube', medias: string[] = []) {
  const nom = `p${++numero}`;
  const p = creerProjet(nom, nom, format);
  for (const m of ['court.mp4', 'petite.png', 'grande.png', 'long.wav', 'voix.wav']) {
    if (medias.includes(m) || JSON.stringify(contenu).includes(m)) copyFileSync(join(communs, m), join(dossierDe(nom), 'medias', m));
  }
  ecrireJson(join(dossierDe(nom), 'projet.json'), { ...p, ...contenu });
  return (await verifier(nom)).conseils.join('\n');
}
const fond = (debut: number, duree: number, id = `fond${debut}`) => ({ id, type: 'forme', forme: 'rectangle', largeur: 1, hauteur: 1, couleur: '#123456', debut, duree });
const texte = (id: string, t: string, o: Record<string, unknown> = {}) => ({ id, type: 'texte', texte: t, debut: 0, duree: 4, ...o });
const son = (id: string, role: string, source: string, o: Record<string, unknown> = {}) => ({ id, role, source: `medias/${source}`, debut: 0, ...o });

describe('conseils de verifier', { concurrency: 4 }, () => {
  test('un montage propre ne reçoit aucun conseil', async () => {
    assert.equal(await conseils({
      calques: [fond(0, 2), { id: 'v', type: 'video', source: 'medias/court.mp4', debut: 2, duree: 2 }, texte('t', 'Un titre lisible', { y: 0.4 })],
      sons: [son('m', 'musique', 'long.wav', { fonduSortie: 1 }), son('v1', 'voix', 'voix.wav', { debut: 0.5 })],
    }), '');
  });

  test('les trous d’image sont trouvés à l’image près', async () => {
    const r = await conseils({ calques: [fond(0, 2), fond(3, 1), texte('t', 'Oui', { debut: 4, duree: 1 }), fond(4, 1, 'a'), fond(5.1, 1, 'b')], sons: [] });
    assert.match(r, /écran vide de 2\.00–3\.00 s/);
    assert.match(r, /écran vide de 5\.00–5\.10 s/);
    const flash = await conseils({ calques: [fond(0, 2, 'a'), fond(2.1, 2, 'b'), texte('t', 'Reste là', {})], sons: [] });
    assert.match(flash, /le fond apparaît de 2\.00–2\.10 s entre « a » et « b »/);
    assert.doesNotMatch(flash, /écran vide/);
  });

  test('un habillage partiel seul laisse l’écran vide, un carton ou un fond le remplit', async () => {
    const habillage = (id: string, nom: string, debut: number, parametres = {}) => ({ id, type: 'code', module: `rude:habillage/${nom}`, debut, duree: 2, parametres });
    const r = await conseils({ calques: [habillage('b', 'nom', 0), habillage('t', 'titre', 2), habillage('f', 'fond', 4), habillage('c', 'titre', 6, { style: 'contour' })], sons: [] });
    assert.match(r, /écran vide de 0\.00–2\.00 s/);
    assert.match(r, /écran vide de 6\.00–8\.00 s/);
    assert.doesNotMatch(r, /écran vide de [24]\./);
  });

  test('un plan qui entre ou sort sur du vide est signalé, pas un fondu voulu', async () => {
    const zoom = { entree: { effet: 'zoom', duree: 0.4 } }, sort = { sortie: { effet: 'iris', duree: 0.4 } };
    const r = await conseils({ calques: [
      { ...fond(0, 2, 'a'), entree: { effet: 'fondu', duree: 0.5 } }, { ...fond(2, 2, 'b'), ...zoom },
      { ...fond(4, 2, 'c'), ...sort }, fond(6, 2.4, 'd'),
      // Couvert : « d » finit après l'entrée de « e » ; fondu au noir puis depuis le noir : voulu.
      { ...fond(8, 2, 'e'), ...zoom }, { ...fond(10, 2, 'f'), sortie: { effet: 'fondu', duree: 0.5 } }, { ...fond(12, 2, 'g'), entree: { effet: 'fondu', duree: 0.5 }, sortie: { effet: 'fondu', duree: 0.5 } },
    ], sons: [] });
    assert.match(r, /« b ».*entre en « zoom ».*de 2\.00–2\.40 s.*prolongez « a » jusqu’à 2\.40 s/);
    assert.match(r, /« c ».*sort en « iris ».*avancez « d » à 5\.60 s/);
    assert.doesNotMatch(r, /calque « [aefg] »/);
  });

  test('vidéo trop courte, départ hors source, image trop petite', async () => {
    const r = await conseils({
      calques: [
        { id: 'fige', type: 'video', source: 'medias/court.mp4', debut: 0, duree: 3 },
        { id: 'loin', type: 'video', source: 'medias/court.mp4', debut: 3, duree: 1, depart: 5 },
        { id: 'boucle', type: 'video', source: 'medias/court.mp4', debut: 4, duree: 4, fin: 'boucler' },
        { id: 'pixel', type: 'image', source: 'medias/petite.png', debut: 8, duree: 2 },
        { id: 'nette', type: 'image', source: 'medias/grande.png', debut: 10, duree: 2 },
      ], sons: [son('s', 'voix', 'voix.wav', { depart: 4 })],
    });
    assert.match(r, /« fige ».*image figée pendant 1\.00 s/);
    assert.match(r, /« loin ».*hors de la source/);
    assert.match(r, /« pixel ».*agrandie 9\.6 fois/);
    assert.match(r, /son « s ».*hors de la source/);
    assert.doesNotMatch(r, /« boucle »|« nette »/);
  });

  test('texte : lecture, taille, cadre, zones du vertical', async () => {
    const r = await conseils({ calques: [
      fond(0, 4),
      texte('eclair', 'Une phrase bien trop longue pour être lue', { duree: 1 }),
      texte('lent', 'un deux trois quatre cinq six', { animation: 'mots', cadence: 1, y: 0.4 }),
      texte('minus', 'petit', { taille: 0.015, y: 0.3 }),
      texte('sorti', 'Au bord', { x: 0.98, y: 0.5 }),
      texte('enhaut', 'Trop haut', { y: 0.06 }),
      texte('enbas', 'Trop bas', { y: 0.9 }),
      texte('bon', 'Bien placé', { y: 0.55, entree: { effet: 'glisser-haut', duree: 0.5 } }),
    ], sons: [] }, 'short');
    assert.match(r, /« eclair ».*trop court pour lire/);
    assert.match(r, /« lent ».*n’apparaît jamais/);
    assert.match(r, /« minus ».*illisible/);
    assert.match(r, /« sorti ».*sort du cadre/);
    assert.match(r, /« enhaut ».*12 % du haut/);
    assert.match(r, /« enbas ».*20 % du bas/);
    assert.doesNotMatch(r, /« bon »/);
  });

  test('calques et clés incohérents', async () => {
    const r = await conseils({ duree: 4, calques: [
      { ...fond(0, 4, 'p'), entree: { effet: 'fondu', duree: 3 }, sortie: { effet: 'fondu', duree: 2 } },
      { ...fond(0, 2, 'k'), cles: { x: [{ t: 0, v: 0.5 }, { t: 5, v: 0.6 }] } },
      fond(9, 1, 'jamais'),
    ], sons: [] });
    assert.match(r, /« p ».*plus longues que le calque/);
    assert.match(r, /« k ».*clés après la fin/);
    assert.match(r, /« jamais ».*après la fin de la vidéo/);
  });

  test('sons : voix superposées, coupées, musique sans fondu', async () => {
    const r = await conseils({ duree: 6, calques: [fond(0, 6)], sons: [
      son('v1', 'voix', 'voix.wav'), son('v2', 'voix', 'voix.wav', { debut: 1 }), son('v3', 'voix', 'voix.wav', { debut: 4.5 }),
      son('mus', 'musique', 'long.wav'), son('tard', 'effet', 'voix.wav', { debut: 7 }),
    ] });
    assert.match(r, /« v1 » et « v2 » parlent ensemble/);
    assert.match(r, /son « v3 ».*coupé/);
    assert.match(r, /son « mus ».*fonduSortie/);
    assert.match(r, /son « tard ».*jamais entendu/);
  });

  test('sous-titres et texte au même endroit ; média inutilisé signalé', async () => {
    const nom = 'st';
    const p = creerProjet(nom, nom, 'short');
    copyFileSync(join(communs, 'petite.png'), join(dossierDe(nom), 'medias', 'oubliee.png'));
    ecrireJson(join(dossierDe(nom), 'soustitres', 'fr.json'), { langue: 'fr', segments: [{ texte: 'bonjour à tous', debut: 0, fin: 3, mots: [] }] });
    ecrireJson(join(dossierDe(nom), 'projet.json'), { ...p, calques: [fond(0, 4), texte('dessus', 'Titre gênant', { y: 0.68 }), texte('loin', 'Titre libre', { y: 0.3 })], sousTitres: { fichier: 'soustitres/fr.json' } });
    const r = (await verifier(nom)).conseils.join('\n');
    assert.match(r, /« dessus ».*sous-titres au même endroit/);
    assert.doesNotMatch(r, /« loin »/);
    assert.match(r, /info : 1 média.*oubliee\.png/);
  });

  test('ce qui ferait échouer le rendu fait échouer verifier', async () => {
    const image = { id: 'i', type: 'image', source: 'medias/grande.png', debut: 0, duree: 2 };
    const code = (module: string, o: Record<string, unknown> = {}) => ({ id: 'c', type: 'code', module, debut: 0, duree: 2, ...o });
    const cas: [Record<string, unknown>, RegExp][] = [
      [{ calques: [{ ...image, masque: { source: 'medias/absent.png' } }] }, /absent\.png/],
      [{ calques: [{ ...image, etalonnage: { lut: 'medias/absent.cube' } }] }, /absent\.cube/],
      [{ calques: [image], effets: { etalonnage: { lut: 'medias/global.cube' } } }, /global\.cube/],
      [{ calques: [code('vide.mjs')] }, /dessiner/],
      [{ calques: [code('rude:habillage/titre', { parametres: { police: 'Inconnue' } })] }, /Inconnue/],
      [{ calques: [{ ...fond(0, 2), couleur: 'rouge vif' }] }, /Couleurs invalides[\s\S]*rouge vif/],
      [{ calques: [texte('t', 'Oui', { degrade: { couleurs: ['#fff', '#12'] } })] }, /#12/],
    ];
    for (const [i, [contenu, attendu]] of cas.entries()) {
      const nom = `echec${i}`;
      const p = creerProjet(nom, nom, 'youtube');
      copyFileSync(join(communs, 'grande.png'), join(dossierDe(nom), 'medias', 'grande.png'));
      writeFileSync(join(dossierDe(nom), 'vide.mjs'), 'export const rien = 1;');
      ecrireJson(join(dossierDe(nom), 'projet.json'), { ...p, sons: [], ...contenu });
      await assert.rejects(verifier(nom), attendu, `cas ${i}`);
    }
  });

  test('un média absent reste un échec', async () => {
    const p = creerProjet('absent', 'x', 'short');
    ecrireJson(join(dossierDe('absent'), 'projet.json'), { ...p, calques: [{ id: 'i', type: 'image', source: 'medias/rien.png', debut: 0, duree: 1 }] });
    await assert.rejects(verifier('absent'), /Médias manquants/);
  });
});

describe('regarder', () => {
  // Rouge puis vert puis bleu, une seconde chacun.
  const rvb = join(communs, 'rvb.mp4');
  const couleurs = async (png: string, colonnes: number, n: number) => {
    const image = await loadImage(png);
    const x = createCanvas(image.width, image.height).getContext('2d');
    x.drawImage(image, 0, 0);
    const l = (image.width - 8) / colonnes - 8, lignes = Math.ceil(n / colonnes), h = (image.height - 8) / lignes - 36;
    return Array.from({ length: n }, (_, i) => {
      const [r, v, b] = x.getImageData(Math.round(8 + (i % colonnes) * (l + 8) + l / 2), Math.round(8 + Math.floor(i / colonnes) * (h + 36) + h / 2), 1, 1).data;
      return r! > 180 ? 'r' : v! > 90 ? 'v' : b! > 180 ? 'b' : '?';
    }).join('');
  };

  test('planche aux instants demandés, et avant/après chaque coupe', async () => {
    await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=1', '-f', 'lavfi', '-i', 'color=green:s=320x180:r=30:d=1', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=1',
      '-filter_complex', 'concat=n=3', '-pix_fmt', 'yuv420p', rvb]);
    const r = await regarder(rvb, { t: [0.5, 1.5, 2.5, 99], sortie: join(dossier, 't.png') });
    assert.equal(await couleurs(r.fichier, 4, 4), 'rvbb');
    const c = await regarder(rvb, { coupes: true, sortie: join(dossier, 'c.png') });
    assert.deepEqual(c.coupes, [1, 2]);
    assert.equal(await couleurs(c.fichier, 4, 4), 'rvvb');
    creerProjet('vu', 'vu', 'youtube');
    copyFileSync(rvb, join(dossierDe('vu'), 'medias', 'a.mp4'));
    const p = await regarder('vu', { source: 'medias/a.mp4', nombre: 3 });
    assert.match(p.fichier, /vu\/rendus\/a-regard\.png$/);
    assert.equal(await couleurs(p.fichier, 3, 3), 'rvb');
    await assert.rejects(regarder('vu'), /Aucun rendu/);
    // Un rendu de projet : les débuts de calques priment sur ce que l'image laisse voir, et tout est montré.
    const rendu = join(dossierDe('vu'), 'rendus', 'vu-1920x1080.mp4');
    copyFileSync(rvb, rendu);
    ecrireJson(join(dossierDe('vu'), 'projet.json'), { ...JSON.parse(readFileSync(join(dossierDe('vu'), 'projet.json'), 'utf8')), calques: [0, 0.5, 1.5, 2.5].map((debut, i) => ({ id: `p${i}`, type: 'video', source: 'medias/a.mp4', debut, duree: 0.5 })) });
    const q = await regarder(rendu, { coupes: true, nombre: 2 });
    assert.deepEqual(q.coupes, [0.5, 1.5, 2.5]);
    assert.equal(q.fichiers!.length, 2);
    assert.equal(await couleurs(q.fichiers![0]!, 4, 4), 'rrvv');
    assert.match(q.note!, /2 autre\(s\) saut\(s\).*1\.00, 2\.00/);
  });
});

describe('contrôle : éclairs, image et son', { concurrency: 4 }, () => {
  const video = async (nom: string, image: string, son = 'sine=frequency=1000:duration=4,volume=4dB,afade=t=out:st=3.5:d=0.5') => {
    const f = join(dossier, `${nom}.mp4`);
    await ffmpeg(['-f', 'lavfi', '-i', image, '-f', 'lavfi', '-i', son, '-t', '4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', f]);
    return f;
  };
  const mire = 'testsrc2=size=640x360:rate=30:duration=4';
  const problemes = async (f: Promise<string>, extrait = false) => (await controler(await f, { sonAttendu: true, extrait })).problemes.join('\n');

  test('rien à dire d’une vidéo saine', async () => {
    const r = await controler(await video('saine', mire), { sonAttendu: true });
    assert.deepEqual(r.problemes, []);
    assert.equal(r.mesures.ecretages, 0);
    assert.ok(r.mesures.clarte! > 60 && r.mesures.clarte! < 200);
  });

  const avis = async (f: Promise<string>) => {
    const r = await controler(await f, { sonAttendu: true });
    // Jamais parmi les motifs de refus (un noir complet en reste un, pour lui-même).
    assert.doesNotMatch(r.problemes.join(), /Clignotements|très sombre|très claire/);
    assert.equal(r.ok, r.problemes.length === 0);
    return r.avertissements.join('\n');
  };

  test('un stroboscope est repéré, pas deux éclairs isolés', async () => {
    const flash = (quand: string) => `color=black:s=640x360:r=30:d=4,drawbox=color=white:t=fill:enable='${quand}'`;
    assert.match(await avis(video('strobo', flash('between(t,1,2.5)*lt(mod(n,4),2)'))), /Clignotements dangereux.*de 1\.0\d s à 2\.[45]\d s/);
    assert.doesNotMatch(await avis(video('deux', flash('between(t,1,1.1)+between(t,3,3.1)'))), /Clignotements/);
  });

  test('image très sombre ou très claire', async () => {
    assert.match(await avis(video('sombre', 'color=0x0a0a0a:s=640x360:r=30:d=4')), /très sombre/);
    assert.match(await avis(video('claire', 'color=0xf6f6f6:s=640x360:r=30:d=4')), /très claire/);
  });

  test('écrêtage, canal muet et coupe brutale', async () => {
    assert.match(await problemes(video('sature', mire, 'sine=duration=4,volume=20dB,aformat=sample_fmts=s16,afade=t=out:st=3.5:d=0.5')), /écrêté/);
    assert.match(await problemes(video('gauche', mire, "sine=duration=4,aeval='val(0)|0':c=stereo,afade=t=out:st=3.5:d=0.5")), /Canal droit muet/);
    const brut = video('brut', mire, 'sine=duration=4,volume=4dB');
    assert.match(await problemes(brut), /coupé net à la dernière image/);
    assert.doesNotMatch(await problemes(brut, true), /coupé net/);
  });
});

test('le docteur repère une police abîmée', () => {
  assert.equal(etatPolices().ok, true);
  const d = join(dossier, 'polices');
  mkdirSync(d);
  writeFileSync(join(d, 'polices.json'), readFileSync(resolve(import.meta.dirname, '../polices/polices.json')));
  copyFileSync(resolve(import.meta.dirname, '../polices/Anton-Regular.ttf'), join(d, 'Anton-Regular.ttf'));
  const r = etatPolices(d);
  assert.equal(r.ok, false);
  assert.match(r.detail, /Poppins-Regular\.ttf/);
  assert.doesNotMatch(r.detail, /Anton/);
});

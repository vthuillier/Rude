import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import { after, test } from 'node:test';

const dossier = mkdtempSync(join(tmpdir(), 'rude-obs-'));
process.env.RUDE_PROJETS = join(dossier, 'projets');
process.env.RUDE_SILENCE = '1';
const config = (nom: string) => (process.env.RUDE_OBS_DOSSIER = join(dossier, nom));
config('neuve');
after(() => rmSync(dossier, { recursive: true, force: true }));

const obs = await import('../src/capture/obs.ts');
const { creerProjet, lireFiche } = await import('../src/noyau/projet.ts');
const { ffmpeg } = await import('../src/noyau/processus.ts');

const ferme = async () => false;
const websocketDe = () => JSON.parse(readFileSync(join(process.env.RUDE_OBS_DOSSIER!, 'plugin_config/obs-websocket/config.json'), 'utf8'));
const lire = (f: string) => readFileSync(join(process.env.RUDE_OBS_DOSSIER!, f), 'utf8');
const poser = (f: string, contenu: string) => {
  const chemin = join(process.env.RUDE_OBS_DOSSIER!, f);
  mkdirSync(join(chemin, '..'), { recursive: true });
  writeFileSync(chemin, contenu);
};

test('une configuration neuve est complète et l’assistant désactivé', async () => {
  config('neuve');
  const r = await obs.configurerObs({ enCours: ferme });
  assert.equal(r.ok, true);
  assert.deepEqual(obs.manquesConfiguration(), []);
  const ws = websocketDe();
  assert.equal(ws.server_enabled, true);
  assert.equal(ws.server_port, 4455);
  assert.ok(ws.server_password.length >= 20);
  assert.match(lire('basic/profiles/Rude/basic.ini'), /FPSCommon=30[\s\S]*RecFormat2=hybrid_mp4[\s\S]*RecEncoder=apple_h264/);
  assert.match(lire('basic/scenes/Rude.json'), /screen_capture[\s\S]*"display_uuid": "[0-9A-F-]{36}"/);
  assert.match(lire('user.ini'), /FirstRun=true/);
  // Relancée, même OBS ouvert, elle n'a plus rien à écrire.
  assert.deepEqual((await obs.configurerObs({ enCours: async () => true })).ajouts, []);
  assert.equal(websocketDe().server_password, ws.server_password);
});

test('la configuration de l’utilisateur est conservée', async () => {
  config('utilisateur');
  const user = '[Basic]\nProfile=Sans nom\nSceneCollection=Sans nom\n';
  const ws = JSON.stringify({ server_enabled: false, server_password: 'le-sien', server_port: 4999 });
  poser('user.ini', user);
  poser('plugin_config/obs-websocket/config.json', ws);
  await assert.rejects(obs.configurerObs({ enCours: async () => true }), /OBS est ouvert/);
  assert.equal(existsSync(join(process.env.RUDE_OBS_DOSSIER!, 'basic')), false);

  const r = await obs.configurerObs({ enCours: ferme });
  assert.equal(r.ok, false);
  assert.match(r.aFaire[0]!, /Activer le serveur WebSocket/);
  assert.equal(lire('user.ini'), user);
  assert.equal(lire('plugin_config/obs-websocket/config.json'), ws);
  assert.ok(lire('basic/profiles/Rude/basic.ini'));

  // Sur demande seulement, le serveur est activé ; mot de passe et port restent, l'original est sauvegardé.
  assert.equal((await obs.configurerObs({ activerServeur: true, enCours: ferme })).ok, true);
  assert.deepEqual([websocketDe().server_enabled, websocketDe().server_password, websocketDe().server_port], [true, 'le-sien', 4999]);
  assert.equal(lire('plugin_config/obs-websocket/config.json.avant-rude'), ws);
  assert.equal(lire('user.ini'), user);
});

test('un mot de passe manquant est ajouté', async () => {
  config('sans-mot-de-passe');
  poser('user.ini', '');
  poser('plugin_config/obs-websocket/config.json', JSON.stringify({ server_enabled: true, server_port: 4455 }));
  assert.equal((await obs.configurerObs({ enCours: ferme })).ok, true);
  assert.ok(websocketDe().server_password);
});

test('la dernière réponse de macOS est lue dans le journal d’OBS', () => {
  config('journal');
  assert.equal(obs.permissionEcran(), null);
  poser('logs/2026-01-01.txt', '[macOS] Permission for screen capture denied.');
  assert.equal(obs.permissionEcran(), false);
  poser('logs/2026-01-02.txt', '[macOS] Permission for screen capture granted.');
  assert.equal(obs.permissionEcran(), true);
});

// ─── Faux serveur obs-websocket ─────────────────────────────────────────────

function trame(texte: string): Buffer {
  const d = Buffer.from(texte);
  const tete = d.length < 126 ? Buffer.from([0x81, d.length]) : Buffer.from([0x81, 126, d.length >> 8, d.length & 255]);
  return Buffer.concat([tete, d]);
}

/** Trames du client : masquées, courtes, en un seul morceau. */
function recevoir(prise: Duplex, surTexte: (t: string) => void) {
  let tampon = Buffer.alloc(0);
  prise.on('data', (d: Buffer) => {
    tampon = Buffer.concat([tampon, d]);
    while (tampon.length >= 2) {
      let n = tampon[1]! & 127;
      let p = 2;
      if (n === 126) { if (tampon.length < 4) return; n = tampon.readUInt16BE(2); p = 4; }
      if (tampon.length < p + 4 + n) return;
      const masque = tampon.subarray(p, p + 4);
      const charge = Buffer.from(tampon.subarray(p + 4, p + 4 + n).map((o, i) => o ^ masque[i % 4]!));
      const code = tampon[0]! & 15;
      tampon = tampon.subarray(p + 4 + n);
      if (code === 8) return void prise.end(Buffer.from([0x88, 0]));
      surTexte(charge.toString());
    }
  });
}

async function fauxObs(motDePasse: string, repondre: (type: string, d: any) => object) {
  const serveur = createServer();
  const prises = new Set<Duplex>();
  serveur.on('upgrade', (req, prise) => {
    prises.add(prise);
    prise.on('error', () => {});
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    prise.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const envoyer = (op: number, d: object) => prise.write(trame(JSON.stringify({ op, d })));
    envoyer(0, { rpcVersion: 1, authentication: { salt: 'sel', challenge: 'defi' } });
    recevoir(prise, (texte) => {
      const { op, d } = JSON.parse(texte);
      if (op === 1) {
        if (d.authentication === obs.authentification(motDePasse, 'sel', 'defi')) envoyer(2, { negotiatedRpcVersion: 1 });
        else { const c = Buffer.from([0x88, 2, 0, 0]); c.writeUInt16BE(4009, 2); prise.end(c); }
      } else {
        envoyer(7, { requestType: d.requestType, requestId: d.requestId, requestStatus: { result: true, code: 100 }, responseData: repondre(d.requestType, d.requestData) });
      }
    });
  });
  await new Promise<void>((ok) => serveur.listen(0, '127.0.0.1', ok));
  const { port } = serveur.address() as AddressInfo;
  return { port, fermer: () => { for (const p of prises) p.destroy(); serveur.close(); } };
}

test('capture complète : authentification, profil rétabli, fichier copié avec sa fiche', async () => {
  config('capture');
  const sortie = join(dossier, 'obs-sortie.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'color=red:size=320x180:rate=30:duration=1', '-pix_fmt', 'yuv420p', sortie]);
  let actif = false;
  let profil = 'Sans nom';
  let collection = 'Sans nom';
  const demandes: string[] = [];
  let largeurEcran = 0; // source d'écran sans image tant qu'elle ne vise aucun écran
  const faux = await fauxObs('secret', (type, d) => {
    demandes.push(type);
    if (type === 'GetRecordStatus') return { outputActive: actif, outputDuration: 1000 };
    if (type === 'GetSceneItemList') return { sceneItems: [{ sourceName: 'Écran (Rude)', sceneItemTransform: { sourceWidth: largeurEcran } }] };
    if (type === 'SetInputSettings') { assert.match(d.inputSettings.display_uuid, /^[0-9A-F-]{36}$/); largeurEcran = 2560; }
    if (type === 'GetProfileList') return { currentProfileName: profil, profiles: ['Sans nom', 'Rude'] };
    if (type === 'GetSceneCollectionList') return { currentSceneCollectionName: collection, sceneCollections: ['Sans nom', 'Rude'] };
    if (type === 'SetCurrentProfile') profil = d.profileName;
    if (type === 'SetCurrentSceneCollection') collection = d.sceneCollectionName;
    if (type === 'StartRecord') actif = true;
    if (type === 'StopRecord') { actif = false; return { outputPath: sortie }; }
    return {};
  });
  try {
    poser('plugin_config/obs-websocket/config.json', JSON.stringify({ server_enabled: true, server_password: 'faux', server_port: faux.port }));
    await assert.rejects(obs.ouvrir(), /refuse le mot de passe/);
    poser('plugin_config/obs-websocket/config.json', JSON.stringify({ server_enabled: true, server_password: 'secret', server_port: faux.port }));

    // Écran refusé par macOS : rien ne démarre et le profil revient.
    poser('logs/1.txt', 'Permission for screen capture denied.');
    creerProjet('essai', 'Essai', 'youtube');
    await assert.rejects(obs.demarrerCapture(), /n’autorise pas/);
    assert.deepEqual([profil, collection, actif], ['Sans nom', 'Sans nom', false]);

    poser('logs/2.txt', 'Permission for screen capture granted.');
    await obs.demarrerCapture();
    assert.deepEqual([profil, collection, actif], ['Rude', 'Rude', true]);
    assert.equal((await obs.etatObs()).enregistrement, true);
    await assert.rejects(obs.demarrerCapture(), /déjà en cours/);

    const media = await obs.arreterCapture('essai', 'Ma démo.mp4');
    assert.equal(media.source, 'medias/ma-demo.mp4');
    assert.equal(media.largeur, 320);
    assert.ok(existsSync(media.chemin) && existsSync(sortie));
    assert.equal(lireFiche(media.chemin)?.outil, 'obs');
    assert.deepEqual([profil, collection], ['Sans nom', 'Sans nom']);
    await assert.rejects(obs.arreterCapture('essai', 'encore'), /Aucun enregistrement/);
    assert.ok(demandes.includes('SetCurrentProgramScene') && demandes.includes('SetInputSettings'));
  } finally { faux.fermer(); }
});

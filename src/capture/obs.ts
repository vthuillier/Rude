// Capture d'écran avec OBS, piloté par obs-websocket v5 (intégré à OBS).
// La configuration de l'utilisateur n'est jamais réécrite : Rude ajoute son profil et sa collection.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { dossierProjets, lireConfig } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, lancer, sonder } from '../noyau/processus.ts';
import { ecrireFiche, ecrireJson, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';

/** Nom du profil, de la collection et de la scène. */
export const NOM = 'Rude';

/** Les tests déplacent la configuration d'OBS avec RUDE_OBS_DOSSIER. */
export const dossierObs = () => process.env.RUDE_OBS_DOSSIER ?? join(homedir(), 'Library/Application Support/obs-studio');

const fichiers = () => {
  const d = dossierObs();
  return {
    websocket: join(d, 'plugin_config/obs-websocket/config.json'),
    profil: join(d, 'basic/profiles', NOM, 'basic.ini'),
    collection: join(d, 'basic/scenes', `${NOM}.json`),
    utilisateur: join(d, 'user.ini'),
    global: join(d, 'global.ini'),
  };
};

interface ReglagesWebsocket {
  server_enabled?: boolean; auth_required?: boolean; server_port?: number; server_password?: string; first_load?: boolean; alerts_enabled?: boolean;
}

function lireWebsocket(): ReglagesWebsocket | null {
  const f = fichiers().websocket;
  if (!existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')) as ReglagesWebsocket; }
  catch { throw new ErreurRude(`Configuration WebSocket d’OBS illisible : ${f}`); }
}

export async function obsEnCours(): Promise<boolean> {
  try { await lancer('pgrep', ['-x', 'OBS'], { delaiMs: 3000 }); return true; } catch { return false; }
}

const SERVEUR = 'serveur WebSocket activé';
const GESTE_SERVEUR = 'Dans OBS : Outils > Paramètres du serveur WebSocket > cocher « Activer le serveur WebSocket », puis OK.';
const motDePasseManquant = (ws: ReglagesWebsocket | null) => !ws?.server_password && ws?.auth_required !== false;

/** Ce qui manque pour que Rude puisse piloter OBS ; liste vide si tout est prêt. */
export function manquesConfiguration(): string[] {
  const f = fichiers();
  const ws = lireWebsocket();
  return [
    ...(existsSync(f.profil) ? [] : [`profil « ${NOM} »`]),
    ...(existsSync(f.collection) ? [] : [`collection « ${NOM} »`]),
    ...(ws?.server_enabled ? [] : [SERVEUR]),
    ...(motDePasseManquant(ws) ? ['mot de passe WebSocket'] : []),
  ];
}

const ini = (sections: Record<string, Record<string, string | number | boolean>>) =>
  Object.entries(sections).map(([s, v]) => `[${s}]\n${Object.entries(v).map(([c, x]) => `${c}=${x}\n`).join('')}`).join('\n');

const profil = () => ini({
  General: { Name: NOM },
  Video: { BaseCX: 1920, BaseCY: 1080, OutputCX: 1920, OutputCY: 1080, FPSType: 0, FPSCommon: 30, ColorFormat: 'NV12', ColorSpace: 709, ColorRange: 'Partial' },
  Audio: { SampleRate: 48000, ChannelSetup: 'Stereo' },
  Output: { Mode: 'Simple', FilenameFormatting: 'Rude %CCYY-%MM-%DD %hh-%mm-%ss' },
  // Hors du SSD externe : OBS n'a pas à demander l'accès aux volumes amovibles.
  SimpleOutput: { FilePath: join(homedir(), 'Movies'), RecFormat2: 'hybrid_mp4', RecQuality: 'Small', RecEncoder: 'apple_h264', RecAudioEncoder: 'aac', ABitrate: 192 },
});

const NOM_ECRAN = `Écran (${NOM})`;

/**
 * Identifiant de l'écran principal, sans lequel la capture d'OBS reste noire. Demandé à macOS :
 * interroger OBS (GetInputPropertiesListPropertyItems sur screen_capture) fait planter OBS 33.0.3.
 */
export async function uuidEcran(): Promise<string> {
  const script = 'ObjC.import("CoreGraphics");'
    + 'ObjC.bindFunction("CGMainDisplayID",["unsigned int",[]]);'
    + 'ObjC.bindFunction("CGDisplayCreateUUIDFromDisplayID",["void *",["unsigned int"]]);'
    + 'ObjC.bindFunction("CFUUIDCreateString",["id",["void *","void *"]]);'
    + 'ObjC.unwrap($.CFUUIDCreateString(null,$.CGDisplayCreateUUIDFromDisplayID($.CGMainDisplayID())))';
  return (await lancer('osascript', ['-l', 'JavaScript', '-e', script], { delaiMs: 10_000 })).sortie.toString().trim();
}

function collection(affichage: string) {
  const ecran = randomUUID();
  return {
    name: NOM,
    current_scene: NOM,
    current_program_scene: NOM,
    scene_order: [{ name: NOM }],
    groups: [],
    sources: [
      { id: 'screen_capture', versioned_id: 'screen_capture', name: NOM_ECRAN, uuid: ecran, settings: { type: 0, show_cursor: true, display_uuid: affichage } },
      {
        id: 'scene', versioned_id: 'scene', name: NOM, uuid: randomUUID(),
        settings: {
          id_counter: 1,
          // L'écran, quelle que soit sa définition, est ajusté dans le cadre 1920x1080.
          items: [{ name: NOM_ECRAN, source_uuid: ecran, id: 1, visible: true, align: 5, pos: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, bounds_type: 2, bounds_align: 0, bounds: { x: 1920, y: 1080 } }],
        },
      },
    ],
  };
}

export interface Configuration { ok: boolean; dossier: string; ajouts: string[]; aFaire: string[] }

/**
 * Prépare OBS pour Rude. N'ajoute que ce qui manque, et seulement OBS fermé (ouvert, il réécrirait ses fichiers en quittant).
 * Dans une configuration déjà réglée par l'utilisateur, le serveur WebSocket n'est activé que sur demande (`activerServeur`).
 */
export async function configurerObs(options: { activerServeur?: boolean; enCours?: () => Promise<boolean> } = {}): Promise<Configuration> {
  const dossier = dossierObs();
  const f = fichiers();
  const ws = lireWebsocket();
  const neuve = !existsSync(f.utilisateur) && !existsSync(f.global);
  const activer = !ws?.server_enabled && (options.activerServeur === true || neuve || ws === null);
  const manques = manquesConfiguration();
  const ajouts = manques.filter((m) => m !== SERVEUR || activer);
  const aFaire = manques.includes(SERVEUR) && !activer ? [GESTE_SERVEUR] : [];
  if (!ajouts.length) return { ok: !aFaire.length, dossier, ajouts, aFaire };
  if (await (options.enCours ?? obsEnCours)()) {
    throw new ErreurRude(`OBS est ouvert, sa configuration ne peut pas être modifiée (manque : ${ajouts.join(', ')})`, 'Quittez OBS (⌘Q), puis lancez « rude obs configurer ».');
  }
  const ecrire = (fichier: string, contenu: string) => {
    mkdirSync(dirname(fichier), { recursive: true });
    writeFileSync(fichier, contenu);
  };

  if (activer || motDePasseManquant(ws)) {
    if (ws) copyFileSync(f.websocket, `${f.websocket}.avant-rude`);
    mkdirSync(dirname(f.websocket), { recursive: true });
    ecrireJson(f.websocket, {
      alerts_enabled: false,
      first_load: false,
      auth_required: true,
      server_port: Number(new URL(lireConfig().obs.url).port),
      ...ws,
      ...(activer ? { server_enabled: true, auth_required: true, first_load: false } : {}),
      // Un mot de passe existant est gardé.
      server_password: ws?.server_password || randomBytes(18).toString('base64url'),
    });
    chmodSync(f.websocket, 0o600);
  }
  if (!existsSync(f.profil)) ecrire(f.profil, profil());
  if (!existsSync(f.collection)) ecrire(f.collection, JSON.stringify(collection(await uuidEcran()), null, 2));
  if (neuve) {
    // Premier lancement : ni assistant de configuration, ni fenêtre d'autorisations.
    ecrire(f.utilisateur, ini({
      General: { FirstRun: true, ConfirmOnExit: false, MacOSPermissionsDialogLastShown: 1 },
      Basic: { Profile: NOM, ProfileDir: NOM, SceneCollection: NOM, SceneCollectionFile: NOM },
    }));
  }
  return { ok: !aFaire.length, dossier, ajouts, aFaire };
}

// ─── obs-websocket v5 ────────────────────────────────────────────────────────

const sha = (t: string) => createHash('sha256').update(t).digest('base64');
export const authentification = (motDePasse: string, sel: string, defi: string) => sha(sha(motDePasse + sel) + defi);

export class RequeteRefusee extends ErreurRude {
  readonly code: number;
  constructor(type: string, code: number, commentaire = '') {
    super(`OBS refuse ${type} (code ${code}) ${commentaire}`.trim());
    this.code = code;
  }
}

export interface Connexion {
  requete<T = Record<string, unknown>>(type: string, donnees?: Record<string, unknown>): Promise<T>;
  fermer(): void;
}

interface Message { op: number; d: Record<string, any> }

export function connecter(url: string, motDePasse: string, delaiMs = 5000): Promise<Connexion> {
  return new Promise((ok, echec) => {
    const socket = new WebSocket(url);
    const attentes = new Map<string, { ok: (v: any) => void; echec: (e: Error) => void; minuteur: NodeJS.Timeout }>();
    let numero = 0;
    const abandon = (message: string) => {
      clearTimeout(minuteur);
      const erreur = new ErreurRude(message);
      echec(erreur);
      for (const a of attentes.values()) { clearTimeout(a.minuteur); a.echec(erreur); }
      attentes.clear();
    };
    const minuteur = setTimeout(() => { abandon(`OBS ne répond pas sur ${url}`); socket.close(); }, delaiMs);
    const envoyer = (op: number, d: object) => socket.send(JSON.stringify({ op, d }));

    socket.addEventListener('error', () => abandon(`OBS injoignable sur ${url}`));
    socket.addEventListener('close', (e) => abandon(e.code === 4009 ? 'OBS refuse le mot de passe WebSocket' : `OBS a fermé la connexion (${e.code})`));
    socket.addEventListener('message', (e) => {
      const { op, d } = JSON.parse(String(e.data)) as Message;
      if (op === 0) {
        const a = d.authentication as { salt: string; challenge: string } | undefined;
        envoyer(1, { rpcVersion: 1, eventSubscriptions: 0, ...(a ? { authentication: authentification(motDePasse, a.salt, a.challenge) } : {}) });
      } else if (op === 2) {
        clearTimeout(minuteur);
        ok({
          requete: <T>(requestType: string, requestData?: Record<string, unknown>) => new Promise<T>((bien, mal) => {
            if (socket.readyState !== WebSocket.OPEN) return mal(new ErreurRude('Connexion à OBS perdue'));
            const requestId = String(++numero);
            const garde = setTimeout(() => { attentes.delete(requestId); mal(new ErreurRude(`OBS n’a pas répondu à ${requestType}`)); }, delaiMs);
            attentes.set(requestId, { ok: bien, echec: mal, minuteur: garde });
            envoyer(6, { requestType, requestId, ...(requestData ? { requestData } : {}) });
          }),
          fermer: () => socket.close(1000),
        });
      } else if (op === 7) {
        const a = attentes.get(d.requestId);
        if (!a) return;
        attentes.delete(d.requestId);
        clearTimeout(a.minuteur);
        if (d.requestStatus.result) a.ok(d.responseData ?? {});
        else a.echec(new RequeteRefusee(d.requestType, d.requestStatus.code, d.requestStatus.comment));
      }
    });
  });
}

/** Le mot de passe et le port sont relus à chaque fois dans la configuration d'OBS. */
export function ouvrir(delaiMs?: number): Promise<Connexion> {
  const ws = lireWebsocket();
  const url = new URL(lireConfig().obs.url);
  if (ws?.server_port) url.port = String(ws.server_port);
  return connecter(url.href, ws?.server_password ?? '', delaiMs);
}

// ─── Capture ─────────────────────────────────────────────────────────────────

/** Dernière réponse de macOS notée par OBS dans son journal ; null si inconnue. */
export function permissionEcran(): boolean | null {
  const dossier = join(dossierObs(), 'logs');
  if (!existsSync(dossier)) return null;
  const dernier = readdirSync(dossier).filter((n) => n.endsWith('.txt')).sort().at(-1);
  if (!dernier) return null;
  const avis = [...readFileSync(join(dossier, dernier), 'utf8').matchAll(/Permission for screen capture (granted|denied)/g)].at(-1);
  return avis ? avis[1] === 'granted' : null;
}

export const AIDE_ECRAN = 'Réglages Système > Confidentialité et sécurité > Enregistrement de l’écran et audio système : autorisez OBS, puis quittez OBS et relancez-le.';

export interface EtatObs {
  installe: boolean; configure: boolean; enCours: boolean; joignable: boolean; enregistrement: boolean;
  duree?: number; autorisationEcran: boolean | null; detail: string;
}

export async function etatObs(): Promise<EtatObs> {
  const etat: EtatObs = { installe: false, configure: false, enCours: false, joignable: false, enregistrement: false, autorisationEcran: null, detail: '' };
  try {
    etat.installe = existsSync(join(lireConfig().obs.application, 'Contents/MacOS/OBS'));
    etat.enCours = await obsEnCours();
    etat.autorisationEcran = permissionEcran();
    const manques = manquesConfiguration();
    etat.configure = !manques.length;
    try {
      const c = await ouvrir(2000);
      try {
        const r = await c.requete<{ outputActive: boolean; outputDuration: number }>('GetRecordStatus');
        etat.joignable = true;
        etat.enregistrement = r.outputActive;
        if (r.outputActive) etat.duree = r.outputDuration / 1000;
      } finally { c.fermer(); }
    } catch (e) {
      etat.detail = etat.enCours ? messageDe(e) : 'OBS non lancé (Rude le lance au besoin)';
    }
    if (!etat.installe) etat.detail = 'OBS absent';
    else if (manques.length) etat.detail = `à configurer : ${manques.join(', ')}`;
    else if (etat.joignable) etat.detail = etat.enregistrement ? 'enregistrement en cours' : 'OBS prêt';
  } catch (e) { etat.detail = messageDe(e); }
  return etat;
}

/** OBS répond « pas prêt » (207) pendant son démarrage et les changements de collection. */
async function quandPret<T>(c: Connexion, type: string, donnees?: Record<string, unknown>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await c.requete<T>(type, donnees); }
    catch (e) {
      if (!(e instanceof RequeteRefusee && e.code === 207) || i >= 60) throw e;
      await attendre(250);
    }
  }
}

/** Vérifie que la source d'écran livre des images ; sinon (écran changé), la vise sur l'écran principal. */
export async function preparerEcran(c: Connexion, essais = 20): Promise<void> {
  type Elements = { sceneItems: { sourceName: string; sceneItemTransform: { sourceWidth: number } }[] };
  for (let i = 0; i < essais; i++) {
    const { sceneItems = [] } = await quandPret<Elements>(c, 'GetSceneItemList', { sceneName: NOM });
    const ecran = sceneItems.find((e) => e.sourceName === NOM_ECRAN);
    // Source retirée ou remplacée par l'utilisateur : sa scène lui appartient.
    if (!ecran || ecran.sceneItemTransform.sourceWidth > 0) return;
    if (i === 2) await quandPret(c, 'SetInputSettings', { inputName: NOM_ECRAN, inputSettings: { display_uuid: await uuidEcran() } });
    await attendre(250);
  }
  throw new ErreurRude('La capture d’écran d’OBS ne donne aucune image : l’enregistrement serait noir', AIDE_ECRAN);
}

async function lancerObs(): Promise<Connexion> {
  const { aFaire } = await configurerObs();
  if (aFaire.length) throw new ErreurRude('Le serveur WebSocket d’OBS est désactivé', GESTE_SERVEUR);
  const application = lireConfig().obs.application;
  if (!existsSync(application)) throw new ErreurRude(`OBS absent : ${application}`);
  dire('lancement d’OBS, masqué');
  await lancer('open', ['-g', '-j', '-a', application, '--args', '--minimize-to-tray', '--disable-updater', '--disable-missing-files-check'], { delaiMs: 15_000 });
  const limite = Date.now() + 40_000;
  for (;;) {
    try { return await ouvrir(2000); }
    catch (e) {
      if (Date.now() > limite) throw new ErreurRude(`OBS lancé mais injoignable : ${messageDe(e)}`, 'Affichez OBS : une boîte de dialogue attend peut-être une réponse.');
      await attendre(500);
    }
  }
}

/** Profil et collection de l'utilisateur, à remettre en place après la capture. */
const fichierRetour = () => join(dossierProjets(), '.capture.json');
interface Retour { profil: string; collection: string }

async function retablir(c: Connexion): Promise<void> {
  if (!existsSync(fichierRetour())) return;
  try {
    const r = JSON.parse(readFileSync(fichierRetour(), 'utf8')) as Retour;
    await quandPret(c, 'SetCurrentProfile', { profileName: r.profil });
    await quandPret(c, 'SetCurrentSceneCollection', { sceneCollectionName: r.collection });
    unlinkSync(fichierRetour());
  } catch (e) { dire(`profil précédent non rétabli : ${messageDe(e)}`); }
}

export async function demarrerCapture(options: { scene?: string } = {}): Promise<{ ok: true; scene: string }> {
  const scene = options.scene ?? NOM;
  let c: Connexion;
  try { c = await ouvrir(2000); }
  catch (e) {
    if (await obsEnCours()) {
      throw new ErreurRude(`OBS est ouvert mais ne se laisse pas piloter : ${messageDe(e)}`, `${GESTE_SERVEUR} Ou quittez OBS (⌘Q) et relancez la capture.`);
    }
    c = await lancerObs();
  }
  try {
    if ((await quandPret<{ outputActive: boolean }>(c, 'GetRecordStatus')).outputActive) throw new ErreurRude('Un enregistrement est déjà en cours', 'Arrêtez-le d’abord.');
    const profils = await quandPret<{ currentProfileName: string; profiles: string[] }>(c, 'GetProfileList');
    const collections = await quandPret<{ currentSceneCollectionName: string; sceneCollections: string[] }>(c, 'GetSceneCollectionList');
    if (!profils.profiles.includes(NOM) || !collections.sceneCollections.includes(NOM)) {
      throw new ErreurRude(`OBS ne connaît pas encore le profil ou la collection « ${NOM} »`, 'Quittez OBS (⌘Q), puis relancez la capture.');
    }
    const retour: Retour = { profil: profils.currentProfileName, collection: collections.currentSceneCollectionName };
    if (retour.profil !== NOM || retour.collection !== NOM) {
      mkdirSync(dossierProjets(), { recursive: true });
      ecrireJson(fichierRetour(), retour);
    }
    try {
      if (retour.profil !== NOM) await quandPret(c, 'SetCurrentProfile', { profileName: NOM });
      if (retour.collection !== NOM) await quandPret(c, 'SetCurrentSceneCollection', { sceneCollectionName: NOM });
      await quandPret(c, 'SetCurrentProgramScene', { sceneName: scene });
      // Sans cette autorisation OBS enregistrerait un écran noir. Une scène d'essai ne filme pas l'écran.
      if (scene === NOM && permissionEcran() === false) throw new ErreurRude('macOS n’autorise pas OBS à enregistrer l’écran', AIDE_ECRAN);
      if (scene === NOM) await preparerEcran(c);
      await quandPret(c, 'StartRecord');
      for (let i = 0; i < 20; i++) {
        await attendre(250);
        if ((await quandPret<{ outputActive: boolean }>(c, 'GetRecordStatus')).outputActive) return { ok: true, scene };
      }
      throw new ErreurRude('OBS n’a pas démarré l’enregistrement', 'Affichez OBS : son message indique la cause.');
    } catch (e) {
      await retablir(c); // un démarrage raté ne laisse pas OBS sur le profil de Rude
      throw e;
    }
  } finally { c.fermer(); }
}

export async function arreterCapture(nom: string, fichier: string): Promise<Media> {
  lireProjet(nom); // échoue avant d'arrêter quoi que ce soit si le projet n'existe pas
  let c: Connexion;
  try { c = await ouvrir(); }
  catch (e) { throw new ErreurRude(`Impossible d’arrêter la capture : ${messageDe(e)}`, 'Vérifiez qu’OBS est toujours ouvert.'); }
  let origine: string;
  try {
    if (!(await quandPret<{ outputActive: boolean }>(c, 'GetRecordStatus')).outputActive) throw new ErreurRude('Aucun enregistrement en cours');
    origine = (await quandPret<{ outputPath: string }>(c, 'StopRecord')).outputPath;
    // Fin d'écriture : sortie inactive et taille immobile.
    let taille = -1;
    for (let i = 0; ; i++) {
      await attendre(400);
      const actif = (await quandPret<{ outputActive: boolean }>(c, 'GetRecordStatus')).outputActive;
      const t = existsSync(origine) ? statSync(origine).size : 0;
      if (!actif && t > 0 && t === taille) break;
      if (i > 150) throw new ErreurRude(`OBS n’a pas fini d’écrire ${origine}`);
      taille = t;
    }
    await retablir(c);
  } finally { c.fermer(); }

  const extension = extname(origine).slice(1).toLowerCase() || 'mp4';
  const media = nouveauMedia(nom, fichier.replace(/^.*\//, '').replace(/\.[a-z0-9]{2,4}$/i, ''), extension);
  await copyFile(origine, media.chemin);
  const infos = await sonder(media.chemin);
  const mesures = { duree: infos.duree, ...(infos.video ? { largeur: infos.video.largeur, hauteur: infos.video.hauteur } : {}) };
  ecrireFiche(media.chemin, { fichier: media.relatif, outil: 'obs', cree: new Date().toISOString(), ...mesures, demande: { origine } });
  return { source: media.relatif, chemin: media.chemin, ...mesures };
}

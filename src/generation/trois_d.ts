// Image vers modèle 3D (TripoSR) et scènes 3D animées (Blender).
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { DOSSIER_HF, lireConfig, RACINE } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer, sonder } from '../noyau/processus.ts';
import { cheminMedia, dossierDe, ecrireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import { avecVerrou } from '../noyau/verrou.ts';
import { detourer, retoucherImage } from './atelier.ts';
import { calculerGestes } from './gestes.ts';
import { calculerVisage } from './visage.ts';

export const MOUVEMENTS = ['fixe', 'balancier', 'orbite', 'approche', 'recul', 'flottement', 'tourniquet', 'travelling'] as const;
export const QUALITES_SCENE = ['rapide', 'standard', 'haute'] as const;
export const AMBIANCES = ['studio', 'neon', 'coucher', 'nuit', 'clair'] as const;

const PYTHON = join(RACINE, 'python/trois_d/.venv/bin/python');
const TRIPOSR = join(RACINE, 'outils/TripoSR');
const TRIPOSG = join(RACINE, 'outils/TripoSG');

export const QUALITES_MODELE = ['haute', 'rapide'] as const;

/** Les programmes écrivent « rude:message » sur stderr pour la progression. */
const relayer = (ligne: string) => { if (ligne.startsWith('rude:')) dire(ligne.slice(5)); };

async function dansUnDossierProvisoire<T>(action: (dossier: string) => Promise<T>): Promise<T> {
  const dossier = mkdtempSync(join(tmpdir(), 'rude-3d-'));
  try { return await action(dossier); } finally { rmSync(dossier, { recursive: true, force: true }); }
}

function existant(nom: string, source: string, quoi: string): string {
  const chemin = cheminMedia(nom, source);
  if (!existsSync(chemin)) throw new ErreurRude(`${quoi} introuvable : ${source}`);
  return chemin;
}

/** Une image RGBA entièrement opaque n'est pas détourée. */
export async function aDeLaTransparence(chemin: string): Promise<boolean> {
  if (!(await sonder(chemin)).video?.alpha) return false;
  const { sortie } = await ffmpeg(['-i', chemin, '-frames:v', '1', '-vf', 'format=rgba,alphaextract,scale=256:256', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']);
  return sortie.filter((a) => a < 128).length > sortie.length * 0.01;
}

const ENV_PYTHON = { HF_HOME: DOSSIER_HF, HF_HUB_OFFLINE: '1', PYTORCH_ENABLE_MPS_FALLBACK: '1', PYTHONDONTWRITEBYTECODE: '1' };

/** Lance un script de python/trois_d et rend le JSON de sa dernière ligne. */
async function python<T>(script: string, dossier: string, demande: Record<string, unknown>): Promise<T> {
  const fichier = join(dossier, 'demande.json');
  writeFileSync(fichier, JSON.stringify(demande));
  const { sortie } = await lancer(PYTHON, [join(RACINE, 'python/trois_d', script), fichier], { env: ENV_PYTHON, surLigne: relayer, delaiMs: 30 * 60_000 });
  return JSON.parse(sortie.toString().trim().split('\n').pop()!) as T;
}

export interface DemandeModele {
  image: string; fichier?: string;
  /** Finesse de la grille de TripoSR ; donner une résolution choisit le mode rapide. */
  resolution?: number;
  /** « haute » (défaut) : forme TripoSG et texture peinte vue par vue, 15 à 25 min. « rapide » : TripoSR, 15 s. */
  qualite?: (typeof QUALITES_MODELE)[number];
  /** Ce qu'est le sujet, en anglais : aide à peindre les côtés que l'image ne montre pas. */
  description?: string;
  graine?: number;
}

export async function modele3d(nom: string, d: DemandeModele): Promise<Media & { avertissements?: string[] }> {
  const resolution = d.resolution ?? 256;
  if (!Number.isInteger(resolution) || resolution < 64 || resolution > 320) throw new ErreurRude(`Résolution invalide : ${resolution}`, 'Entier de 64 à 320 (256 par défaut).');
  const qualite = d.qualite ?? (d.resolution === undefined ? 'haute' : 'rapide');
  if (!QUALITES_MODELE.includes(qualite)) throw new ErreurRude(`Qualité inconnue : ${qualite}`, `Qualités : ${QUALITES_MODELE.join(', ')}`);
  if (qualite === 'haute' && d.resolution !== undefined) throw new ErreurRude('La résolution ne règle que le mode rapide', 'Retirez --resolution, ou choisissez --qualite rapide.');
  if (d.graine !== undefined && (!Number.isSafeInteger(d.graine) || d.graine < 0)) throw new ErreurRude(`Graine invalide : ${d.graine}`, 'Entier positif ou nul.');
  let image = existant(nom, d.image, 'Image');
  const code = qualite === 'haute' ? TRIPOSG : TRIPOSR;
  if (!existsSync(PYTHON) || !existsSync(code)) throw new ErreurRude(`Environnement 3D absent (python/trois_d/.venv et ${code})`, 'Lancez scripts/installer.sh.');
  const base = d.fichier ?? d.image.split('/').pop()!.replace(/\.[^.]+$/, '');
  if (!(await aDeLaTransparence(image))) {
    dire('détourage de l’image');
    image = (await detourer(nom, { image: d.image, fichier: `${base}-detoure` })).chemin;
  }
  return dansUnDossierProvisoire((dossier) => (qualite === 'haute' ? modeleFin(nom, base, image, d, dossier) : modeleRapide(nom, base, image, d.image, resolution, dossier)));
}

function modeleRapide(nom: string, base: string, image: string, source: string, resolution: number, dossier: string): Promise<Media> {
  return avecVerrou(`modèle 3D ${base}`, async () => {
    const debut = Date.now();
    const { chemin, relatif } = nouveauMedia(nom, base, 'glb');
    const modele = lireConfig().modeles.trois_d;
    const maillage = await python<{ sommets: number; faces: number }>('generer.py', dossier, { image, sortie: chemin, resolution, tsr: TRIPOSR, modele });
    ecrireFiche(chemin, {
      fichier: relatif, outil: modele, cree: new Date().toISOString(),
      demande: { image: source, qualite: 'rapide', resolution, ...maillage, secondesDeCalcul: Math.round((Date.now() - debut) / 1000) },
    });
    return { source: relatif, chemin };
  });
}

/** Part commune des silhouettes de l'image et du modèle. Les modèles réussis dépassent 0,94 ; le citronnier raté faisait 0,68. */
const RECOUVREMENT_MIN = 0.85;

/** Part de la surface qu'aucune vue n'a montrée. Les modèles réussis vont de 0,14 à 0,32 ; la voiture ratée de lemon-tree faisait 0,59. */
const JAMAIS_VU_MAX = 0.4;

export function avertissementsCuisson(jamaisVu: number): string[] {
  if (!(jamaisVu > JAMAIS_VU_MAX)) return [];
  return [`${Math.round(jamaisVu * 100)} % de la surface n’a été vue par aucune vue (au-delà de ${JAMAIS_VU_MAX * 100} %) : ces zones sont devinées, avec des taches probables. `
    + 'Regardez le modèle en entier (scene3d --mouvement tourniquet) avant de vous en servir ; sinon refaites-le avec une autre --graine ou une image plus simple.'];
}

/** Côtés à peindre, dans l'ordre : chacun s'appuie sur les précédents. */
const VUES = {
  droite: 'three-quarter view from its left side', gauche: 'three-quarter view from its right side',
  dos: 'view from behind, showing only its back',
  dessus: 'view from above',
} as const;

const promptVue = (angle: string, couleur: string, description?: string) =>
  `Image 1 is a partly painted 3D model${description ? ` of ${description}` : ''}, ${angle}. The bright ${couleur} areas are not painted yet. `
  + `Replace all the ${couleur} with the matching colors and materials of the same object shown in image 2, continuing the neighbouring painted areas. No ${couleur} must remain. `
  + 'Keep the exact same shape, outline, size, position, camera angle and flat uniform background as image 1, without any cast shadow, and keep the painted areas unchanged. '
  + 'Soft even lighting, clean sharp result, no text. Do not add any part outside the outline: what image 2 shows but this angle hides stays hidden.';

async function modeleFin(nom: string, base: string, image: string, d: DemandeModele, dossier: string): Promise<Media & { avertissements?: string[] }> {
  const debut = Date.now();
  const { trois_d_fin: modele, trois_d_fin_revision: revision } = lireConfig().modeles;
  const graine = d.graine ?? 42;
  const provisoires: string[] = [];
  // Le verrou est pris étape par étape : chaque retouche prend le sien.
  const etape = <T>(tache: string, demande: Record<string, unknown>) =>
    avecVerrou(`${tache} ${base}`, () => python<T>('texture.py', dossier, { dossier, ...demande }));
  try {
    const forme = join(dossier, 'forme.npz');
    const calcul = await avecVerrou(`forme 3D ${base}`, () =>
      python<Record<string, unknown>>('geometrie.py', dossier, { image, sortie: forme, triposg: TRIPOSG, modele, revision, graine }));
    const maillage = await etape<{ recouvrement: number }>('modèle 3D', { etape: 'preparer', image, forme });
    // Image et forme ne se superposent pas : la texture serait fausse partout. Autant le dire avant 20 min de peinture.
    if (maillage.recouvrement < RECOUVREMENT_MIN) {
      throw new ErreurRude(`La forme 3D ne correspond pas à l’image (recouvrement ${Math.round(maillage.recouvrement * 100)} %, minimum ${RECOUVREMENT_MIN * 100} %)`,
        'Essayez une autre --graine, ou une image plus simple : sujet entier, de face, sans détails fins ni feuillage.');
    }
    const vues: Record<string, unknown> = {};
    for (const [vue, angle] of Object.entries(VUES)) {
      dire(`texture : vue ${vue}`);
      const guide = join(dossier, `guide-${vue}.png`);
      const { couleur } = await etape<{ couleur: string }>('guide', { etape: 'guide', vue, sortie: guide });
      // Une retouche peut déformer le sujet : elle est alors écartée, et on réessaie avec une autre graine.
      for (let essai = 0; essai < 3; essai++) {
        const peinte = await retoucherImage(nom, { prompt: promptVue(angle, couleur, d.description), images: [guide, image], fichier: `${base}-vue-${vue}`, graine: graine + essai });
        provisoires.push(peinte.chemin, `${peinte.chemin}.json`);
        // Sans détourage (sujet non reconnu), la silhouette se lit sur le fond uni.
        const detouree = await detourer(nom, { image: peinte.source, fichier: `${base}-vue-${vue}-detoure` }).catch(() => undefined);
        if (detouree) provisoires.push(detouree.chemin, `${detouree.chemin}.json`);
        const avis = await etape<{ acceptee: boolean }>('vue', { etape: 'ajouter', vue, image: peinte.chemin, detouree: detouree?.chemin });
        vues[vue] = avis;
        if (avis.acceptee) break;
      }
    }
    const { chemin, relatif } = nouveauMedia(nom, base, 'glb');
    const texture = await etape<{ jamaisVu: number }>('texture', { etape: 'cuire', sortie: chemin });
    const avertissements = avertissementsCuisson(texture.jamaisVu);
    for (const a of avertissements) dire(a);
    const signales = avertissements.length ? { avertissements } : {};
    ecrireFiche(chemin, {
      fichier: relatif, outil: modele, cree: new Date().toISOString(), graine,
      demande: { image: d.image, qualite: 'haute', description: d.description, forme: calcul, maillage, vues, cuisson: texture, secondesDeCalcul: Math.round((Date.now() - debut) / 1000) },
      ...signales,
    });
    return { source: relatif, chemin, ...signales };
  } finally {
    if (process.env.RUDE_GARDER_VUES) cpSync(dossier, process.env.RUDE_GARDER_VUES, { recursive: true });
    for (const f of provisoires) rmSync(f, { force: true });
  }
}

export interface Os { de: [number, number, number]; a: [number, number, number]; parent?: string; souplesse?: number; zone?: number }
/** Repère de Blender : z vers le haut, face vers -y, x vers la gauche du personnage. */
export interface Squelette { os: Record<string, Os>; membres?: { os: string[]; rayon: number }[] }

/** Relit un squelette et dit ce qui ne va pas, avant tout calcul. */
export function verifierSquelette(brut: unknown): Squelette {
  const s = brut as Squelette;
  const refuser = (m: string): never => { throw new ErreurRude(`Squelette invalide : ${m}`, 'Modèle à copier : exemples/squelette-renard.json'); };
  if (typeof s !== 'object' || s === null || typeof s.os !== 'object' || s.os === null || !Object.keys(s.os).length) return refuser('« os » absent ou vide');
  const point = (p: unknown) => Array.isArray(p) && p.length === 3 && p.every((x) => Number.isFinite(x));
  for (const [nom, o] of Object.entries(s.os)) {
    if (!point(o?.de) || !point(o.a)) refuser(`${nom} : « de » et « a » sont trois nombres`);
    if (Math.hypot(...o.de.map((x, i) => x - o.a[i]!)) < 1e-3) refuser(`${nom} : longueur nulle`);
    for (const cle of ['souplesse', 'zone'] as const) if (o[cle] !== undefined && !(o[cle]! > 0)) refuser(`${nom} : « ${cle} » doit être positif`);
    const vus = new Set([nom]);
    for (let p = o.parent; p !== undefined; p = s.os[p]!.parent) {
      if (!s.os[p]) refuser(`${nom} : parent inconnu « ${p} »`);
      if (vus.has(p)) refuser(`${nom} : les parents tournent en rond`);
      vus.add(p);
    }
  }
  const pris = new Set<string>();
  for (const m of s.membres ?? []) {
    if (!Array.isArray(m?.os) || !m.os.length || !(m.rayon > 0)) refuser('chaque membre a des « os » et un « rayon » positif');
    m.os.forEach((n, i) => {
      if (!s.os[n]) refuser(`membre : os inconnu « ${n} »`);
      if (pris.has(n)) refuser(`« ${n} » est dans deux membres`);
      pris.add(n);
      const parent = s.os[n]!.parent;
      if (i ? !m.os.includes(parent ?? '') : parent === undefined || m.os.includes(parent)) refuser(`membre : « ${n} » doit suivre son parent, et le premier os tenir au corps`);
    });
  }
  const racines = Object.entries(s.os).filter(([, o]) => o.parent === undefined).map(([n]) => n);
  if (racines.length !== 1) refuser(`un seul os sans parent, trouvé : ${racines.join(', ') || 'aucun'}`);
  return s;
}

export interface DemandeArticulation { glb: string; /** Absent : rend des vues graduées pour placer les os. */ squelette?: string; fichier?: string }

/** Donne un squelette à un modèle : les gestes l'animent ensuite avec `scene3d`. */
export async function articuler(nom: string, d: DemandeArticulation): Promise<Media | { fichier: string }> {
  lireProjet(nom);
  const glb = existant(nom, d.glb, 'Modèle');
  let squelette: Squelette | undefined;
  if (d.squelette !== undefined) {
    let brut: unknown;
    try { brut = JSON.parse(readFileSync(existant(nom, d.squelette, 'Squelette'), 'utf8')); } catch (e) {
      if (e instanceof ErreurRude) throw e;
      throw new ErreurRude(`Squelette illisible : ${messageDe(e)}`);
    }
    squelette = verifierSquelette(brut);
  }
  const { blender } = lireConfig();
  if (!existsSync(blender)) throw new ErreurRude(`Blender introuvable : ${blender}`, 'Vérifiez « blender » dans config/rude.json.');
  const base = d.glb.split('/').pop()!.replace(/\.[^.]+$/, '');
  const lancerBlender = async <T>(dossier: string, demande: Record<string, unknown>): Promise<T> => {
    const fichier = join(dossier, 'demande.json');
    writeFileSync(fichier, JSON.stringify({ glb, ...demande }));
    const { sortie } = await lancer(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', join(RACINE, 'blender/articuler.py'), '--', fichier], { delaiMs: 20 * 60_000 });
    return JSON.parse(/^rude-resultat:(.*)$/m.exec(sortie.toString())![1]!) as T;
  };
  return avecVerrou(`squelette ${base}`, () => dansUnDossierProvisoire(async (dossier) => {
    if (!squelette) {
      const mesures = await lancerBlender<Reperes>(dossier, { vues: dossier });
      const fichier = join(dossierDe(nom), 'rendus', `os-${base}.png`);
      mkdirSync(join(dossierDe(nom), 'rendus'), { recursive: true });
      writeFileSync(fichier, await graduer(dossier, mesures));
      return { fichier, bas: mesures.bas, haut: mesures.haut };
    }
    const debut = Date.now();
    const { os, membres = [] } = squelette;
    const parties = join(dossier, 'parties.npz');
    if (membres.length) {
      dire('séparation des membres');
      await python('separer.py', dossier, {
        glb, sortie: parties,
        membres: membres.map((m) => {
          const parent = os[os[m.os[0]!]!.parent!]!;
          return { os: [os[m.os[0]!]!.de, ...m.os.map((n) => os[n]!.a)], rayon: m.rayon, parent: [parent.de, parent.a] };
        }),
      });
    }
    const { chemin, relatif } = nouveauMedia(nom, d.fichier ?? `${base}-articule`, 'glb');
    dire('pose du squelette');
    try {
      const mesures = await lancerBlender<Record<string, unknown>>(dossier, { sortie: chemin, parties, squelette });
      ecrireFiche(chemin, { fichier: relatif, outil: 'Blender, squelette', cree: new Date().toISOString(), demande: { ...d, ...mesures, secondesDeCalcul: Math.round((Date.now() - debut) / 1000) } });
    } catch (e) {
      rmSync(chemin, { force: true }); // ce fichier vient d'être créé ici
      throw e;
    }
    return { source: relatif, chemin };
  }));
}

export interface DemandeAllegement { glb: string; faces?: number; texture?: number; fichier?: string }

/** Copie légère d'un modèle, pour l'afficher en grand nombre ou de loin : moins de triangles, détails recuits en texture. */
export async function alleger(nom: string, d: DemandeAllegement): Promise<Media> {
  lireProjet(nom);
  const glb = existant(nom, d.glb, 'Modèle');
  const { faces = 8000, texture = 1024 } = d;
  if (!Number.isInteger(faces) || faces < 100 || faces > 200_000) throw new ErreurRude(`Nombre de faces invalide : ${faces}`, 'Entier de 100 à 200000 (8000 par défaut).');
  if (![256, 512, 1024, 2048, 4096].includes(texture)) throw new ErreurRude(`Texture invalide : ${texture}`, '256, 512, 1024, 2048 ou 4096 pixels.');
  const { blender } = lireConfig();
  if (!existsSync(blender)) throw new ErreurRude(`Blender introuvable : ${blender}`, 'Vérifiez « blender » dans config/rude.json.');
  const base = d.glb.split('/').pop()!.replace(/\.[^.]+$/, '');
  return avecVerrou(`allègement ${base}`, () => dansUnDossierProvisoire(async (dossier) => {
    const debut = Date.now(), demande = join(dossier, 'demande.json'), sortie = join(dossier, 'leger.glb');
    writeFileSync(demande, JSON.stringify({ glb, sortie, faces, texture }));
    const { sortie: texte } = await lancer(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', join(RACINE, 'blender/alleger.py'), '--', demande], { delaiMs: 10 * 60_000 });
    const mesures = JSON.parse(/^rude-resultat:(.*)$/m.exec(texte.toString())![1]!) as Record<string, number>;
    const { chemin, relatif } = nouveauMedia(nom, d.fichier ?? `${base}-leger`, 'glb');
    cpSync(sortie, chemin);
    ecrireFiche(chemin, { fichier: relatif, outil: 'Blender, allègement', cree: new Date().toISOString(), demande: { ...d, texture, ...mesures, secondesDeCalcul: Math.round((Date.now() - debut) / 1000) } });
    return { source: relatif, chemin };
  }));
}

interface Reperes { centre: [number, number, number]; cote: number; bas: number[]; haut: number[] }

/** Face et profil côte à côte, avec une graduation : de quoi lire la position de chaque articulation. */
async function graduer(dossier: string, { centre, cote }: Reperes): Promise<Buffer> {
  const T = 1000;
  const c = createCanvas(T * 2, T);
  const x = c.getContext('2d');
  const pas = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10].find((p) => cote / p <= 26) ?? cote / 20;
  const ecrire = (v: number) => v.toFixed(pas < 0.1 ? 2 : 1);
  x.font = '17px Arial';
  for (const [i, [vue, axe]] of ([['face', 0], ['cote', 1]] as const).entries()) {
    x.save();
    x.beginPath(); x.rect(i * T, 0, T, T); x.clip();
    x.drawImage(await loadImage(join(dossier, `${vue}.png`)), i * T, 0);
    x.strokeStyle = 'rgba(0,200,255,0.4)';
    x.fillStyle = '#ffee00';
    for (const [milieu, horizontal] of [[centre[axe], true], [centre[2], false]] as const) {
      for (let v = Math.ceil((milieu - cote / 2) / pas) * pas; v < milieu + cote / 2; v += pas) {
        const q = T / 2 + ((v - milieu) / cote) * T * (horizontal ? 1 : -1);
        x.beginPath();
        if (horizontal) { x.moveTo(i * T + q, 0); x.lineTo(i * T + q, T); x.fillText(ecrire(v), i * T + q - 14, T - 8); }
        else { x.moveTo(i * T, q); x.lineTo(i * T + T, q); x.fillText(ecrire(v), i * T + 4, q + 6); }
        x.stroke();
      }
    }
    x.fillText(vue === 'face' ? 'FACE : x en bas, z à gauche' : 'PROFIL (vu de sa gauche) : y en bas, z à gauche', i * T + 60, 24);
    x.restore();
  }
  return c.encode('png');
}

export interface DemandeScene {
  glb?: string; texte?: string; script?: string;
  duree: number;
  mouvement?: (typeof MOUVEMENTS)[number];
  ambiance?: (typeof AMBIANCES)[number];
  /** Couleur unie #rrggbb à la place du décor de l'ambiance. */
  fond?: string;
  transparent?: boolean;
  largeur?: number; hauteur?: number; ips?: number;
  fichier?: string;
  /** « rapide » pour un essai, « standard » (défaut), « haute » : Cycles, plusieurs secondes par image. */
  qualite?: (typeof QUALITES_SCENE)[number];
  /** Bande verticale occupée par le sujet, en fractions de la hauteur : [0.25, 0.78] laisse le haut libre pour un titre. */
  zone?: [number, number];
  /** Module du projet qui exporte `pose({ t, … })` : anime un modèle articulé (`rude articuler`). */
  gestes?: string;
  /** `id` d'une piste de `sons` que les gestes écoutent, et seconde du montage où la scène sera placée. */
  son?: string;
  debut?: number;
  parametres?: Record<string, unknown>;
  /** JSON du projet : où sont les yeux et la bouche du modèle. Les yeux clignent, la bouche suit `voix`. */
  visage?: string;
  /** Fichier de voix, ou `id` d'une piste de `sons` : la bouche suit son volume et les mots de sa fiche. */
  voix?: string;
  /** Aperçu de ces instants dans rendus/, au lieu de la vidéo. */
  instants?: number[];
}

/** Vérifie la demande et complète les valeurs absentes (format : celui du projet). */
export function preparerScene(nom: string, d: DemandeScene) {
  const sujets = [d.glb, d.texte, d.script].filter((s) => s !== undefined);
  if (sujets.length !== 1) throw new ErreurRude('Il faut un seul sujet : glb, texte ou script');
  if (d.texte !== undefined && !d.texte.trim()) throw new ErreurRude('Texte vide');
  if (!Number.isFinite(d.duree) || d.duree <= 0 || d.duree > 60) throw new ErreurRude(`Durée invalide : ${d.duree}`, 'En secondes, plus de 0 et au plus 60.');
  const mouvement = d.mouvement ?? (d.gestes !== undefined ? 'fixe' : d.glb !== undefined ? 'balancier' : d.texte !== undefined ? 'approche' : 'orbite');
  if (!MOUVEMENTS.includes(mouvement)) throw new ErreurRude(`Mouvement inconnu : ${mouvement}`, `Mouvements : ${MOUVEMENTS.join(', ')}`);
  const ambiance = d.ambiance ?? 'studio';
  if (!AMBIANCES.includes(ambiance)) throw new ErreurRude(`Ambiance inconnue : ${ambiance}`, `Ambiances : ${AMBIANCES.join(', ')}`);
  if (d.fond !== undefined && !/^#[0-9a-fA-F]{6}$/.test(d.fond)) throw new ErreurRude(`Fond invalide : ${d.fond}`, 'Couleur au format #rrggbb.');
  const qualite = d.qualite ?? 'standard';
  if (!QUALITES_SCENE.includes(qualite)) throw new ErreurRude(`Qualité inconnue : ${qualite}`, `Qualités : ${QUALITES_SCENE.join(', ')}`);
  if (d.zone !== undefined) {
    const [debut, fin] = d.zone;
    if (d.zone.length !== 2 || !(debut >= 0 && fin <= 1 && fin - debut >= 0.05)) throw new ErreurRude(`Zone invalide : ${d.zone.join(',')}`, 'Deux fractions de la hauteur, début puis fin : 0.25,0.78.');
  }
  if (d.gestes !== undefined && d.glb === undefined) throw new ErreurRude('--gestes demande un modèle articulé', 'Donnez --glb, créé par rude articuler.');
  if (d.gestes === undefined && (d.son !== undefined || d.parametres !== undefined)) throw new ErreurRude('--son et --parametres ne servent qu’avec --gestes');
  if (d.debut !== undefined && d.gestes === undefined && d.voix === undefined) throw new ErreurRude('--debut ne sert qu’avec --gestes ou --voix');
  if (d.visage !== undefined && d.glb === undefined) throw new ErreurRude('--visage demande un modèle', 'Donnez --glb.');
  if (d.voix !== undefined && d.visage === undefined) throw new ErreurRude('--voix demande --visage', 'Le JSON dit où est la bouche.');
  if (d.instants && (!d.instants.length || d.instants.some((t) => !Number.isFinite(t) || t < 0 || t > d.duree))) throw new ErreurRude('Instants invalides', `Secondes de 0 à ${d.duree}, séparées par des virgules.`);
  const format = lireProjet(nom).format;
  const largeur = d.largeur ?? format.largeur;
  const hauteur = d.hauteur ?? format.hauteur;
  const ips = d.ips ?? format.ips;
  for (const [cle, v] of [['largeur', largeur], ['hauteur', hauteur]] as const) {
    if (!Number.isInteger(v) || v < 16 || v > 4096 || v % 2) throw new ErreurRude(`${cle} invalide : ${v}`, 'Entier pair de 16 à 4096.');
  }
  if (!Number.isFinite(ips) || !Number.isInteger(ips) || ips < 1 || ips > 120) throw new ErreurRude(`ips invalide : ${ips}`, 'Entier de 1 à 120.');
  let glb: string | undefined;
  if (d.glb !== undefined) {
    glb = existant(nom, d.glb, 'Modèle');
    if (!/\.(glb|gltf)$/i.test(glb)) throw new ErreurRude(`Modèle attendu au format .glb : ${d.glb}`);
  }
  return {
    glb,
    script: d.script === undefined ? undefined : existant(nom, d.script, 'Script'),
    // En ligne de commande, « \n » arrive tel quel.
    texte: d.texte?.replaceAll('\\n', '\n'),
    mouvement, ambiance, qualite, zone: d.zone, fond: d.fond, transparent: d.transparent ?? false,
    largeur, hauteur, ips, images: Math.max(1, Math.round(d.duree * ips)),
  };
}

export function scene3d(nom: string, d: DemandeScene & { instants?: undefined }): Promise<Media>;
export function scene3d(nom: string, d: DemandeScene): Promise<Media | { fichier: string }>;
export async function scene3d(nom: string, d: DemandeScene): Promise<Media | { fichier: string }> {
  const scene = preparerScene(nom, d);
  const gestes = d.gestes === undefined ? undefined : await calculerGestes(nom, { ...d, ...(d.son === undefined ? { debut: undefined } : {}) }, scene.images, scene.ips);
  const visage = d.visage === undefined ? undefined : await calculerVisage(nom, { visage: d.visage, voix: d.voix, debut: d.debut }, scene.images, scene.ips);
  // Images demandées pour un aperçu, numérotées à partir de 1.
  const choix = d.instants?.map((t) => Math.min(scene.images, Math.round(t * scene.ips) + 1));
  const blender = lireConfig().blender;
  if (!existsSync(blender)) throw new ErreurRude(`Blender introuvable : ${blender}`, 'Vérifiez « blender » dans config/rude.json.');
  const base = d.fichier ?? (d.glb !== undefined ? `${d.glb.split('/').pop()!.replace(/\.[^.]+$/, '')}-3d` : d.texte !== undefined ? `texte-${d.texte.slice(0, 30)}` : 'scene-3d');

  return avecVerrou(`scène 3D ${base}`, () => dansUnDossierProvisoire(async (dossier) => {
    const debut = Date.now();
    const demande = join(dossier, 'demande.json');
    writeFileSync(demande, JSON.stringify({ ...scene, gestes, visage, choix, dossier, polices: join(RACINE, 'polices') }));
    const { sortie } = await lancer(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', join(RACINE, 'blender/scene.py'), '--', demande], {
      surLigne: relayer, delaiMs: 60 * 60_000,
    });
    // Glissement réel des pieds posés, mesuré par Blender ; « parcours » : distance avancée.
    const mesure = /^rude-pieds:(.*)$/m.exec(sortie.toString())?.[1];
    const pieds = mesure ? { pieds: JSON.parse(mesure) as { glissement: number; parcours: number } } : {};
    if (choix) {
      const fichier = join(dossierDe(nom), 'rendus', `scene-${base}.png`);
      mkdirSync(join(dossierDe(nom), 'rendus'), { recursive: true });
      const colonnes = Math.min(choix.length, 5);
      await ffmpeg(['-start_number', '1', '-i', join(dossier, '%04d.png'), '-vf', `scale=${choix.length === 1 ? 'iw' : 360}:-2,tile=${colonnes}x${Math.ceil(choix.length / colonnes)}`, '-frames:v', '1', fichier]);
      return { fichier, ...pieds };
    }
    const { chemin, relatif } = nouveauMedia(nom, base, scene.transparent ? 'mov' : 'mp4');
    dire('encodage');
    const codec = scene.transparent
      ? ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-vendor', 'apl0']
      : ['-vf', 'scale=out_color_matrix=bt709:out_range=tv:sws_dither=ed,noise=alls=2:allf=t,format=yuv420p', '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', '-aq-mode', '3',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart'];
    await ffmpeg(['-framerate', String(scene.ips), '-start_number', '1', '-i', join(dossier, '%04d.png'), ...codec, chemin]);
    const mesures = { duree: scene.images / scene.ips, largeur: scene.largeur, hauteur: scene.hauteur };
    ecrireFiche(chemin, {
      fichier: relatif, outil: scene.qualite === 'haute' ? 'Blender Cycles' : 'Blender EEVEE', cree: new Date().toISOString(), ...mesures,
      demande: { ...d, mouvement: scene.mouvement, ambiance: scene.ambiance, qualite: scene.qualite, secondesDeCalcul: Math.round((Date.now() - debut) / 1000), ...pieds },
    });
    return { source: relatif, chemin, ...mesures, ...pieds };
  }));
}

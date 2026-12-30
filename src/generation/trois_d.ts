// Image vers modèle 3D (TripoSR) et scènes 3D animées (Blender).
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DOSSIER_HF, lireConfig, RACINE } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer, sonder } from '../noyau/processus.ts';
import { cheminMedia, ecrireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import { avecVerrou } from '../noyau/verrou.ts';
import { detourer, retoucherImage } from './atelier.ts';

export const MOUVEMENTS = ['balancier', 'orbite', 'approche', 'recul', 'flottement', 'tourniquet', 'travelling'] as const;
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

export async function modele3d(nom: string, d: DemandeModele): Promise<Media> {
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

async function modeleFin(nom: string, base: string, image: string, d: DemandeModele, dossier: string): Promise<Media> {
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
    const maillage = await etape<Record<string, unknown>>('modèle 3D', { etape: 'preparer', image, forme });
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
    const texture = await etape<Record<string, unknown>>('texture', { etape: 'cuire', sortie: chemin });
    ecrireFiche(chemin, {
      fichier: relatif, outil: modele, cree: new Date().toISOString(), graine,
      demande: { image: d.image, qualite: 'haute', description: d.description, forme: calcul, maillage, vues, cuisson: texture, secondesDeCalcul: Math.round((Date.now() - debut) / 1000) },
    });
    return { source: relatif, chemin };
  } finally {
    if (process.env.RUDE_GARDER_VUES) cpSync(dossier, process.env.RUDE_GARDER_VUES, { recursive: true });
    for (const f of provisoires) rmSync(f, { force: true });
  }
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
}

/** Vérifie la demande et complète les valeurs absentes (format : celui du projet). */
export function preparerScene(nom: string, d: DemandeScene) {
  const sujets = [d.glb, d.texte, d.script].filter((s) => s !== undefined);
  if (sujets.length !== 1) throw new ErreurRude('Il faut un seul sujet : glb, texte ou script');
  if (d.texte !== undefined && !d.texte.trim()) throw new ErreurRude('Texte vide');
  if (!Number.isFinite(d.duree) || d.duree <= 0 || d.duree > 60) throw new ErreurRude(`Durée invalide : ${d.duree}`, 'En secondes, plus de 0 et au plus 60.');
  const mouvement = d.mouvement ?? (d.glb !== undefined ? 'balancier' : d.texte !== undefined ? 'approche' : 'orbite');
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

export async function scene3d(nom: string, d: DemandeScene): Promise<Media> {
  const scene = preparerScene(nom, d);
  const blender = lireConfig().blender;
  if (!existsSync(blender)) throw new ErreurRude(`Blender introuvable : ${blender}`, 'Vérifiez « blender » dans config/rude.json.');
  const base = d.fichier ?? (d.glb !== undefined ? `${d.glb.split('/').pop()!.replace(/\.[^.]+$/, '')}-3d` : d.texte !== undefined ? `texte-${d.texte.slice(0, 30)}` : 'scene-3d');

  return avecVerrou(`scène 3D ${base}`, () => dansUnDossierProvisoire(async (dossier) => {
    const debut = Date.now();
    const demande = join(dossier, 'demande.json');
    writeFileSync(demande, JSON.stringify({ ...scene, dossier, polices: join(RACINE, 'polices') }));
    await lancer(blender, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', join(RACINE, 'blender/scene.py'), '--', demande], {
      surLigne: relayer, delaiMs: 60 * 60_000,
    });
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
      demande: { ...d, mouvement: scene.mouvement, ambiance: scene.ambiance, qualite: scene.qualite, secondesDeCalcul: Math.round((Date.now() - debut) / 1000) },
    });
    return { source: relatif, chemin, ...mesures };
  }));
}

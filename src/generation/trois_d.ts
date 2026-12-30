// Image vers modèle 3D (TripoSR) et scènes 3D animées (Blender).
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DOSSIER_HF, lireConfig, RACINE } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer, sonder } from '../noyau/processus.ts';
import { cheminMedia, ecrireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import { avecVerrou } from '../noyau/verrou.ts';
import { detourer } from './atelier.ts';

export const MOUVEMENTS = ['orbite', 'approche', 'recul', 'flottement', 'tourniquet', 'travelling'] as const;
export const AMBIANCES = ['studio', 'neon', 'coucher', 'nuit', 'clair'] as const;

const PYTHON = join(RACINE, 'python/trois_d/.venv/bin/python');
const TRIPOSR = join(RACINE, 'outils/TripoSR');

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

export async function modele3d(nom: string, d: { image: string; fichier?: string; resolution?: number }): Promise<Media> {
  const resolution = d.resolution ?? 256;
  if (!Number.isInteger(resolution) || resolution < 64 || resolution > 320) throw new ErreurRude(`Résolution invalide : ${resolution}`, 'Entier de 64 à 320 (256 par défaut).');
  let image = existant(nom, d.image, 'Image');
  if (!existsSync(PYTHON) || !existsSync(TRIPOSR)) throw new ErreurRude('Environnement 3D absent (python/trois_d/.venv et outils/TripoSR)');
  const base = d.fichier ?? d.image.split('/').pop()!.replace(/\.[^.]+$/, '');
  if (!(await aDeLaTransparence(image))) {
    dire('détourage de l’image');
    image = (await detourer(nom, { image: d.image, fichier: `${base}-detoure` })).chemin;
  }
  return avecVerrou(`modèle 3D ${base}`, () => dansUnDossierProvisoire(async (dossier) => {
    const debut = Date.now();
    const { chemin, relatif } = nouveauMedia(nom, base, 'glb');
    const demande = join(dossier, 'demande.json');
    writeFileSync(demande, JSON.stringify({ image, sortie: chemin, resolution, tsr: TRIPOSR, modele: lireConfig().modeles.trois_d }));
    const { sortie } = await lancer(PYTHON, [join(RACINE, 'python/trois_d/generer.py'), demande], {
      env: { HF_HOME: DOSSIER_HF, HF_HUB_OFFLINE: '1', PYTORCH_ENABLE_MPS_FALLBACK: '1', PYTHONDONTWRITEBYTECODE: '1' },
      surLigne: relayer, delaiMs: 20 * 60_000,
    });
    const maillage = JSON.parse(sortie.toString().trim().split('\n').pop()!) as { sommets: number; faces: number };
    ecrireFiche(chemin, {
      fichier: relatif, outil: lireConfig().modeles.trois_d, cree: new Date().toISOString(),
      demande: { image: d.image, resolution, ...maillage, secondesDeCalcul: Math.round((Date.now() - debut) / 1000) },
    });
    return { source: relatif, chemin };
  }));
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
}

/** Vérifie la demande et complète les valeurs absentes (format : celui du projet). */
export function preparerScene(nom: string, d: DemandeScene) {
  const sujets = [d.glb, d.texte, d.script].filter((s) => s !== undefined);
  if (sujets.length !== 1) throw new ErreurRude('Il faut un seul sujet : glb, texte ou script');
  if (d.texte !== undefined && !d.texte.trim()) throw new ErreurRude('Texte vide');
  if (!Number.isFinite(d.duree) || d.duree <= 0 || d.duree > 60) throw new ErreurRude(`Durée invalide : ${d.duree}`, 'En secondes, plus de 0 et au plus 60.');
  const mouvement = d.mouvement ?? (d.glb !== undefined ? 'tourniquet' : d.texte !== undefined ? 'approche' : 'orbite');
  if (!MOUVEMENTS.includes(mouvement)) throw new ErreurRude(`Mouvement inconnu : ${mouvement}`, `Mouvements : ${MOUVEMENTS.join(', ')}`);
  const ambiance = d.ambiance ?? 'studio';
  if (!AMBIANCES.includes(ambiance)) throw new ErreurRude(`Ambiance inconnue : ${ambiance}`, `Ambiances : ${AMBIANCES.join(', ')}`);
  if (d.fond !== undefined && !/^#[0-9a-fA-F]{6}$/.test(d.fond)) throw new ErreurRude(`Fond invalide : ${d.fond}`, 'Couleur au format #rrggbb.');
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
    mouvement, ambiance, fond: d.fond, transparent: d.transparent ?? false,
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
      : ['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-crf', '17', '-preset', 'medium',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart'];
    await ffmpeg(['-framerate', String(scene.ips), '-start_number', '1', '-i', join(dossier, '%04d.png'), ...codec, chemin]);
    const mesures = { duree: scene.images / scene.ips, largeur: scene.largeur, hauteur: scene.hauteur };
    ecrireFiche(chemin, {
      fichier: relatif, outil: 'Blender EEVEE', cree: new Date().toISOString(), ...mesures,
      demande: { ...d, mouvement: scene.mouvement, ambiance: scene.ambiance, secondesDeCalcul: Math.round((Date.now() - debut) / 1000) },
    });
    return { source: relatif, chemin, ...mesures };
  }));
}

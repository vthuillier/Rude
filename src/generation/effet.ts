// Effets 3D rendus par le GPU avec three.js : particules, shaders, fonds animés, habillages transparents.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { RACINE } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, lancer } from '../noyau/processus.ts';
import { cheminMedia, dossierDe, ecrireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import { avecVerrou } from '../noyau/verrou.ts';
import { ecouter, type Ecoute } from '../montage/rythme.ts';

export interface DemandeEffet {
  /** Module du projet qui exporte `creer(contexte)`. */
  script: string;
  duree: number;
  transparent?: boolean;
  /** `id` d'une piste de `sons` que l'effet écoute, comme pour un calque `code`. Demande `rude rythme` sur sa source. */
  son?: string;
  /** Avec `son` : seconde du montage où l'effet sera placé, 0 par défaut. */
  debut?: number;
  parametres?: Record<string, unknown>;
  largeur?: number; hauteur?: number; ips?: number;
  /** Sous-images moyennées par image, pour un flou de mouvement : 1 (défaut, sans flou) à 64 ; 32 à 48 pour la version finale. */
  echantillons?: number;
  fichier?: string;
  /** Aperçu de ces instants dans rendus/, au lieu de la vidéo. */
  instants?: number[];
}

/** Ce que reçoit src/effet/moteur.ts. */
export interface DemandeMoteur {
  script: string; racine: string; sortie: string; codec: string[];
  largeur: number; hauteur: number; ips: number; images: number; transparent: boolean;
  parametres: Record<string, unknown>;
  son?: Ecoute;
  echantillons?: number;
  instants?: number[];
}
export interface ResultatMoteur { gpu: string; /** Toutes les images sont identiques. */ figee: boolean }

const MOTEUR = join(RACINE, 'src/effet/moteur.ts');
export const effetInstalle = () => ['three', 'webgpu'].every((p) => existsSync(join(RACINE, 'node_modules', p, 'package.json')));

export function preparerEffet(nom: string, d: DemandeEffet): Omit<DemandeMoteur, 'sortie' | 'codec'> {
  const { format } = lireProjet(nom);
  if (!Number.isFinite(d.duree) || d.duree <= 0 || d.duree > 120) throw new ErreurRude(`Durée invalide : ${d.duree}`, 'En secondes, plus de 0 et au plus 120.');
  const { largeur = format.largeur, hauteur = format.hauteur, ips = format.ips } = d;
  for (const [cle, v] of [['largeur', largeur], ['hauteur', hauteur]] as const) {
    if (!Number.isInteger(v) || v < 16 || v > 4096 || v % 2) throw new ErreurRude(`${cle} invalide : ${v}`, 'Entier pair de 16 à 4096.');
  }
  if (!Number.isInteger(ips) || ips < 1 || ips > 120) throw new ErreurRude(`ips invalide : ${ips}`, 'Entier de 1 à 120.');
  const { echantillons = 1 } = d;
  if (!Number.isInteger(echantillons) || echantillons < 1 || echantillons > 64) throw new ErreurRude(`Échantillons invalides : ${echantillons}`, 'Entier de 1 à 64.');
  const son = ecouter(nom, d.son, d.debut);
  if (d.instants && (!d.instants.length || d.instants.some((t) => !Number.isFinite(t) || t < 0 || t > d.duree))) throw new ErreurRude('Instants invalides', `Secondes de 0 à ${d.duree}, séparées par des virgules.`);
  const script = cheminMedia(nom, d.script);
  if (!existsSync(script)) throw new ErreurRude(`Script introuvable : ${d.script}`, 'Chemin relatif au projet. Modèle à copier : exemples/particules.mjs');
  return {
    script, racine: dossierDe(nom), largeur, hauteur, ips, images: Math.max(1, Math.round(d.duree * ips)),
    transparent: d.transparent ?? false, parametres: d.parametres ?? {},
    ...(son ? { son } : {}),
    ...(echantillons > 1 ? { echantillons } : {}),
    ...(d.instants ? { instants: d.instants } : {}),
  };
}

const CODEC_OPAQUE = ['-vf', 'scale=out_color_matrix=bt709:out_range=tv:sws_dither=ed,noise=alls=2:allf=t,format=yuv420p', '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', '-aq-mode', '3',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart'];
const CODEC_TRANSPARENT = ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '8', '-qscale:v', '11', '-vendor', 'apl0'];

export async function effet(nom: string, d: DemandeEffet): Promise<Media | { fichier: string }> {
  const demande = preparerEffet(nom, d);
  if (!effetInstalle()) throw new ErreurRude('three.js ou webgpu absent', `cd ${RACINE} && npm install`);
  const base = d.fichier ?? d.script.split('/').pop()!.replace(/\.[^.]+$/, '');
  return avecVerrou(`effet ${base}`, async () => {
    const debut = Date.now();
    const rendre = async (sortie: string) => {
      const { sortie: json } = await lancer(process.execPath, [MOTEUR], {
        entree: JSON.stringify({ ...demande, sortie, codec: demande.transparent ? CODEC_TRANSPARENT : CODEC_OPAQUE } satisfies DemandeMoteur),
        surLigne: (l) => { if (l.startsWith('rude:')) dire(l.slice(5)); }, delaiMs: 60 * 60_000,
      });
      return JSON.parse(json.toString()) as ResultatMoteur;
    };
    if (demande.instants) {
      const dossier = join(dossierDe(nom), 'rendus');
      mkdirSync(dossier, { recursive: true });
      const fichier = join(dossier, `effet-${base}.png`);
      await rendre(fichier);
      return { fichier };
    }
    const { chemin, relatif } = nouveauMedia(nom, base, demande.transparent ? 'mov' : 'mp4');
    try {
      const { gpu, figee } = await rendre(chemin);
      if (figee) throw new ErreurRude('Toutes les images sont identiques', 'Le module doit bouger avec `temps` ou dans `poser`. Sinon, une image fixe suffit.');
      const mesures = { duree: demande.images / demande.ips, largeur: demande.largeur, hauteur: demande.hauteur };
      ecrireFiche(chemin, {
        fichier: relatif, outil: `three.js, ${gpu}`, cree: new Date().toISOString(), ...mesures,
        demande: { ...d, secondesDeCalcul: Math.round((Date.now() - debut) / 100) / 10 },
      });
      return { source: relatif, chemin, ...mesures };
    } catch (e) {
      rmSync(chemin, { force: true }); // ce fichier vient d'être créé ici
      throw e;
    }
  }, { garderOllama: true });
}

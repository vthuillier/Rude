// Ralenti fluide : les clips générés n'ont que 16 ou 24 images par seconde, ffmpeg calcule les images manquantes.
import { ecrireFiche, lireProjet, nouveauMedia, type Media } from '../noyau/projet.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { ffmpeg, sonder } from '../noyau/processus.ts';
import { avecDossier, ouvrirMedia } from '../montage/commun.ts';
import { imagesOriginales } from '../montage/importer.ts';

/** `vitesse` 0.5 = deux fois plus lent ; 1 = même durée, mouvement plus fluide. Le son n'est pas gardé. */
export async function ralentir(nom: string, o: { source: string; vitesse?: number; fichier?: string }): Promise<Media> {
  const vitesse = o.vitesse ?? 1;
  if (!(vitesse >= 0.2 && vitesse <= 1)) throw new ErreurRude('Vitesse attendue entre 0.2 et 1');
  const { ips } = lireProjet(nom).format;
  const { chemin, relatif } = nouveauMedia(nom, o.fichier ?? `${o.source.split('/').pop()!.replace(/\.\w+$/, '')}-fluide`, 'mp4');
  const media = ouvrirMedia(nom, o.source);
  await avecDossier(async (dossier) => {
    const lue = (await sonder(media.chemin)).video;
    // Une prise à 120 ou 240 i/s ralentit avec ses vraies images, reprises dans originaux/.
    const origine = lue && vitesse * lue.ips < ips - 0.5 ? await imagesOriginales(nom, media, lue, dossier) : null;
    const images = origine && vitesse * origine.ips >= ips - 0.5 ? `fps=${ips}` : `minterpolate=fps=${ips}:mi_mode=mci:mc_mode=aobmc:vsbmc=1`;
    // Vraies images : un cheveu de retard, pour que celles qui tombent entre deux places ne s’y rangent pas au hasard.
    await ffmpeg([
      '-i', origine?.chemin ?? media.chemin,
      '-an', '-vf', `${origine ? `settb=AVTB,setpts=PTS/${vitesse}+${0.001 / ips}/TB` : `setpts=PTS/${vitesse}`},${images}`,
      '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', chemin,
    ]);
  });
  const { duree, video } = await sonder(chemin);
  const infos = { duree, largeur: video!.largeur, hauteur: video!.hauteur };
  ecrireFiche(chemin, { fichier: relatif, outil: 'ffmpeg minterpolate', cree: new Date().toISOString(), ...infos, demande: { source: o.source, vitesse } });
  return { source: relatif, chemin, ...infos };
}

// Voix nettoyée : débruitage par modèle (repli sur ffmpeg), puis coupe-bas, égalisation, compression, sibilantes.
// La durée ne change pas d'un échantillon ; pour une vidéo, l'image est recopiée sans réencodage.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DOSSIER_HF, RACINE } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire, ffmpeg, lancer } from '../noyau/processus.ts';
import { dossierDe, ecrireFiche, nouveauMedia, type Media } from '../noyau/projet.ts';
import { avecVerrou } from '../noyau/verrou.ts';
import { avecDossier, HZ, ms, nomSimple, ouvrirMedia, Wav } from './commun.ts';
import { ausculter } from './importer.ts';

export type Force = 'leger' | 'fort';
export type Debruiteur = 'mossformer2' | 'deepfilternet' | 'ffmpeg';

/** Part du son d'origine gardée sous la voix débruitée : « leger » laisse un peu de la pièce, pour rester naturel. */
const RESTE: Record<Force, number> = { leger: 0.14, fort: 0.02 };
const FINITION: Record<Force, string[]> = {
  leger: [
    'highpass=f=70:p=2', 'equalizer=f=280:t=q:w=1:g=-1.5', 'equalizer=f=3500:t=q:w=0.8:g=1.5',
    'acompressor=threshold=-22dB:ratio=2:attack=12:release=180:knee=6', 'deesser=i=0.25:m=0.4:f=0.5',
  ],
  fort: [
    'highpass=f=85:p=2', 'equalizer=f=280:t=q:w=1:g=-2.5', 'equalizer=f=3500:t=q:w=0.8:g=2.5',
    'acompressor=threshold=-24dB:ratio=3:attack=8:release=200:knee=6', 'deesser=i=0.4:m=0.5:f=0.5',
  ],
};

export async function debruiter(entree: string, sortie: string, modele: Debruiteur): Promise<void> {
  if (modele === 'ffmpeg') {
    // afftdn retarde le son de 25 ms : on complète la fin puis on retire ce retard.
    const n = new Wav(entree).echantillons, retard = Math.round(0.025 * HZ);
    await ffmpeg(['-i', entree, '-af', `apad=pad_len=${retard},afftdn=nr=14:nf=-45:tn=1,atrim=start_sample=${retard}:end_sample=${n + retard},asetpts=PTS-STARTPTS`, '-c:a', 'pcm_f32le', sortie]);
    return;
  }
  await avecVerrou(`nettoyage du son (${modele})`, () => lancer(join(RACINE, 'python/audio/.venv/bin/python'), [join(RACINE, 'python/montage/nettoyer.py')], {
    entree: JSON.stringify({ entree, sortie, modele }),
    env: { HF_HOME: DOSSIER_HF, HF_HUB_OFFLINE: '1' }, delaiMs: 60 * 60_000,
  }));
}

/** Volume perçu en LUFS, ou null pour un silence. */
async function volume(fichier: string): Promise<number | null> {
  const { erreurs } = await lancer('ffmpeg', ['-hide_banner', '-nostdin', '-i', fichier, '-vn', '-af', 'ebur128=framelog=quiet', '-f', 'null', '-']);
  const v = Number(/I:\s+(-?[\d.]+) LUFS/.exec(erreurs.slice(erreurs.lastIndexOf('Summary:')))?.[1]);
  return Number.isFinite(v) && v > -69 ? v : null;
}

/** Les plans de coupe faits sur l'original restent valables : dit comment les poser sur la version nettoyée. */
function conseilPlans(nom: string, original: string, neuf: string): { conseil?: string } {
  const dossier = join(dossierDe(nom), 'montages');
  const plans = (existsSync(dossier) ? readdirSync(dossier) : []).filter((f) => {
    if (!f.endsWith('.json')) return false;
    try { return (JSON.parse(readFileSync(join(dossier, f), 'utf8')) as { source?: string }).source === original; } catch { return false; }
  });
  const plan = plans.length ? `montages/${plans.sort().at(-1)}` : 'montages/<plan>.json';
  return { conseil: `Les plans de coupe faits sur ${original} valent pour ce média : rude assembler ${nom} --plan ${plan} --source ${neuf}` };
}

export async function nettoyerSon(nom: string, { source, force = 'leger', fichier, modele = 'mossformer2' }: { source: string; force?: Force; fichier?: string; modele?: Debruiteur }): Promise<Media & { modele: Debruiteur; conseil?: string }> {
  if (!(force in RESTE)) throw new ErreurRude(`Force inconnue : ${force}`, 'leger ou fort');
  const media = ouvrirMedia(nom, source);
  const sonde = await ausculter(media.chemin);
  if (!sonde.audio) throw new ErreurRude(`Aucun son à nettoyer dans ${source}`);
  const video = !!sonde.video;

  return avecDossier(async (travail) => {
    const brut = join(travail, 'brut.wav'), propre = join(travail, 'propre.wav'), final = join(travail, 'final.wav');
    await ffmpeg(['-i', media.chemin, '-map', '0:a:0', '-vn', '-af', `aresample=${HZ}:async=1:first_pts=0`, '-ac', '1', '-c:a', 'pcm_s16le', brut]);
    const echantillons = new Wav(brut).echantillons;

    let utilise = modele;
    dire(`débruitage (${modele})`);
    try {
      await debruiter(brut, propre, modele);
    } catch (e) {
      if (modele === 'ffmpeg') throw e;
      dire(`le modèle ${modele} a échoué, repli sur ffmpeg : ${messageDe(e).slice(-300)}`);
      utilise = 'ffmpeg';
      await debruiter(brut, propre, 'ffmpeg');
    }

    const reste = RESTE[force];
    const chaine = [
      `[0:a]aformat=sample_fmts=fltp[p];[1:a]aformat=sample_fmts=fltp[o]`,
      `[p][o]amix=inputs=2:weights='${1 - reste} ${reste}':normalize=0,${FINITION[force].join(',')},apad=whole_len=${echantillons},atrim=end_sample=${echantillons}[s]`,
    ].join(';');
    const traite = join(travail, 'traite.wav');
    await ffmpeg(['-i', propre, '-i', brut, '-filter_complex', chaine, '-map', '[s]', '-c:a', 'pcm_f32le', traite]);
    // La voix garde le niveau qu'elle avait, sans dépasser -1 dBFS.
    const avant = await volume(brut), apres = await volume(traite);
    const gain = avant !== null && apres !== null ? Math.max(-12, Math.min(20, avant - apres)) : 0;
    await ffmpeg(['-i', traite, '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=0.89:level=false:latency=true,aresample=${HZ},apad=whole_len=${echantillons},atrim=end_sample=${echantillons}`, '-ac', String(Math.min(2, sonde.audio!.channels ?? 1)), '-c:a', 'pcm_s24le', final]);

    const { chemin, relatif } = nouveauMedia(nom, fichier ?? `${nomSimple(media.chemin)}-nettoye`, video ? 'mov' : 'wav');
    try {
      if (video) await ffmpeg(['-i', media.chemin, '-i', final, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'pcm_s24le', '-movflags', '+faststart', '-f', 'mov', chemin]);
      else await ffmpeg(['-i', final, '-c:a', 'copy', chemin]);
    } catch (e) { rmSync(chemin, { force: true }); throw e; }

    const taille = video ? { largeur: sonde.video!.width!, hauteur: sonde.video!.height! } : {};
    const duree = ms(sonde.duree);
    ecrireFiche(chemin, {
      ...(media.fiche?.mots ? { mots: media.fiche.mots, texte: media.fiche.texte ?? '', langue: media.fiche.langue ?? 'fr' } : {}),
      fichier: relatif, outil: 'nettoyer', cree: new Date().toISOString(), duree, ...taille,
      demande: { source: media.relatif, force, modele: utilise, genre: video ? 'video' : 'son', racine: media.racine },
    });
    return { source: relatif, chemin, duree, ...taille, modele: utilise, ...conseilPlans(nom, media.relatif, relatif) };
  });
}

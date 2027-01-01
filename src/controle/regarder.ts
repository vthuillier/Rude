// Voir un fichier vidéo tel qu'il est : planche d'instants, ou image avant et après chaque changement de plan.
import { existsSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import { dossierProjets } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { dire, lancer } from '../noyau/processus.ts';
import { cheminMedia, dossierDe, lireProjet } from '../noyau/projet.ts';
import { PREFIXE } from '../rendu/habillage.ts';
import { destination } from '../rendu/index.ts';
import { fonte } from '../rendu/polices.ts';
import { couvreTout } from './verifier.ts';

/** Avec --coupes : images montrées par planche (avant et après comptent pour une coupe), et planches au plus. */
const PAR_PLANCHE = 12, PLANCHES = 5;

export interface OptionsRegard { source?: string; nombre?: number; de?: number; a?: number; t?: number[]; coupes?: boolean; sortie?: string }

/** Le fichier à regarder : donné tel quel, pris dans un projet (--source), ou son dernier rendu complet. */
function cible(quoi: string, source?: string): { fichier: string; projet?: string; rendu: boolean } {
  if (source) {
    lireProjet(quoi);
    const fichier = cheminMedia(quoi, source);
    if (!existsSync(fichier)) throw new ErreurRude(`Fichier introuvable : ${source}`);
    return { fichier, projet: quoi, rendu: false };
  }
  const direct = resolve(quoi);
  if (existsSync(direct) && statSync(direct).isFile()) {
    const [projet, ...reste] = relative(dossierProjets(), direct).split(sep);
    // Un fichier rangé dans un projet : la planche va dans ses rendus.
    const range = !!projet && !!reste.length && existsSync(join(dossierProjets(), projet, 'projet.json'));
    // Un rendu complet du projet, désigné par son chemin, se regarde comme désigné par le projet.
    const rendu = range && reste[0] === 'rendus' && basename(direct).startsWith(`${projet}-`) && !direct.includes('-extrait');
    return { fichier: direct, rendu, ...(range ? { projet } : {}) };
  }
  if (!/^[a-z0-9][a-z0-9-]*$/.test(quoi)) throw new ErreurRude(`Fichier introuvable : ${quoi}`);
  lireProjet(quoi);
  const rendus = join(dossierDe(quoi), 'rendus');
  const videos = existsSync(rendus)
    ? readdirSync(rendus).filter((f) => /\.(mp4|mov)$/i.test(f) && !f.startsWith('.') && !f.includes('-extrait')
        // Les extraits de `gif` d'avant s'appelaient « <projet>-<de>-<a> ».
        && !(f.startsWith(`${quoi}-`) && /^[\d.]+-[\d.]+\.mp4$/.test(f.slice(quoi.length + 1))))
      .map((f) => join(rendus, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
    : [];
  if (!videos.length) throw new ErreurRude(`Aucun rendu dans le projet « ${quoi} »`, `rude rendre ${quoi} --brouillon, ou --source medias/…`);
  return { fichier: videos[0]!, projet: quoi, rendu: true };
}

async function sonde(fichier: string) {
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-select_streams', 'V:0', '-show_entries', 'format=duration:stream=duration,width,height,avg_frame_rate:stream_side_data=rotation', '-of', 'json', fichier]);
  const d = JSON.parse(sortie.toString()) as { format?: { duration?: string }; streams?: { duration?: string; width: number; height: number; avg_frame_rate?: string; side_data_list?: { rotation?: number }[] }[] };
  const v = d.streams?.[0];
  if (!v) throw new ErreurRude(`Aucune image dans ${basename(fichier)}`);
  const [n, m] = (v.avg_frame_rate ?? '0/0').split('/').map(Number);
  const tourne = Math.abs(v.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
  return { duree: Number(v.duration) || Number(d.format?.duration) || 0, ips: n && m ? n / m : 30, largeur: tourne ? v.height : v.width, hauteur: tourne ? v.width : v.height };
}

/** Changements de plan vus dans l'image ; en RVB pour qu'un changement de couleur à clarté égale compte aussi. */
async function coupesDe(fichier: string, de: number, a: number): Promise<number[]> {
  const trouves: number[] = [];
  await lancer('ffmpeg', ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'info', '-ss', String(de), '-t', String(a - de), '-i', fichier,
    '-map', '0:V:0', '-vf', "scale=320:-2,format=rgb24,select='gt(scene,0.25)',showinfo", '-f', 'null', '-'], {
    surLigne: (l) => { const m = l.match(/Parsed_showinfo.*pts_time:([\d.]+)/); if (m) trouves.push(de + Number(m[1])); },
  });
  return trouves;
}

export async function regarder(quoi: string, o: OptionsRegard = {}) {
  const { fichier, projet, rendu } = cible(quoi, o.source);
  const s = await sonde(fichier);
  const image = 1 / s.ips;
  const fin = s.duree || Infinity;
  const de = o.de ?? 0, a = Math.min(o.a ?? fin, fin);
  if (!(de >= 0 && a > de)) throw new ErreurRude(`Extrait vide : de ${de} s à ${a} s pour ${fin.toFixed(2)} s`);
  const nombre = Math.round(o.nombre ?? 12);
  if (!(nombre >= 1 && nombre <= 60)) throw new ErreurRude('--nombre : de 1 à 60');

  // `chercher` : un peu avant l'image voulue, pour que ffmpeg ne la saute pas.
  let vues: { chercher: number; legende: string }[];
  let coupes: number[] | undefined;
  let autres: number[] = [];
  const parPlanche = o.coupes ? Math.round(o.nombre ?? PAR_PLANCHE) : 0;
  if (o.coupes) {
    dire('recherche des changements de plan');
    coupes = await coupesDe(fichier, de, a);
    const trier = (l: number[]) => l.sort((x, y) => x - y).filter((t, i, tous) => i === 0 || t - tous[i - 1]! > 2.5 * image);
    // Sur un rendu complet, les débuts de plans du projet font foi : un éclair d'effet ressemble à une coupe,
    // et un recadrage sur le même visage ne se détecte pas.
    const plans = rendu ? trier(lireProjet(projet!).calques.filter((c) => (c.type === 'video' || c.type === 'image' || (c.type === 'code' && c.module.startsWith(PREFIXE))) && couvreTout(c))
      .map((c) => c.debut).filter((t) => t > de + image && t < a - image)) : [];
    if (plans.length) {
      autres = trier(coupes).filter((t) => plans.every((p) => Math.abs(p - t) > 0.35));
      coupes = plans;
    } else coupes = trier(coupes);
    if (!coupes.length) throw new ErreurRude(`Aucun changement de plan détecté de ${de} s à ${a.toFixed(2)} s`, 'Sans --coupes : planche à intervalles réguliers');
    vues = coupes.slice(0, parPlanche * PLANCHES).flatMap((t) => [
      { chercher: t - 1.5 * image, legende: `${(t - image).toFixed(2)} s avant` },
      { chercher: t - 0.5 * image, legende: `${t.toFixed(2)} s après` },
    ]);
  } else {
    const temps = o.t ?? Array.from({ length: nombre }, (_, i) => (Number.isFinite(a) ? de + ((i + 0.5) * (a - de)) / nombre : de));
    if (temps.some((t) => !Number.isFinite(t) || t < 0)) throw new ErreurRude('--t : secondes séparées par des virgules');
    vues = temps.map((t) => {
      const c = Math.max(0, Math.min(t, fin - 1.5 * image));
      return { chercher: c - 0.5 * image, legende: `${c.toFixed(2)} s` };
    });
  }

  const paysage = s.largeur >= s.hauteur;
  const colonnes = Math.min(vues.length, o.coupes ? (paysage ? 4 : 6) : paysage ? 4 : 6);
  const l = vues.length === 1 ? Math.min(s.largeur, 1920) : paysage ? 480 : 310;
  const h = 2 * Math.round((l * s.hauteur) / s.largeur / 2);
  const images: Image[] = [];
  const extraire = async (i: number) => {
    const { sortie } = await lancer('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', Math.max(0, vues[i]!.chercher).toFixed(4), '-i', fichier,
      '-map', '0:V:0', '-frames:v', '1', '-vf', `scale=${l}:${h}`, '-f', 'image2pipe', '-c:v', 'png', 'pipe:1']);
    if (!sortie.length) throw new ErreurRude(`Aucune image à ${vues[i]!.legende}`);
    images[i] = await loadImage(sortie);
  };
  // Quatre décodages à la fois : assez pour aller vite, sans saturer la machine.
  let suivant = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (suivant < vues.length) await extraire(suivant++); }));

  const bord = 8, legende = 28;
  const planche = async (de: number, vuesIci: typeof vues, sortie: string) => {
    const lignes = Math.ceil(vuesIci.length / colonnes);
    const toile = createCanvas(colonnes * (l + bord) + bord, lignes * (h + legende + bord) + bord);
    const x = toile.getContext('2d');
    x.fillStyle = '#2b2b30';
    x.fillRect(0, 0, toile.width, toile.height);
    x.font = fonte(600, 18);
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    vuesIci.forEach((v, i) => {
      const px = bord + (i % colonnes) * (l + bord), py = bord + Math.floor(i / colonnes) * (h + legende + bord);
      x.drawImage(images[de + i]!, px, py, l, h);
      x.fillStyle = '#ffffff';
      x.fillText(v.legende, px + l / 2, py + h + legende / 2);
    });
    writeFileSync(sortie, await toile.encode('png'));
  };

  const base = basename(fichier, extname(fichier));
  const dossier = projet ? join(dossierDe(projet), 'rendus') : join(tmpdir(), 'rude-regard');
  // Vérifiée avant d'écrire : ni un média, ni la vidéo regardée.
  const ecrire = (demandee: string) => {
    const f = destination(projet, demandee, '');
    if (existsSync(f) && realpathSync.native(f) === realpathSync.native(fichier)) throw new ErreurRude(`--sortie ne remplace pas la vidéo regardée : ${demandee}`);
    return f;
  };
  const sortie = ecrire(o.sortie ?? join(dossier, `${base}-${o.coupes ? 'coupes' : 'regard'}.png`));
  // Beaucoup de coupes : plusieurs planches, la suite numérotée « -2 », « -3 »…
  const taille = o.coupes ? 2 * parPlanche : vues.length;
  const fichiers: string[] = [];
  for (let i = 0; i < vues.length; i += taille) {
    const f = i ? ecrire(sortie.replace(/(\.png)?$/i, `-${i / taille + 1}.png`)) : sortie;
    await planche(i, vues.slice(i, i + taille), f);
    fichiers.push(f);
  }
  const notes = coupes ? [
    ...(coupes.length > vues.length / 2 ? [`${coupes.length} changements de plan, ${vues.length / 2} montrés : --de ${coupes[vues.length / 2]!.toFixed(2)} pour la suite`] : []),
    ...(autres.length ? [`${autres.length} autre(s) saut(s) d’image sans changement de calque (éclairs, effets, coupes dans la source) à ${autres.slice(0, 10).map((t) => t.toFixed(2)).join(', ')}${autres.length > 10 ? '…' : ''} : --t pour les voir`] : []),
  ] : [];
  return {
    fichier: sortie, ...(fichiers.length > 1 ? { fichiers } : {}), source: fichier, duree: s.duree, largeur: s.largeur, hauteur: s.hauteur,
    ...(coupes ? { coupes: coupes.map((t) => Math.round(t * 1000) / 1000) } : {}),
    ...(notes.length ? { note: notes.join(' ; ') } : {}),
  };
}

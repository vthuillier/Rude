// Charge un projet et vérifie tous ses fichiers avant le premier calcul.
import { existsSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadImage } from '@napi-rs/canvas';
import { lireConfig } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { lancer } from '../noyau/processus.ts';
import { lireRythme } from '../montage/rythme.ts';
import { cheminMedia, dureeProjet, lireProjet, lireSousTitres } from '../noyau/projet.ts';
import './alias.ts'; // `rude/anime` pour les modules des calques `code`
import type { Calque, CalqueCode, CalqueVideo, PisteSon, Projet, SousTitres } from '../noyau/types.ts';
import type { Dessin } from './calques.ts';
import { creerLut, type Lut } from './etalonnage.ts';
import { PREFIXE, preparerHabillage } from './habillage.ts';
import { chargerPolices } from './polices.ts';
import { sonA } from './rythme.ts';
import type { SourceVideo } from './video.ts';

export interface SourceSon { fichier: string; duree: number }

export interface Montage {
  nom: string;
  projet: Projet;
  largeur: number;
  hauteur: number;
  ips: number;
  /** Dimensions du format, avant la réduction du brouillon. */
  plein: { largeur: number; hauteur: number };
  /** Nombre d'images. */
  images: number;
  fichiers: Map<Calque, string>;
  videos: Map<CalqueVideo, SourceVideo>;
  dessins: Map<Calque, Dessin>;
  sons: Map<PisteSon, SourceSon>;
  sousTitres: SousTitres | null;
  /** Tables de couleurs des calques étalonnés. */
  luts: Map<Calque, Lut>;
}

async function sonderSource(fichier: string): Promise<SourceVideo & { video: boolean }> {
  const { sortie } = await lancer('ffprobe', [
    '-v', 'error', '-of', 'json', '-show_entries',
    'format=duration:stream=duration,codec_type,codec_name,width,height,sample_aspect_ratio,color_space:stream_side_data=rotation:stream_disposition=attached_pic', fichier,
  ]);
  const d = JSON.parse(sortie.toString()) as {
    format?: { duration?: string };
    streams?: { duration?: string; codec_type: string; codec_name: string; width?: number; height?: number; sample_aspect_ratio?: string; color_space?: string; side_data_list?: { rotation?: number }[]; disposition?: { attached_pic?: number } }[];
  };
  // La pochette d'un MP3 n'est pas une vidéo.
  const v = d.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const [n, m] = (v?.sample_aspect_ratio ?? '1:1').split(':').map(Number);
  let largeur = Math.round((v?.width ?? 0) * (n && m ? n / m : 1));
  let hauteur = v?.height ?? 0;
  if (Math.abs(v?.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0) % 180 === 90) [largeur, hauteur] = [hauteur, largeur];
  return {
    fichier, largeur, hauteur,
    // La durée de la piste vidéo prime : le son d'un conteneur peut être plus long.
    duree: Number(v?.duration) || Number(d.format?.duration) || 0,
    codec: v?.codec_name ?? '',
    matrice: v?.color_space ?? 'unknown',
    audio: !!d.streams?.some((s) => s.codec_type === 'audio'),
    video: !!v,
  };
}

/** Ajoute `infos.son` aux dessins d'un calque qui écoute une piste. */
function ecouter(nom: string, projet: Projet, c: CalqueCode, dessin: Dessin): Dessin {
  if (!c.son) return dessin;
  const piste = projet.sons.find((s) => s.id === c.son)!;
  const rythme = lireRythme(nom, piste.source);
  const attaques = rythme.attaques.map((a) => a.t);
  return (ctx, infos) => dessin(ctx, { ...infos, son: sonA(rythme, attaques, piste, c.debut + infos.t) });
}

export async function charger(nom: string, options: { format?: string | undefined; brouillon?: boolean | undefined; sousTitres?: string | undefined } = {}): Promise<Montage> {
  const projet = lireProjet(nom);
  if (options.sousTitres) projet.sousTitres = { ...projet.sousTitres, fichier: options.sousTitres };
  let format = projet.format;
  if (options.format) {
    const formats = lireConfig().formats;
    const f = formats[options.format];
    if (!f) throw new ErreurRude(`Format inconnu : ${options.format}`, `Formats : ${Object.keys(formats).join(', ')}`);
    format = f;
  }
  const reduire = (v: number) => (options.brouillon ? 2 * Math.round(v / 4) : v);
  const duree = dureeProjet(projet);
  if (!(duree > 0)) throw new ErreurRude(`Le projet « ${nom} » est vide : ni calque ni durée`);
  chargerPolices();

  const montage: Montage = {
    nom, projet, ips: format.ips,
    plein: { largeur: format.largeur, hauteur: format.hauteur },
    largeur: reduire(format.largeur), hauteur: reduire(format.hauteur),
    images: Math.max(1, Math.round(duree * format.ips)),
    fichiers: new Map(), videos: new Map(), dessins: new Map(), sons: new Map(), sousTitres: null, luts: new Map(),
  };

  const erreurs: string[] = [];
  const trouver = (qui: string, source: string): string | null => {
    const chemin = cheminMedia(nom, source);
    if (existsSync(chemin) && statSync(chemin).isFile()) return chemin;
    erreurs.push(`${qui} : fichier introuvable : ${chemin}`);
    return null;
  };
  // Un fichier cité par plusieurs calques n'est ouvert qu'une fois.
  const memo = <T>(lire: (chemin: string) => Promise<T>) => {
    const vus = new Map<string, Promise<T>>();
    return (chemin: string) => vus.get(chemin) ?? vus.set(chemin, lire(chemin)).get(chemin)!;
  };
  const sonder = memo(sonderSource);
  const ouvrir = memo(async (chemin) => void (await loadImage(chemin)));
  const luts = new Map<string, Lut | null>();
  // Les lectures partent d'avance, six au plus à la fois ; la vérification qui suit garde son ordre et ses messages.
  type Lecture = { lire: (chemin: string) => Promise<unknown>; source: string };
  const avance = [
    ...projet.calques.flatMap((c): Lecture[] => (c.type === 'video' ? [{ lire: sonder, source: c.source }] : c.type === 'image' ? [{ lire: ouvrir, source: c.source }] : [])),
    ...projet.sons.map((s) => ({ lire: sonder, source: s.source })),
  ].values();
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (const { lire, source } of avance) {
      // Un échec est redit à sa place par la vérification.
      try {
        const chemin = cheminMedia(nom, source);
        if (statSync(chemin).isFile()) await lire(chemin);
      } catch { /* voir plus bas */ }
    }
  }));
  const essayer = async (qui: string, chemin: string, action: () => Promise<void>) => {
    try { await action(); } catch (e) { erreurs.push(`${qui} : ${chemin} inutilisable : ${messageDe(e)}`); }
  };

  for (const c of projet.calques) {
    if (c.type === 'texte' || c.type === 'forme') continue;
    const qui = `calque « ${c.id} »`;
    const chemin = trouver(qui, c.type === 'code' ? c.module : c.source);
    if (!chemin) continue;
    montage.fichiers.set(c, chemin);
    if (c.type !== 'code' && c.etalonnage) {
      const e = c.etalonnage;
      const cube = e.lut ? trouver(qui, e.lut) : null;
      if (e.lut && !cube) continue;
      await essayer(qui, cube ?? chemin, async () => {
        const cle = JSON.stringify([e, cube]);
        let lut = luts.get(cle);
        if (lut === undefined) luts.set(cle, (lut = creerLut(e, cube)));
        if (lut) montage.luts.set(c, lut);
      });
    }
    await essayer(qui, chemin, async () => {
      if (c.type === 'image') await ouvrir(chemin);
      else if (c.type === 'video') {
        const s = await sonder(chemin);
        if (!s.video) throw new Error('aucune piste vidéo');
        // Certains conteneurs ne donnent pas de durée : la fin se voit alors au décodage.
        montage.videos.set(c, { ...s, duree: s.duree || Infinity });
      } else if (c.module.startsWith(PREFIXE)) montage.dessins.set(c, await preparerHabillage(nom, c.module, c.parametres, !!c.son, { debut: c.debut, duree: c.duree, sons: projet.sons, sousTitres: projet.sousTitres?.fichier }));
      else {
        const module = (await import(`${pathToFileURL(chemin).href}?v=${statSync(chemin).mtimeMs}`)) as { dessiner?: unknown };
        if (typeof module.dessiner !== 'function') throw new Error('le module doit exporter une fonction « dessiner(ctx, infos) »');
        montage.dessins.set(c, module.dessiner as Dessin);
      }
    });
  }
  // À part des modules : une analyse manquante n'est pas la faute du dessin.
  for (const [c, dessin] of montage.dessins) {
    try { montage.dessins.set(c, ecouter(nom, projet, c as CalqueCode, dessin)); } catch (e) { erreurs.push(`calque « ${c.id} » : ${messageDe(e)}`); }
  }
  for (const s of projet.sons) {
    const qui = `son « ${s.id} »`;
    const chemin = trouver(qui, s.source);
    if (!chemin) continue;
    await essayer(qui, chemin, async () => {
      const infos = await sonder(chemin);
      if (!infos.audio) throw new Error('aucune piste audio');
      montage.sons.set(s, { fichier: chemin, duree: infos.duree || Infinity });
    });
  }
  if (projet.sousTitres) {
    const chemin = trouver('sous-titres', projet.sousTitres.fichier);
    if (chemin) {
      await essayer('sous-titres', chemin, async () => {
        const s = lireSousTitres(chemin);
        if (!Array.isArray(s.segments)) throw new Error('champ « segments » manquant');
        montage.sousTitres = s;
      });
    }
  }
  if (erreurs.length) throw new ErreurRude(`Montage incomplet :\n- ${erreurs.join('\n- ')}`);
  return montage;
}

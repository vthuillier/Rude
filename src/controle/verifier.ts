// `rude verifier` : les médias sont là (sinon échec), puis des conseils sur ce qu'on ne verrait qu'après le rendu.
// Un conseil ne bloque jamais. Chacun nomme le calque, les temps et le remède ; dans le doute, on se tait.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { lancer } from '../noyau/processus.ts';
import { cheminMedia, dossierDe, dureeProjet, lireFiche, lireProjet, lireSousTitres } from '../noyau/projet.ts';
import type { Analyse, Calque, CalqueImage, CalqueTexte, CalqueVideo, Projet } from '../noyau/types.ts';
import { echelleMax, etatDe } from '../rendu/animation.ts';
import { fenetreA, fenetreDeBase } from '../rendu/cadre.ts';
import { PREFIXE, boiteHabillage, type Boite } from '../rendu/habillage.ts';
import { charger } from '../rendu/montage.ts';
import { fonte } from '../rendu/polices.ts';
import { Scene } from '../rendu/scene.ts';
import { creerSousTitres } from '../rendu/soustitres.ts';
import { couper, largeurDe, lettresDe, type Style } from '../rendu/texte.ts';

/** Secondes par mot qu'il faut pour lire un texte à l'écran, et le minimum pour le voir. */
const LECTURE = { parMot: 0.25, mot: 0.35, phrase: 0.7 };
/** Parts du cadre vertical couvertes par l'interface des plateformes. */
const ZONE = { haut: 0.12, bas: 0.8 };
/** En dessous (part du petit côté), illisible sur un téléphone. */
const TAILLE_MIN = 0.028;
const AGRANDI_MAX = 1.8;

const s = (t: number) => t.toFixed(2);
const entre = (a: number, b: number) => `${s(a)}–${s(b)} s`;
const qui = (c: Calque) => `calque « ${c.id} » (${entre(c.debut, c.debut + c.duree)})`;

interface Sonde { duree: number; largeur: number; hauteur: number }
async function sonder(chemin: string): Promise<Sonde> {
  const { sortie } = await lancer('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=duration,codec_type,width,height:stream_side_data=rotation:stream_disposition=attached_pic', '-of', 'json', chemin]);
  const d = JSON.parse(sortie.toString()) as { format?: { duration?: string }; streams?: { codec_type: string; duration?: string; width?: number; height?: number; side_data_list?: { rotation?: number }[]; disposition?: { attached_pic?: number } }[] };
  const v = d.streams?.find((f) => f.codec_type === 'video' && !f.disposition?.attached_pic);
  const tourne = Math.abs(v?.side_data_list?.find((x) => x.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
  const [l, h] = [v?.width ?? 0, v?.height ?? 0];
  return { duree: Number(v?.duration) || Number(d.format?.duration) || 0, largeur: tourne ? h : l, hauteur: tourne ? l : h };
}

/** Boîte dessinée d'un texte à l'échelle 1, en pixels du cadre : la mise en page du rendu, sans l'interligne autour. */
function mesurer(c: CalqueTexte, W: number, H: number) {
  const petit = Math.min(W, H);
  const px = (c.taille ?? 0.07) * petit;
  const style: Style = { police: c.police, graisse: c.graisse ?? 700, px, couleur: '#fff' };
  const lignes = couper(c.texte, style, (c.largeurMax ?? 0.85) * W);
  const marge = c.fond ? (c.fond.marge !== undefined ? c.fond.marge * petit : px * 0.35) : 0;
  return { l: Math.max(...lignes.map((t) => largeurDe(t, style))) + 2 * marge, h: (lignes.length - 1) * px * (c.interligne ?? 1.2) + px + 2 * marge };
}

/** Bords (fractions du cadre) du calque à trois instants où il est posé, hors entrée et sortie. */
function bords(c: Calque, l: number, h: number, W: number, H: number) {
  const a = c.entree?.duree ?? 0, z = c.duree - (c.sortie?.duree ?? 0);
  return [0.1, 0.5, 0.9].map((p) => {
    const e = etatDe(c, z > a ? a + p * (z - a) : c.duree / 2);
    const r = (e.rotation * Math.PI) / 180;
    const dl = ((Math.abs(l * Math.cos(r)) + Math.abs(h * Math.sin(r))) * e.echelle) / 2 / W;
    const dh = ((Math.abs(l * Math.sin(r)) + Math.abs(h * Math.cos(r))) * e.echelle) / 2 / H;
    return { g: e.x - dl, d: e.x + dl, haut: e.y - dh, bas: e.y + dh, opacite: e.opacite };
  });
}
const aux2tiers = <T>(l: T[], test: (b: T) => boolean) => l.filter(test).length >= 2;

const eteint = (c: Calque) => c.opacite === 0 && !c.cles?.opacite?.length;

/** Les habillages prêts à poser ne remplissent pas tous l'image : un bandeau seul laisse l'écran vide derrière lui. */
function habillagePartiel(c: Calque): boolean {
  if (c.type !== 'code' || !c.module.startsWith(PREFIXE)) return false;
  const nom = c.module.slice(PREFIXE.length);
  return !(nom === 'fond' || (nom === 'cinetique' && c.parametres?.['fond'] !== 'transparent') || nom === 'fin' || nom === 'generique' || (nom === 'titre' && c.parametres?.['style'] !== 'contour'));
}

export function couvreTout(c: Calque): boolean {
  if (c.type === 'code') return !habillagePartiel(c);
  if (c.type === 'texte' || (c.type === 'forme' && c.forme !== 'rectangle')) return false;
  const e = etatDe(c, c.duree / 2);
  const l = (c.largeur ?? 1) * e.echelle, h = (c.hauteur ?? 1) * e.echelle;
  return l >= 0.98 && h >= 0.98 && e.x - l / 2 <= 0.01 && e.x + l / 2 >= 0.99 && e.y - h / 2 <= 0.01 && e.y + h / 2 >= 0.99;
}

/** Suites d'images sans rien qui réponde au test. */
function trous(images: number, ips: number, presents: { debut: number; fin: number }[]): { debut: number; fin: number }[] {
  const couvert = new Uint8Array(images);
  // Même règle que le rendu : visible de debut à debut + duree, à une demi-milliseconde près.
  for (const p of presents) couvert.fill(1, Math.max(0, Math.ceil((p.debut - 5e-4) * ips)), Math.max(0, Math.min(images, Math.ceil((p.fin - 5e-4) * ips))));
  const rendu: { debut: number; fin: number }[] = [];
  for (let n = 0; n < images; n++) {
    if (couvert[n]) continue;
    let m = n;
    while (m < images && !couvert[m]) m++;
    rendu.push({ debut: n / ips, fin: m / ips });
    n = m;
  }
  return rendu;
}

export async function conseiller(nom: string, p: Projet): Promise<string[]> {
  const { largeur: W, hauteur: H, ips } = p.format;
  const total = dureeProjet(p);
  if (!(total > 0)) return ['projet vide : ni calque ni durée'];
  const vertical = H / W > 1.5;
  const par = new Map<string, string[]>();
  const dire = (genre: string, message: string) => { par.set(genre, [...(par.get(genre) ?? []), message]); };

  const sondes = new Map<string, Promise<Sonde>>();
  const sonde = (source: string) => {
    let v = sondes.get(source);
    if (!v) sondes.set(source, (v = sonder(cheminMedia(nom, source))));
    return v;
  };
  /** Les tailles des vidéos, pour y replacer les visages. */
  const sondees = new Map<string, Sonde>();
  // Les sondes partent ensemble, huit à la fois.
  const sources = [...new Set([...p.calques.flatMap((c) => (c.type === 'video' ? [c.source] : [])), ...p.sons.map((x) => x.source)])];
  for (let i = 0; i < sources.length; i += 8) await Promise.allSettled(sources.slice(i, i + 8).map(sonde));

  const presences: { debut: number; fin: number; c: Calque }[] = [];
  const paroles: { id: string; debut: number; fin: number; entree?: number; sortie?: number }[] = [];
  const textes: { c: CalqueTexte; boite: ReturnType<typeof bords>[number]; debut: number; fin: number }[] = [];

  const habillages: { c: Calque; boite: Boite; debut: number; fin: number }[] = [];

  for (const c of p.calques) {
    let finVisible = Math.min(c.debut + c.duree, total);
    if (c.debut >= total - 1e-3) { dire('invisible', `${qui(c)} : commence après la fin de la vidéo (${s(total)} s) : avancez « debut » ou allongez « duree » du projet`); continue; }
    if (eteint(c)) { dire('invisible', `${qui(c)} : opacité 0, jamais visible : retirez-le ou animez « opacite »`); continue; }
    const passages = (c.entree?.duree ?? 0) + (c.sortie?.duree ?? 0);
    if (passages > c.duree + 1e-6) dire('passages', `${qui(c)} : entrée + sortie (${s(passages)} s) plus longues que le calque (${s(c.duree)} s) : raccourcissez-les`);
    // Le « cadre » d'une vidéo n'est pas visé : le suivi d'un visage place souvent une clé au-delà, à dessein.
    const cles = Object.entries(c.cles ?? {}).flatMap(([n, l]) => l.map((k) => [n, k.t] as const));
    const tard = cles.filter(([, t]) => t > c.duree + 0.1);
    if (tard.length) dire('cles', `${qui(c)} : clés après la fin du calque (${[...new Set(tard.map(([n]) => n))].join(', ')} jusqu’à t=${s(Math.max(...tard.map(([, t]) => t)))} s pour ${s(c.duree)} s) : « t » se compte depuis le début du calque`);

    if (c.type === 'video') {
      try {
        const src = await sonde(c.source);
        sondees.set(c.source, src);
        const depart = c.depart ?? 0, vitesse = c.vitesse ?? 1;
        if (src.duree && depart >= src.duree - 0.01) dire('depart', `${qui(c)} : « depart » ${s(depart)} s hors de la source (${s(src.duree)} s) : image figée tout du long, choisissez un départ plus tôt`);
        else if (src.duree) {
          const dure = (src.duree - depart) / vitesse;
          if (c.fin === 'masquer') finVisible = Math.min(finVisible, c.debut + dure);
          else if (!c.fin && finVisible - c.debut - dure > Math.max(0.1, 2 / ips)) {
            dire('figee', `${qui(c)} : la source finit à ${s(c.debut + dure)} s, image figée pendant ${s(finVisible - c.debut - dure)} s : raccourcissez « duree », baissez « vitesse », ou mettez « fin »: "boucler" (ou "figer" si c’est voulu)`);
          }
        }
        if (c.parle && c.gain !== undefined) paroles.push({ id: c.id, debut: c.debut, fin: finVisible });
      } catch (e) { dire('illisible', `${qui(c)} : ${c.source} illisible : ${messageDe(e).slice(0, 200)}`); }
    }
    presences.push({ debut: c.debut, fin: finVisible, c });
    // Un habillage déplacé ou transformé par son calque n'est plus là où sa mesure le dit : on se tait.
    if (c.type === 'code' && c.module.startsWith(PREFIXE) && [c.x, c.y, c.echelle, c.rotation, c.cles].every((v) => v === undefined)) {
      const zone = boiteHabillage(c.module, c.parametres, p.format);
      if (zone) habillages.push({ c, boite: zone, debut: c.debut, fin: finVisible });
    }

    if (c.type === 'image') await tropPetite(c);
    if (c.type !== 'texte') continue;
    let boite: { l: number; h: number };
    try { boite = mesurer(c, W, H); } catch (e) { dire('police', `${qui(c)} : ${messageDe(e)}`); continue; }
    const places = bords(c, boite.l, boite.h, W, H).filter((b) => b.opacite > 0.05);
    if (places.length) textes.push({ c, boite: places[Math.floor(places.length / 2)]!, debut: c.debut, fin: finVisible });
    const x = 0.005;
    const dehors = (b: (typeof places)[number]) => b.g < -x || b.d > 1 + x || b.haut < -x || b.bas > 1 + x;
    if (aux2tiers(places, dehors)) dire('cadre', `${qui(c)} : « ${c.texte.slice(0, 30)} » sort du cadre : réduisez « taille » ou « largeurMax », ou recentrez (x, y)`);
    else if (vertical) {
      if (aux2tiers(places, (b) => b.haut < ZONE.haut - x)) dire('zone', `${qui(c)} : texte dans les 12 % du haut (bord à ${Math.round(places[0]!.haut * 100)} %), couvert par l’interface : descendez « y »`);
      else if (aux2tiers(places, (b) => b.bas > ZONE.bas + x)) dire('zone', `${qui(c)} : texte dans les 20 % du bas (bord à ${Math.round(Math.max(...places.map((b) => b.bas)) * 100)} %), couvert par l’interface : remontez « y »`);
    }
    const taille = (c.taille ?? 0.07) * echelleMax(c);
    if (taille < TAILLE_MIN) dire('petit', `${qui(c)} : texte de taille ${taille.toFixed(3)}, illisible sur un téléphone : « taille » d’au moins ${TAILLE_MIN + 0.007}`);

    const mots = c.texte.split(/\s+/).filter((m) => /[\p{L}\p{N}]/u.test(m)).length;
    if (!mots) continue;
    const visible = finVisible - c.debut;
    const animation = c.animation ?? 'aucune';
    const unites = animation === 'aucune' ? 1 : animation === 'mots' ? c.texte.split(/\s+/).filter(Boolean).length : lettresDe(c.texte).filter((l) => l.trim()).length;
    // Les animations ajoutées depuis (rebond, vague…) avancent mot à mot.
    const cadence = c.cadence ?? ({ aucune: 0, lettres: 0.04, machine: 0.06 } as Record<string, number>)[animation] ?? 0.12;
    const apparition = (unites - 1) * cadence;
    if (apparition >= visible) dire('lecture', `${qui(c)} : l’animation « ${animation} » dure ${s(apparition)} s, la fin du texte n’apparaît jamais : allongez « duree » ou réduisez « cadence »`);
    else {
      const faut = mots === 1 ? LECTURE.mot : Math.max(LECTURE.phrase, mots * LECTURE.parMot);
      // Un texte qui s'écrit se lit en partie pendant qu'il arrive.
      if (visible - apparition / 2 < faut - 1e-3) dire('lecture', `${qui(c)} : ${mots} mot(s) affiché(s) ${s(visible)} s, trop court pour lire : « duree » d’au moins ${s(faut + apparition / 2)} s ou moins de texte`);
    }
  }

  async function tropPetite(c: CalqueImage) {
    try {
      const i = await loadImage(cheminMedia(nom, c.source));
      const bl = (c.largeur ?? 1) * W, bh = (c.hauteur ?? 1) * H;
      const zoom = c.camera ? Math.max(c.camera.de.zoom, c.camera.a.zoom) : 1;
      const f = (c.cadrage === 'contenir' ? Math.min : Math.max)(bl / i.width, bh / i.height) * zoom * echelleMax(c);
      if (f > AGRANDI_MAX) dire('resolution', `${qui(c)} : ${c.source} (${i.width}x${i.height}) agrandie ${f.toFixed(1)} fois, floue : image plus grande, boîte plus petite ou moins de zoom`);
    } catch (e) { dire('illisible', `${qui(c)} : ${c.source} illisible : ${messageDe(e).slice(0, 200)}`); }
  }

  // Écran vide : aucun calque du tout ; ou le fond qui apparaît brièvement entre deux plans pleins.
  const images = Math.max(1, Math.round(total * ips));
  const vides = trous(images, ips, presences.filter((x) => !habillagePartiel(x.c)));
  for (const t of vides) dire('vide', `écran vide de ${entre(t.debut, t.fin)} : aucun plan, texte ni décor, seul le fond ${p.fond ?? '#000000'} : prolongez le plan précédent ou avancez le suivant`);
  const pleins = presences.filter((x) => couvreTout(x.c));
  for (const t of trous(images, ips, pleins)) {
    if (t.fin - t.debut >= 1 || t.debut === 0 || t.fin >= total - 1 / ips || vides.some((v) => v.debut < t.fin && v.fin > t.debut)) continue;
    const avant = pleins.find((x) => Math.abs(x.fin - t.debut) < 1.5 / ips), apres = pleins.find((x) => Math.abs(x.debut - t.fin) < 1.5 / ips);
    if (avant && apres) dire('vide', `le fond apparaît de ${entre(t.debut, t.fin)} entre « ${avant.c.id} » et « ${apres.c.id} » : faites-les se toucher ou se chevaucher`);
  }
  enchainements();
  /**
   * Un plan qui entre (zoom, iris, volets, fondu…) ou sort laisse voir le dessous pendant ce passage.
   * Ne sont visés que les raccords : un fondu depuis ou vers le fond (début, fin, sortie suivie d'une entrée) est voulu.
   */
  function enchainements() {
    const marge = 1.5 / ips;
    const seul = (moi: Calque, a: number, z: number) => trous(images, ips, [{ debut: 0, fin: a }, { debut: z, fin: total }, ...pleins.filter((x) => x.c !== moi)]);
    for (const { c, debut, fin } of pleins) {
      const e = c.entree?.duree ?? 0, so = c.sortie?.duree ?? 0;
      if (e && debut > marge) {
        const avant = pleins.find((x) => x.c !== c && !x.c.sortie && x.fin >= debut - marge && x.fin < debut + 0.8 * e);
        const trou = avant && seul(c, debut, Math.min(debut + e, fin))[0];
        if (trou && trou.fin - trou.debut >= Math.max(2 / ips, 0.2 * e) - 1e-6) {
          dire('raccord', `${qui(c)} : entre en « ${c.entree!.effet} » sur du vide de ${entre(trou.debut, trou.fin)}, le fond se voit : prolongez « ${avant.c.id} » jusqu’à ${s(debut + e)} s (la durée de l’entrée)`);
        }
      }
      if (so && fin < total - marge) {
        const apres = pleins.find((x) => x.c !== c && !x.c.entree && x.debut <= fin + marge && x.debut > fin - 0.8 * so);
        const trou = apres && seul(c, Math.max(debut, fin - so), fin)[0];
        if (trou && trou.fin - trou.debut >= Math.max(2 / ips, 0.2 * so) - 1e-6) {
          dire('raccord', `${qui(c)} : sort en « ${c.sortie!.effet} » sans rien dessous de ${entre(trou.debut, trou.fin)}, le fond se voit : avancez « ${apres.c.id} » à ${s(fin - so)} s (et allongez-le d’autant)`);
        }
      }
    }
  }

  for (const x of p.sons) {
    const son = `son « ${x.id} »`;
    if (x.debut >= total - 1e-3) { dire('son', `${son} : commence à ${s(x.debut)} s, après la fin (${s(total)} s) : jamais entendu`); continue; }
    let src: Sonde;
    try { src = await sonde(x.source); } catch (e) { dire('illisible', `${son} : ${x.source} illisible : ${messageDe(e).slice(0, 200)}`); continue; }
    const depart = x.depart ?? 0, vitesse = x.vitesse ?? 1;
    if (src.duree && depart >= src.duree - 0.01) { dire('depart', `${son} : « depart » ${s(depart)} s hors de la source (${s(src.duree)} s) : muet, choisissez un départ plus tôt`); continue; }
    // En secondes du montage : une piste accélérée consomme sa source plus vite.
    const reste = ((src.duree || Infinity) - depart) / vitesse;
    const longueur = x.boucle ? (x.duree ?? total - x.debut) : Math.min(x.duree ?? Infinity, reste);
    const fin = x.debut + longueur;
    if (x.role === 'voix' || x.role === 'effet') {
      const tous = x.role === 'voix' ? lireFiche(cheminMedia(nom, x.source))?.mots : undefined;
      // Seulement les mots de l'extrait joué : un plan de dérushage ne prend qu'un morceau du média.
      const joue = depart + longueur * vitesse;
      const mots = tous?.filter((m) => m.fin > depart && m.debut < joue);
      const dit = mots?.length ? { debut: x.debut + Math.max(0, mots[0]!.debut - depart) / vitesse, fin: x.debut + (mots.at(-1)!.fin - depart) / vitesse } : null;
      // Une voix posée seule et depuis son début, puis raccourcie : ses derniers mots manquent.
      const tronquee = !depart && x.duree !== undefined && p.sons.filter((y) => y.source === x.source).length === 1 ? tous?.at(-1)?.fin : undefined;
      if ((dit?.fin ?? fin) > total + (dit ? 0.05 : 0.3)) dire('son', `${son} : finit à ${s(dit?.fin ?? fin)} s, la vidéo à ${s(total)} s : coupé, avancez « debut » ou allongez la vidéo`);
      else {
        const parle = tronquee !== undefined ? x.debut + tronquee / vitesse : dit?.fin;
        if (parle !== undefined && parle > fin + 0.1) dire('son', `${son} : « duree » coupe la voix à ${s(fin)} s alors qu’elle parle jusqu’à ${s(parle)} s`);
      }
      if (x.role === 'voix') paroles.push({ id: x.id, debut: Math.max(x.debut, dit?.debut ?? x.debut), fin: Math.min(fin, total, dit?.fin ?? fin), entree: x.fonduEntree ?? 0, sortie: x.fonduSortie ?? 0 });
    } else if (!x.fonduSortie && fin >= total - 0.05 && (x.boucle || reste - (total - x.debut) > 0.5)) {
      dire('fondu', `${son} (${x.role}) : coupé net à la fin de la vidéo (${s(total)} s) : ajoutez « fonduSortie » (1 à 2 s)${x.duree !== undefined && fin > total + 0.05 ? ' et ramenez « duree » à la fin' : ''}`);
    }
  }

  paroles.sort((a, b) => a.debut - b.debut);
  paroles.forEach((a, i) => {
    for (const b of paroles.slice(i + 1)) {
      const fin = Math.min(a.fin, b.fin);
      // Un fondu enchaîné : l'une s'éteint pendant que l'autre arrive, c'est voulu.
      if (fin - b.debut > Math.max(0.3, Math.min(a.sortie ?? 0, b.entree ?? 0) + 0.05)) dire('voix', `voix superposées de ${entre(b.debut, fin)} : « ${a.id} » et « ${b.id} » parlent ensemble : décalez la seconde ou retirez son « parle »/« gain »`);
    }
  });

  superposes();
  /** Deux habillages, ou un habillage et un texte, au même endroit en même temps. Un passage de 0,35 s est un fondu. */
  function superposes() {
    const rang = (c: Calque) => p.calques.indexOf(c);
    habillages.forEach((a, i) => {
      for (const b of [...habillages.slice(i + 1), ...textes]) {
        const debut = Math.max(a.debut, b.debut), fin = Math.min(a.fin, b.fin);
        const large = Math.min(a.boite.d, b.boite.d) - Math.max(a.boite.g, b.boite.g), haut = Math.min(a.boite.bas, b.boite.bas) - Math.max(a.boite.haut, b.boite.haut);
        if (fin - debut <= 0.35 || large <= 0.01 || haut <= 0.004) continue;
        // Un plan plein cadre posé entre les deux cache celui du dessous.
        const [bas, dessus] = [rang(a.c), rang(b.c)].sort((x, y) => x - y);
        if (presences.some((x) => rang(x.c) > bas! && rang(x.c) < dessus! && x.debut <= debut && x.fin >= fin && couvreTout(x.c))) continue;
        dire('recouvrement', `${qui(a.c)} et ${qui(b.c)} se chevauchent de ${entre(debut, fin)} : changez « y » (« parametres.y » pour un habillage) ou décalez-les dans le temps`);
      }
    });
  }

  visages();
  /** Un habillage ou un texte posé sur un visage. Seulement avec l'analyse déjà faite, et là où l'on sait placer la vidéo. */
  function visages() {
    const rang = (c: Calque) => p.calques.indexOf(c);
    const surVisage = new Map<Calque, number[]>();
    for (const { c, debut, fin } of presences) {
      // Un fond flou ou pâle est un décor ; une vidéo tournée ou animée n'est plus là où on la calculerait.
      if (c.type !== 'video' || c.rotation || c.cles || c.masque || (c.flou ?? 0) > 0.01 || (c.opacite ?? 1) < 0.6) continue;
      const releve = lireVisages(c.source);
      if (!releve) continue;
      const depart = c.depart ?? 0, vitesse = c.vitesse ?? 1;
      const r = c.rogner ?? {}, rx = r.gauche ?? 0, ry = r.haut ?? 0, rl = 1 - rx - (r.droite ?? 0), rh = 1 - ry - (r.bas ?? 0);
      const garde = { largeur: releve.largeur * rl, hauteur: releve.hauteur * rh };
      let l = (c.largeur ?? 1) * W, h = (c.hauteur ?? 1) * H;
      const contenu = c.cadrage === 'contenir' || !!c.fondFlou;
      if (contenu) { const f = Math.min(l / garde.largeur, h / garde.hauteur); l = garde.largeur * f; h = garde.hauteur * f; }
      const base = contenu ? { l: 1, h: 1 } : fenetreDeBase({ l, h }, garde);
      const e = c.echelle ?? 1;
      for (const v of releve.visages) {
        const t = debut + (v.t - depart) / vitesse;
        if (t < debut || t >= fin) continue;
        if (pleins.some((x) => rang(x.c) > rang(c) && x.debut <= t && x.fin > t)) continue;
        const f = fenetreA(c.cadre ?? [{ t: 0, zoom: 1, x: 0.5, y: 0.5 }], t - debut, base);
        const sx = ((v.x - rx) / rl - f.x) / f.l - 0.5, x = c.miroir ? -sx : sx;
        const cx = (c.x ?? 0.5) + (x * l * e) / W, cy = (c.y ?? 0.5) + ((((v.y - ry) / rh - f.y) / f.h - 0.5) * h * e) / H;
        // Le cœur du visage, des yeux à la bouche : un titre sur les cheveux ne gêne pas.
        const dl = 0.6 * (v.largeur / rl / f.l) * ((l * e) / W), dh = 0.6 * (v.hauteur / rh / f.h) * ((h * e) / H);
        if (cx < 0 || cx > 1 || cy < 0 || cy > 1) continue;
        for (const o of [...textes, ...habillages]) {
          if (rang(o.c) < rang(c) || t < o.debut + 0.2 || t >= o.fin - 0.2 || (o.c.opacite ?? 1) < 0.5) continue;
          const large = Math.min(o.boite.d, cx + dl / 2) - Math.max(o.boite.g, cx - dl / 2), haut = Math.min(o.boite.bas, cy + dh / 2) - Math.max(o.boite.haut, cy - dh / 2);
          if (large > 0 && haut > 0 && large * haut > 0.2 * dl * dh) surVisage.set(o.c, [...(surVisage.get(o.c) ?? []), t]);
        }
      }
    }
    // Le visage est relevé cinq fois par seconde : trois relevés, une demi-seconde au moins.
    for (const [c, instants] of surVisage) {
      if (instants.length < 3) continue;
      const remede = c.type === 'code' ? '« parametres.y »' : '« y »';
      dire('visage', `${qui(c)} : recouvre le visage de ${entre(Math.min(...instants), Math.max(...instants))} : changez ${remede}, réduisez-le ou décalez-le`);
    }
  }

  /** Les visages de `analyses/<média>.json`, s'il existe : `verifier` n'analyse rien. « x-voix » garde l'image de « x ». */
  function lireVisages(source: string): (Pick<Analyse, 'visages'> & { largeur: number; hauteur: number }) | null {
    const racine = basename(source, extname(source));
    for (const n of new Set([racine, racine.replace(/-voix$/, '')])) {
      const chemin = join(dossierDe(nom), 'analyses', `${n}.json`);
      const dims = sondees.get(source);
      if (!dims || !existsSync(chemin)) continue;
      try {
        const a = JSON.parse(readFileSync(chemin, 'utf8')) as Partial<Analyse>;
        if (a.visages?.length) return { visages: a.visages, largeur: dims.largeur, hauteur: dims.hauteur };
      } catch { /* analyse illisible : on se tait */ }
    }
    return null;
  }

  if (p.sousTitres) sousTitres();
  /** Les sous-titres sont dessinés pour de bon, en petit : quel que soit le modèle, on sait où ils tombent. */
  function sousTitres() {
    const style = p.sousTitres!.style ?? {};
    if (vertical && style.y !== undefined && (style.y > ZONE.bas || style.y < ZONE.haut)) dire('zone', `sous-titres à y=${style.y}, couverts par l’interface : « sousTitres.style.y » entre 0.2 et 0.75`);
    const dessin = creerSousTitres(lireSousTitres(cheminMedia(nom, p.sousTitres!.fichier)), style, { W, H, petit: Math.min(W, H), ips });
    const k = 0.25, l = Math.ceil(W * k), h = Math.ceil(H * k);
    const x = createCanvas(l, h).getContext('2d');
    for (const { c, boite, debut, fin } of [...textes, ...habillages]) {
      // La zone du texte, en pixels de la petite toile.
      const x0 = Math.max(0, Math.floor(boite.g * l)), y0 = Math.max(0, Math.floor(boite.haut * h));
      const zl = Math.min(l, Math.ceil(boite.d * l)) - x0, zh = Math.min(h, Math.ceil(boite.bas * h)) - y0;
      if (zl <= 0 || zh <= 0) continue;
      for (let t = debut + 0.2; t < fin; t += 0.3) {
        x.reset();
        x.scale(k, k);
        dessin.dessiner(x, t);
        const pixels = x.getImageData(x0, y0, zl, zh).data;
        let pleins = 0;
        // Au-delà de l'ombre portée : lettres, contour ou cartouche.
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i]! > 175) pleins++;
        if (pleins > Math.max(12, 0.02 * zl * zh)) {
          const quoi = c.type === 'code' ? ['habillage', '« parametres.y »'] : ['texte', '« y » du texte'];
          dire('recouvrement', `${qui(c)} : ${quoi[0]} et sous-titres au même endroit vers ${s(t)} s : changez ${quoi[1]} (ou « sousTitres.style.y » / « positions »)`);
          break;
        }
      }
    }
  }

  const inutiles = mediasInutiles(nom, p);
  const rendu = [...par.values()].flatMap((l) => (l.length > 8 ? [...l.slice(0, 8), `… et ${l.length - 8} autres du même genre`] : l));
  if (inutiles.length) rendu.push(`info : ${inutiles.length} média(s) de medias/ absent(s) de projet.json : ${inutiles.slice(0, 8).join(', ')}${inutiles.length > 8 ? ', …' : ''}`);
  return rendu;
}

/** Cherche chaque nom de fichier dans projet.json et dans les modules du projet (les champs inconnus comptent aussi). */
function mediasInutiles(nom: string, p: Projet): string[] {
  const dossier = dossierDe(nom);
  const medias = join(dossier, 'medias');
  if (!existsSync(medias)) return [];
  // Modules du projet, sous-dossiers compris (hors des dossiers de médias et de résultats).
  const ecartes = /^(medias|originaux|rendus|analyses|soustitres|\.historique|node_modules)(\/|$)/;
  const modules = new Set([
    ...p.calques.flatMap((c) => (c.type === 'code' ? [cheminMedia(nom, c.module)] : [])),
    ...(readdirSync(dossier, { recursive: true }) as string[]).filter((f) => /\.(mjs|js|ts|py)$/.test(f) && !ecartes.test(f)).map((f) => join(dossier, f)),
  ]);
  const texte = [JSON.stringify(p), ...[...modules].map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : ''))].join('\n');
  return readdirSync(medias, { withFileTypes: true }).filter((f) => f.isFile() && !f.name.startsWith('.') && !f.name.endsWith('.json') && !texte.includes(f.name)
    // Un module compose souvent le chemin : `medias/${nom}.png` avec 'nom' cité seul.
    && !["'", '"', '`'].some((q) => texte.includes(`${q}${f.name.replace(/\.[^.]+$/, '')}${q}`))).map((f) => f.name).sort();
}

/** Le canevas ignore en silence une couleur qu'il ne comprend pas, ou échoue en plein rendu dans un dégradé. */
function couleursInvalides(p: Projet): string[] {
  const x = createCanvas(1, 1).getContext('2d');
  const valide = (c: string) => { x.fillStyle = '#010203'; x.fillStyle = c; return x.fillStyle !== '#010203' || c.toLowerCase() === '#010203'; };
  const fausses: string[] = [];
  const voir = (v: unknown, ou: string, cle: string) => {
    if (typeof v === 'string') {
      if (/^(couleurs?|couleurActive|fond|contour)$/.test(cle) && !valide(v)) fausses.push(`${ou} : « ${v} »`);
    } else if (Array.isArray(v)) v.forEach((e) => voir(e, ou, cle));
    // Les « parametres » d'un calque code sont l'affaire de son module.
    else if (v && typeof v === 'object') for (const [k, e] of Object.entries(v)) if (k !== 'parametres') voir(e, `${ou}.${k}`, k);
  };
  for (const c of p.calques) voir(c, `calque « ${c.id} »`, '');
  voir(p.fond, 'fond', 'fond');
  voir(p.effets, 'effets', '');
  voir(p.sousTitres?.style, 'sousTitres.style', '');
  return fausses;
}

export async function verifier(nom: string) {
  const p = lireProjet(nom);
  const sources = [
    ...p.calques.flatMap((c) => ('source' in c ? [[c.id, (c as CalqueImage | CalqueVideo).source]] : c.type === 'code' ? [[c.id, c.module]] : [])),
    ...p.sons.map((x) => [x.id, x.source]),
    ...(p.sousTitres ? [['sousTitres', p.sousTitres.fichier]] : []),
  ] as [string, string][];
  const manquants = sources.filter(([, f]) => !existsSync(cheminMedia(nom, f))).map(([id, f]) => `${id} : ${f}`);
  if (manquants.length) throw new ErreurRude(`Médias manquants :\n- ${manquants.join('\n- ')}`);
  const fausses = couleursInvalides(p);
  if (fausses.length) throw new ErreurRude(`Couleurs invalides :\n- ${fausses.join('\n- ')}`, 'Écrivez #ff8800, rgba(…) ou un nom CSS anglais');
  // Une police inconnue n'échoue qu'au premier dessin.
  const polices = [...p.calques.map((c) => [`calque « ${c.id} »`, c.type === 'texte' ? c.police : c.type === 'code' && c.module.startsWith(PREFIXE) ? c.parametres?.['police'] : undefined]), ['sousTitres.style', p.sousTitres?.style?.police]];
  for (const [ou, police] of polices) {
    if (typeof police !== 'string' || !police) continue;
    try { fonte(400, 10, police); } catch (e) { throw new ErreurRude(`${ou} : ${messageDe(e)}`, 'Familles : voir polices/polices.json'); }
  }
  // Tout ce que le rendu prépare avant sa première image (masques, LUT, modules, habillages, rythmes) est préparé ici, sans dessiner.
  if (dureeProjet(p) > 0) new Scene(await charger(nom)).liberer();
  return { ok: true, duree: dureeProjet(p), calques: p.calques.length, sons: p.sons.length, conseils: await conseiller(nom, p) };
}

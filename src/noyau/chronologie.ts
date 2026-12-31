// La ligne de temps d'un projet : la voir (image et texte), y insérer du temps, copier le projet.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { fonte } from '../rendu/polices.ts';
import { lireConfig } from './config.ts';
import { ErreurRude } from './erreurs.ts';
import { sonder } from './processus.ts';
import { cheminMedia, dossierDe, dureeProjet, ecrireJson, ecrireProjet, lireProjet } from './projet.ts';
import type { Calque, Cle, PisteSon, Projet } from './types.ts';

/** Durée entendue d'une piste : `duree`, sinon la fin du fichier (ou du montage pour une boucle). */
export async function dureeSon(nom: string, s: PisteSon, total: number): Promise<number> {
  if (s.duree !== undefined) return s.duree;
  const reste = Math.max(0, total - s.debut);
  if (s.boucle) return reste;
  const chemin = cheminMedia(nom, s.source);
  try { return Math.max(0, (await sonder(chemin)).duree - (s.depart ?? 0)) / (s.vitesse ?? 1); } catch { return reste; }
}

interface Barre { id: string; groupe: string; debut: number; fin: number; detail: string; couloir: number }

const GROUPES: [string, string][] = [
  ['texte', '#e9b949'], ['code', '#b48ef0'], ['forme', '#8b94a3'], ['image', '#4fbf8b'], ['video', '#5a9bf0'],
  ['voix', '#f07e6e'], ['musique', '#4cc3c9'], ['ambiance', '#9ab65a'], ['effet', '#e58bc0'],
];
const court = (t: string, n: number) => { const l = t.replace(/\s+/g, ' ').trim(); return l.length > n ? `${l.slice(0, n - 1)}…` : l; };
const detailDe = (c: Calque) => c.type === 'texte' ? `« ${court(c.texte, 40)} »` : c.type === 'code' ? basename(c.module)
  : c.type === 'forme' ? c.forme : basename((c as { source?: string }).source ?? '');

export async function chronologie(nom: string, options: { sortie?: string } = {}) {
  const p = lireProjet(nom);
  const fin = dureeProjet(p);
  const barres: Barre[] = p.calques.map((c) => ({ id: c.id, groupe: c.type, debut: c.debut, fin: c.debut + c.duree, detail: detailDe(c), couloir: 0 }));
  for (const s of p.sons) barres.push({ id: s.id, groupe: s.role, debut: s.debut, fin: s.debut + await dureeSon(nom, s, fin), detail: basename(s.source), couloir: 0 });
  if (!barres.length) throw new ErreurRude('Projet vide : rien à montrer');
  barres.sort((a, b) => a.debut - b.debut);
  const total = Math.max(fin, ...barres.map((b) => b.debut + 0.1));

  // Dans un groupe, des barres qui ne se chevauchent pas partagent un couloir : 80 calques tiennent en quelques rangées.
  const couloirs = new Map<string, number[]>();
  for (const b of barres) {
    const libres = couloirs.get(b.groupe) ?? [];
    couloirs.set(b.groupe, libres);
    let i = libres.findIndex((f) => f <= b.debut + 1e-3);
    if (i < 0) i = libres.push(0) - 1;
    libres[i] = b.fin;
    b.couloir = i;
  }

  // Une durée longue est repliée en plusieurs bandes, pour que les barres courtes restent nommables.
  const L = 1800, gauche = 100, droite = 20, utile = L - gauche - droite, rang = 26, axe = 26;
  const durees = barres.map((b) => Math.min(b.fin, total) - b.debut).sort((a, b) => a - b);
  const mediane = Math.max(0.2, durees[Math.floor(durees.length / 2)]!);
  const bandes = Math.max(1, Math.min(6, Math.ceil((total * 80) / mediane / utile)));
  const parBande = total / bandes;
  const pas = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => (s / parBande) * utile >= 60) ?? 1200;

  const plan = Array.from({ length: bandes }, (_, n) => {
    const a = n * parBande, z = a + parBande;
    const ici = barres.filter((b) => b.debut < z - 1e-6 && b.fin > a + 1e-6);
    const rangees = GROUPES.flatMap(([g, couleur]) => [...new Set(ici.filter((b) => b.groupe === g).map((b) => b.couloir))].sort((x, y) => x - y)
      .map((couloir, i) => ({ g, couleur, couloir, titre: i ? '' : g })));
    return { a, z, ici, rangees };
  });
  const H = 36 + plan.reduce((s, b) => s + axe + b.rangees.length * rang + 16, 0);
  const toile = createCanvas(L, H);
  const x = toile.getContext('2d');
  x.fillStyle = '#1e1f24';
  x.fillRect(0, 0, L, H);
  x.textBaseline = 'middle';
  x.fillStyle = '#ffffff';
  x.font = fonte(600, 17);
  x.fillText(`${nom} : ${fin.toFixed(2)} s, ${p.calques.length} calques, ${p.sons.length} sons, ${p.format.largeur}x${p.format.hauteur}`, 12, 20);
  let y = 36;
  for (const { a, z, ici, rangees } of plan) {
    const px = (t: number) => gauche + ((t - a) / parBande) * utile;
    x.font = fonte(500, 13);
    for (let t = Math.ceil(a / pas - 1e-6) * pas; t <= z + 1e-6; t += pas) {
      x.fillStyle = '#3a3c45';
      x.fillRect(px(t), y + axe - 6, 1, rangees.length * rang + 6);
      x.fillStyle = '#a7abb8';
      x.textAlign = 'center';
      x.fillText(`${Math.round(t * 10) / 10} s`, px(t), y + 10);
    }
    x.textAlign = 'left';
    rangees.forEach((r, i) => {
      const haut = y + axe + i * rang;
      x.fillStyle = r.couleur;
      x.font = fonte(600, 14);
      x.fillText(r.titre, 12, haut + rang / 2);
      for (const b of ici.filter((b) => b.groupe === r.g && b.couloir === r.couloir)) {
        const x0 = px(Math.max(a, b.debut)), x1 = px(Math.min(z, b.fin));
        const l = Math.max(2, x1 - x0 - 1);
        x.fillStyle = r.couleur;
        x.fillRect(x0, haut + 2, l, rang - 4);
        x.fillStyle = '#111216';
        x.font = fonte(600, 13);
        const place = l - 8;
        const tient = (t: string) => x.measureText(t).width <= place;
        const bref = b.id.slice(b.id.lastIndexOf('_') + 1);
        let n = b.id.length;
        while (n > 1 && !tient(`${b.id.slice(0, n)}…`)) n--;
        // Faute de place : le début de l'identifiant s'il reste parlant, sinon sa fin (le numéro d'un plan).
        const texte = [`${b.id} · ${b.detail}`, b.id, ...(n >= 4 ? [`${b.id.slice(0, n)}…`] : []), bref, `${b.id.slice(0, n)}…`].find(tient);
        if (texte) x.fillText(texte, x0 + 4, haut + rang / 2 + 1);
      }
    });
    // Fin du montage : au-delà, rien n'est rendu.
    if (fin > a && fin <= z + 1e-6) { x.fillStyle = '#ff5252'; x.fillRect(px(fin) - 1, y + axe - 6, 2, rangees.length * rang + 6); }
    y += axe + rangees.length * rang + 16;
  }

  const lignes = barres.map((b) => `${b.debut.toFixed(2)}–${b.fin.toFixed(2)}  ${b.groupe}  ${b.id}  ${b.detail}`);
  const dossier = join(dossierDe(nom), 'rendus');
  const image = options.sortie ?? join(dossier, `${nom}-chronologie.png`);
  mkdirSync(dossier, { recursive: true });
  writeFileSync(image, await toile.encode('png'));
  const texte = image.replace(/\.png$/i, '') + '.txt';
  writeFileSync(texte, lignes.join('\n') + '\n');
  return { fichier: image, texte, duree: fin, lignes };
}

const micro = (t: number) => Math.round(t * 1e6) / 1e6;

/** Toutes les clés rangées dans `effets`, quel que soit l'effet : bloom.force, vignette, secousse.force, flash.force… */
const clesDe = (v: unknown): Cle[] => (typeof v !== 'object' || v === null ? []
  : 't' in v && 'v' in v ? [v as Cle] : Object.values(v).flatMap(clesDe));

/** Insère (`de` > 0) ou retire (`de` < 0) du temps : tout ce qui commence à partir de `aPartir` est déplacé. */
export function decaler(nom: string, { aPartir, de, groupe }: { aPartir: number; de: number; groupe?: string }) {
  if (!(aPartir >= 0) || !Number.isFinite(de) || de === 0) throw new ErreurRude('--a-partir (secondes, au moins 0) et --de (secondes, non nul) sont nécessaires', 'rude decaler <projet> --a-partir 12.5 --de 1.2');
  const p = lireProjet(nom);
  const vise = (x: { id: string }) => !groupe || x.id.startsWith(groupe);
  const elements: (Calque | PisteSon)[] = [...p.calques, ...p.sons].filter(vise);
  const deplaces = elements.filter((x) => x.debut >= aPartir - 1e-6);
  if (!deplaces.length) throw new ErreurRude(`Rien ne commence à partir de ${aPartir} s${groupe ? ` avec le préfixe « ${groupe} »` : ''}`, 'rude chronologie <projet>');
  const negatif = deplaces.find((x) => x.debut + de < -1e-6);
  if (negatif) throw new ErreurRude(`« ${negatif.id} » commencerait avant 0 s`, 'Réduisez --de');
  for (const x of deplaces) x.debut = micro(Math.max(0, x.debut + de));
  const avertissements: string[] = [];
  // Ce qui était déjà commencé ne bouge pas : à Claude de l'allonger ou de le couper.
  const acheval = elements.filter((x) => !deplaces.includes(x) && x.debut < aPartir && (x.duree === undefined || x.debut + x.duree > aPartir + 1e-3));
  if (acheval.length) avertissements.push(`à cheval sur ${aPartir} s, laissés en place : ${acheval.map((x) => x.id).slice(0, 10).join(', ')} (ajustez leur « duree » au besoin)`);
  if (de < 0 && deplaces.some((x) => x.debut < aPartir - 1e-6)) avertissements.push('des éléments passent avant --a-partir : vérifiez les chevauchements avec rude chronologie');
  // Temps comptés depuis le début de la vidéo, hors calques et sons : positions des sous-titres et clés des effets de cadre.
  const positions = p.sousTitres?.style?.positions;
  if (groupe) {
    if (positions?.length || clesDe(p.effets).length) avertissements.push('avec --groupe, les clés de « effets » et « sousTitres.style.positions » n’ont pas bougé');
  } else {
    for (const k of clesDe(p.effets)) if (k.t >= aPartir - 1e-6) k.t = micro(Math.max(0, k.t + de));
    if (positions) {
      for (const x of positions) {
        if (x.a > aPartir) x.a = micro(Math.max(0, x.a + de));
        if (x.de >= aPartir - 1e-6) x.de = micro(Math.max(0, x.de + de));
      }
      // Un passage entièrement retiré disparaît.
      p.sousTitres!.style!.positions = positions.filter((x) => x.a - x.de > 1e-3);
    }
    if (p.duree !== undefined && p.duree > aPartir) p.duree = micro(Math.max(0.04, p.duree + de));
  }
  // Une « duree » explicite coupe la vidéo : ce qui a été poussé au-delà ne se voit plus.
  if (p.duree !== undefined) {
    const fin = p.duree;
    const perdus = deplaces.filter((x) => x.debut >= fin - 1e-3), coupes = deplaces.filter((x) => x.debut < fin - 1e-3 && x.duree !== undefined && x.debut + x.duree > fin + 1e-3);
    if (perdus.length) avertissements.push(`après la fin (duree ${fin} s), jamais vus ni entendus : ${perdus.map((x) => x.id).slice(0, 10).join(', ')} : allongez « duree » du projet`);
    if (coupes.length) avertissements.push(`coupés par la fin (duree ${fin} s) : ${coupes.map((x) => x.id).slice(0, 10).join(', ')}`);
  }
  if (p.sousTitres) avertissements.push(`les sous-titres (${p.sousTitres.fichier}) n’ont pas bougé : refaites-les avec rude soustitrer ${nom}${p.sons.some((s) => s.role === 'voix') ? '' : ' (ou --source)'}`);
  if (p.calques.some((c) => c.type === 'code')) avertissements.push('les calques `code` gardent leurs temps internes (quand(), parametres) : vérifiez-les');
  ecrireProjet(p);
  return { deplaces: deplaces.length, ids: deplaces.map((x) => x.id), duree: dureeProjet(p), ...(avertissements.length ? { avertissements } : {}) };
}

/** Copie d'un projet pour une variante : clones APFS, sans les rendus ni l'historique. */
export function dupliquer(nom: string, { vers, format }: { vers: string; format?: string }) {
  const p = lireProjet(nom);
  const source = dossierDe(nom), cible = dossierDe(vers);
  if (existsSync(cible)) throw new ErreurRude(`Le projet « ${vers} » existe déjà`, 'Choisissez un autre nom');
  const formats = lireConfig().formats;
  if (format && !formats[format]) throw new ErreurRude(`Format inconnu : ${format}`, `Formats : ${Object.keys(formats).join(', ')}`);
  try {
    // `cp` de macOS : clone APFS et dates gardées à la nanoseconde. Une analyse (rythme) est jugée périmée
    // quand la date de son média change, et la copie de Node avec filtre les arrondit.
    execFileSync('cp', ['-Rcp', source, cible]);
    for (const d of ['rendus', '.historique']) rmSync(join(cible, d), { recursive: true, force: true });
    mkdirSync(join(cible, 'rendus'), { recursive: true });
    const copie: Projet = { ...p, nom: vers, ...(format ? { format: { ...formats[format]! } } : {}) };
    ecrireJson(join(cible, 'projet.json'), copie);
  } catch (e) {
    rmSync(cible, { recursive: true, force: true });
    throw e;
  }
  const avertissements: string[] = [];
  if (format) {
    avertissements.push('format changé : vérifiez le cadrage (rude apercu), les positions des textes et les cadres suivis des visages');
    if (p.calques.some((c) => c.type === 'video' && c.cadre)) avertissements.push('des calques vidéo ont un « cadre » calculé pour l’ancien format : réassemblez avec --suivre-visage --remplacer');
  }
  if (p.sousTitres) avertissements.push(`sous-titres copiés tels quels : après un changement de montage, refaites rude soustitrer ${vers}`);
  return { projet: vers, dossier: cible, ...(avertissements.length ? { avertissements } : {}) };
}

// Sous-titres incrustés : lisibles sur tout fond, dans la zone que les plateformes ne recouvrent pas.
import type { SKRSContext2D } from '@napi-rs/canvas';
import type { Mot, Segment, SousTitres, StyleSousTitres } from '../noyau/types.ts';
import { borner, courber, melanger } from './animation.ts';
import type { Cadre } from './calques.ts';
import { largeurDe, lutin, poser, type Lutin, type Style } from './texte.ts';

interface Ecran { debut: number; fin: number; mots: Mot[] }
interface Place { x: number; y: number; l: number; k: number; repos?: Lutin; actif?: Lutin; plein?: Lutin }
type Modele = NonNullable<StyleSousTitres['modele']>;
type Couche = 'dessous' | 'dessus';
const COUCHES = ['dessous', 'dessus'] as const;

/** taille : fraction du petit côté ; ecran : lignes de mots par écran ; espace et pas : en hauteurs de lettre. */
export const MODELES: Record<Modele, { taille: number; parLigne: number; majuscules: boolean; espace: number; pas: number; lignes?: number }> = {
  karaoke: { taille: 0.075, parLigne: 3, majuscules: true, espace: 0.22, pas: 1.25 },
  classique: { taille: 0.052, parLigne: 7, majuscules: false, espace: 0, pas: 1.25, lignes: 2 },
  mot: { taille: 0.15, parLigne: 1, majuscules: true, espace: 0, pas: 1.25 },
  boite: { taille: 0.072, parLigne: 3, majuscules: true, espace: 0.3, pas: 1.45 },
  bandeau: { taille: 0.05, parLigne: 7, majuscules: false, espace: 0, pas: 1.35, lignes: 2 },
  apparition: { taille: 0.08, parLigne: 4, majuscules: true, espace: 0.12, pas: 1.25 },
  remplissage: { taille: 0.08, parLigne: 3, majuscules: true, espace: 0.08, pas: 1.25 },
  neon: { taille: 0.08, parLigne: 3, majuscules: true, espace: 0.2, pas: 1.35 },
};

/** Mots-outils : en fin d'écran ou de ligne, ils pendent sans le mot qu'ils annoncent. */
const OUTIL = /^(l[ea]s?|une?|des?|du|d['’]|à|au|aux|et|ou|mais|donc|car|ni|si|en|ces?|cet(te)?|[mts](on|a|es)|[nv](otre|os)|leurs?|que|qui|qu['’]|je|tu|il|elle|on|nous|vous|ils|elles|ne|se|te|me|dans|sur|sous|pour|par|avec|sans|chez|vers|très|plus)$/i;

/** Sans accents, casse ni ponctuation : « L'Été ! » et « l’ete » se valent. */
export const nu = (mot: string) => mot.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');


/** Sans calage des mots (texte traduit), chaque mot prend un temps proportionnel à sa longueur. */
function motsDe(s: Segment): Mot[] {
  if (s.mots?.length) return s.mots;
  const mots = s.texte.split(/\s+/).filter(Boolean);
  const total = mots.reduce((n, m) => n + m.length + 1, 0);
  let t = s.debut;
  return mots.map((texte) => {
    const debut = t;
    t += ((s.fin - s.debut) * (texte.length + 1)) / total;
    return { texte, debut, fin: t };
  });
}

/** Découpe en écrans : jamais à cheval sur deux phrases ni sur un silence. */
export function ecransDe(sousTitres: SousTitres, parEcran: number, equilibre = false): Ecran[] {
  const ecrans: Ecran[] = [];
  for (const segment of sousTitres.segments) {
    let groupe: Mot[] = [];
    const clore = () => {
      if (groupe.length) ecrans.push({ debut: groupe[0]!.debut, fin: groupe.at(-1)!.fin, mots: groupe });
      groupe = [];
    };
    for (const mot of motsDe(segment)) {
      const dernier = groupe.at(-1);
      // Un signe isolé reste avec son mot ; le français met une espace avant « ? ! : ; » ».
      const signe = mot.texte.trim();
      if (dernier && /^[,.?!:;»…]+$/.test(signe)) {
        const joint = /^[,.…]/.test(signe) ? '' : '\u00a0';
        groupe[groupe.length - 1] = { ...dernier, texte: `${dernier.texte}${joint}${signe}`, debut: dernier.debut, fin: mot.fin };
        continue;
      }
      if (dernier) {
        const coupure = mot.debut - dernier.fin > 0.6 || /[.!?…]$/.test(dernier.texte);
        if (coupure || groupe.length >= parEcran) {
          const reporte: Mot[] = [];
          if (equilibre && !coupure) while (groupe.length > 1 && OUTIL.test(groupe.at(-1)!.texte)) reporte.unshift(groupe.pop()!);
          clore();
          groupe = reporte;
        }
      }
      groupe.push({ ...mot, texte: mot.texte.trim() });
    }
    clore();
  }
  ecrans.sort((a, b) => a.debut - b.debut);
  // Un écran reste jusqu'au suivant s'il est proche, sinon un court instant après le dernier mot.
  ecrans.forEach((e, i) => {
    const suivant = ecrans[i + 1]?.debut ?? Infinity;
    e.fin = suivant - e.fin < 0.5 ? suivant : e.fin + 0.25;
  });
  return ecrans;
}

/** Les mots des expressions à mettre en couleur, cherchées dans la suite de tous les écrans. */
function accentues(ecrans: Ecran[], expressions: string[]): Set<Mot> {
  const mots = ecrans.flatMap((e) => e.mots);
  // « l'été » répond à « été » : l'article élidé ne compte pas.
  const formes = mots.map((m) => [nu(m.texte), nu(m.texte).replace(/^(qu|[cdjlmnst])'/, '')]);
  const trouves = new Set<Mot>();
  for (const expression of expressions) {
    const voulu = expression.split(/\s+/).map(nu).filter(Boolean);
    if (!voulu.length) continue;
    formes.forEach((_, i) => {
      if (voulu.every((v, j) => formes[i + j]?.includes(v))) voulu.forEach((__, j) => trouves.add(mots[i + j]!));
    });
  }
  return trouves;
}

/** Dépasse un peu la cible puis revient. */
const ressort = (p: number) => { const q = borner(p) - 1; return 1 + 2.7 * q ** 3 + 1.7 * q ** 2; };

export function creerSousTitres(sousTitres: SousTitres, choix: StyleSousTitres, cadre: Cadre) {
  const { W, H, petit } = cadre;
  const modele = choix.modele ?? 'karaoke';
  const regle = MODELES[modele];
  const ancien = modele === 'karaoke' || modele === 'classique' || modele === 'mot';
  const equilibre = choix.equilibre ?? !ancien;
  const vertical = H / W > 1.5;
  const px = (choix.taille ?? regle.taille) * petit;
  const majuscules = choix.majuscules ?? regle.majuscules;
  const parLigne = choix.motsParLigne ?? regle.parLigne;
  const enLignes = modele === 'classique' || modele === 'bandeau';
  const couleur = choix.couleur ?? '#ffffff';
  const active = choix.couleurActive ?? (modele === 'boite' ? '#ffffff' : modele === 'neon' ? '#ff3dcd' : '#ffe14d');
  const fond = choix.fond ?? (modele === 'boite' ? '#7c3aed' : 'rgba(8,10,16,0.74)');
  const entree = choix.entree ?? (modele === 'bandeau' ? 'fondu' : 'aucune');
  const lignesMax = choix.lignesMax ?? (modele === 'bandeau' ? regle.lignes : undefined);
  const largeurMax = W * (vertical ? 0.8 : 0.84);
  // Zone sûre : le bas d'un format vertical est couvert par la légende et les boutons. Une position choisie dans le projet passe avant.
  const libre = choix.y !== undefined;
  const haut = H * (vertical && !libre ? 0.1 : 0.05), bas = H * (vertical && !libre ? 0.78 : 0.95);
  const centre = (choix.y ?? (vertical ? 0.68 : H >= W ? 0.8 : 0.84)) * H;

  const styleA = (taille: number): Style => ({
    police: choix.police, graisse: choix.graisse ?? (modele === 'classique' ? 700 : modele === 'bandeau' ? 600 : 800), px: taille,
    couleur,
    contour: modele === 'bandeau' ? undefined : { couleur: choix.contour ?? (modele === 'neon' ? '#14061f' : '#000000'), px: taille * (modele === 'neon' ? 0.09 : 0.12) },
    ombre: modele === 'bandeau' ? undefined : modele === 'neon' ? { couleur: active, flou: taille * 0.5, dx: 0, dy: 0 } : { couleur: 'rgba(0,0,0,0.65)', flou: taille * 0.3, dx: 0, dy: taille * 0.06 },
  });

  function composer(ecran: Ecran) {
    const textes = ecran.mots.map((m) => (majuscules ? m.texte.toLocaleUpperCase('fr') : m.texte));
    let style = styleA(px);
    // Ce que la pastille ou le cartouche prennent de chaque côté.
    const marge = (s: Style) => s.contour?.px ?? (modele === 'bandeau' ? s.px * 0.5 : 0);
    const autour = (s: Style) => marge(s) + (modele === 'boite' ? s.px * 0.2 : 0);
    // La police rétrécit jusqu'à ce que le mot le plus long tienne.
    const plusLarge = Math.max(...textes.map((t) => largeurDe(t, style)));
    const place = largeurMax / (modele === 'karaoke' ? 1.14 : modele === 'apparition' || modele === 'neon' ? 1.08 : 1) - 2 * autour(style);
    if (plusLarge > place) style = styleA((px * place) / plusLarge);
    const espace = largeurDe(' ', style) + style.px * regle.espace;
    const lignes: { debut: number; l: number[]; total: number }[] = [];
    textes.forEach((texte, i) => {
      const l = largeurDe(texte, style);
      let ligne = lignes.at(-1);
      const pleine = ligne && (ligne.total + espace + l > largeurMax - 2 * autour(style) || (enLignes && ligne.l.length >= parLigne));
      if (!ligne || pleine) {
        const nouvelle = { debut: i, l: [l], total: l };
        // Le mot-outil qui pendait en bout de ligne descend avec le suivant, s'il y tient.
        if (equilibre && ligne && ligne.l.length > 1 && OUTIL.test(ecran.mots[i - 1]!.texte)) {
          const report = ligne.l.at(-1)!;
          if (report + espace + l <= largeurMax - 2 * autour(style)) {
            ligne.l.pop();
            ligne.total -= espace + report;
            Object.assign(nouvelle, { debut: i - 1, l: [report, l], total: report + espace + l });
          }
        }
        lignes.push(nouvelle);
      } else { ligne.l.push(l); ligne.total += espace + l; }
    });
    const pas = style.px * regle.pas;
    const hauteur = lignes.length * pas;
    const y0 = borner(centre - hauteur / 2, haut, Math.max(haut, bas - hauteur));
    const places: Place[] = [];
    lignes.forEach((ligne, n) => {
      let x = W / 2 - ligne.total / 2;
      for (const l of ligne.l) {
        // Le mot actif grossit sans jamais toucher ses voisins.
        places.push({ x, y: y0 + n * pas + pas / 2 + style.px * 0.35, l, k: Math.min(modele === 'neon' ? 1.06 : 1.1, 1 + (0.7 * espace) / l) });
        x += l + espace;
      }
    });
    const large = Math.max(...lignes.map((l) => l.total));
    return { ecran, style, places, textes, lignes, large, hauteur, y0 };
  }

  /** Un écran de plus de `lignesMax` lignes en devient plusieurs, qui se suivent. */
  function borne(e: Ecran): Ecran[] {
    if (!lignesMax) return [e];
    const { lignes } = composer(e);
    if (lignes.length <= lignesMax) return [e];
    const coupes = lignes.filter((_, i) => i % lignesMax === 0).map((l) => l.debut);
    return coupes.flatMap((de, i) => {
      const mots = e.mots.slice(de, coupes[i + 1]);
      const suite = coupes[i + 1];
      return borne({ debut: i ? mots[0]!.debut : e.debut, fin: suite === undefined ? e.fin : e.mots[suite]!.debut, mots });
    });
  }

  const ecrans = ecransDe(sousTitres, modele === 'mot' ? 1 : parLigne * (regle.lignes ?? 1), equilibre).flatMap(borne);
  const accents = accentues(ecrans, choix.accents?.mots ?? []);
  // Dialogue : chacun sa couleur, les mots accentués gardant la leur.
  const accentDe = (m: Mot) => (accents.has(m) ? choix.accents!.couleur : choix.locuteurs?.[m.locuteur ?? '']);

  let courant: ReturnType<typeof composer> | null = null;

  /** Chaque mot au repos, sauf `sauf` : tous les contours d'abord, puis tous les remplissages. */
  function auRepos(ctx: SKRSContext2D, t: number, sauf: number): void {
    const { ecran, style, places, textes } = courant!;
    for (const couche of COUCHES) {
      places.forEach((p, i) => {
        if (i === sauf) return;
        const accent = accentDe(ecran.mots[i]!);
        p.repos ??= lutin(textes[i]!, modele === 'neon' && accent ? { ...style, ombre: { ...style.ombre!, couleur: accent } } : style, accent);
        if (modele === 'mot') {
          const k = 0.8 + 0.2 * courber('sortie', (t - ecran.debut) / 0.1);
          agrandi(ctx, p.repos, couche, p, k, style.px);
        } else poser(ctx, p.repos, couche, p.x, p.y);
      });
    }
  }

  const dernierDit = (ecran: Ecran, t: number) => Math.max(0, ecran.mots.findLastIndex((m) => m.debut <= t + 1e-6));

  const DESSINS: Record<Modele, (ctx: SKRSContext2D, t: number) => void> = {
    karaoke(ctx, t) {
      const { ecran, style, places, textes } = courant!;
      const actif = dernierDit(ecran, t);
      auRepos(ctx, t, actif);
      const p = places[actif]!;
      p.actif ??= lutin(textes[actif]!, style, active);
      const k = 1 + (p.k - 1) * courber('sortie', (t - ecran.mots[actif]!.debut) / 0.1);
      agrandi(ctx, p.actif, 'dessous', p, k, style.px);
      agrandi(ctx, p.actif, 'dessus', p, k, style.px);
    },
    classique: (ctx, t) => auRepos(ctx, t, -1),
    mot: (ctx, t) => auRepos(ctx, t, -1),
    boite(ctx, t) {
      const { ecran, style, places, textes } = courant!;
      const actif = dernierDit(ecran, t);
      const glisse = courber('sortie', (t - ecran.mots[actif]!.debut) / 0.14);
      const a = places[actif]!;
      // D'une ligne à l'autre la pastille saute : en diagonale, elle barrerait le texte.
      const avant = places[actif - 1];
      const de = avant?.y === a.y ? avant : a;
      const marge = style.px * 0.2, h = style.px * 1.3;
      ctx.fillStyle = fond;
      ctx.beginPath();
      ctx.roundRect(melanger(de.x, a.x, glisse) - marge, melanger(de.y, a.y, glisse) - style.px * 0.35 - h / 2, melanger(de.l, a.l, glisse) + 2 * marge, h, style.px * 0.3);
      ctx.fill();
      // Le contour ne disparaît qu'une fois la pastille arrivée sous le mot.
      const pose = de === a || glisse >= 0.9;
      auRepos(ctx, t, pose ? actif : -1);
      if (!pose) return;
      a.actif ??= lutin(textes[actif]!, { ...style, contour: undefined, ombre: undefined }, active);
      poser(ctx, a.actif, 'dessus', a.x, a.y);
    },
    bandeau(ctx, t) {
      const { style, large, hauteur, y0 } = courant!;
      const l = large + style.px, marge = style.px * 0.18;
      ctx.fillStyle = fond;
      ctx.beginPath();
      ctx.roundRect(W / 2 - l / 2, y0 - marge, l, hauteur + 2 * marge, style.px * 0.22);
      ctx.fill();
      auRepos(ctx, t, -1);
    },
    apparition(ctx, t) {
      const { ecran, style, places, textes } = courant!;
      const alpha = ctx.globalAlpha;
      for (const couche of COUCHES) {
        places.forEach((p, i) => {
          const depuis = t - ecran.mots[i]!.debut + 1e-6;
          if (depuis < 0) return;
          p.repos ??= lutin(textes[i]!, style, accentDe(ecran.mots[i]!));
          ctx.globalAlpha = alpha * borner(depuis / 0.08);
          agrandi(ctx, p.repos, couche, p, 0.55 + 0.45 * ressort(depuis / 0.25), style.px);
        });
      }
      ctx.globalAlpha = alpha;
    },
    remplissage(ctx, t) {
      const { ecran, style, places, textes } = courant!;
      // Les accents ne se colorent qu'une fois dits : la base reste unie.
      for (const couche of COUCHES) places.forEach((p, i) => poser(ctx, (p.repos ??= lutin(textes[i]!, style)), couche, p.x, p.y));
      places.forEach((p, i) => {
        const m = ecran.mots[i]!;
        const part = borner((t - m.debut) / Math.max(0.05, m.fin - m.debut));
        if (part <= 0) return;
        p.plein ??= lutin(textes[i]!, style, accentDe(m) ?? active);
        ctx.save();
        if (part < 1) {
          ctx.beginPath();
          ctx.rect(p.x - style.px, p.y - style.px * 2, style.px + p.l * part, style.px * 3);
          ctx.clip();
        }
        poser(ctx, p.plein, 'dessus', p.x, p.y);
        ctx.restore();
      });
    },
    neon(ctx, t) {
      const { ecran, style, places, textes } = courant!;
      const actif = dernierDit(ecran, t);
      auRepos(ctx, t, actif);
      const p = places[actif]!;
      const accent = accentDe(ecran.mots[actif]!);
      p.actif ??= lutin(textes[actif]!, accent ? { ...style, ombre: { ...style.ombre!, couleur: accent } } : style, accent ?? active);
      const k = 1 + (p.k - 1) * courber('sortie', (t - ecran.mots[actif]!.debut) / 0.1);
      // Deux passes de lueur : le mot dit brille plus que les autres.
      agrandi(ctx, p.actif, 'dessous', p, k, style.px);
      agrandi(ctx, p.actif, 'dessous', p, k, style.px);
      agrandi(ctx, p.actif, 'dessus', p, k, style.px);
    },
  };

  function arriver(ctx: SKRSContext2D, depuis: number): void {
    const { style, hauteur, y0 } = courant!;
    if (entree === 'fondu') ctx.globalAlpha *= borner(depuis / 0.15);
    else if (entree === 'montee') {
      ctx.globalAlpha *= borner(depuis / 0.15);
      ctx.translate(0, (1 - courber('sortie', depuis / 0.2)) * style.px * 0.8);
    } else if (entree === 'rebond') {
      const k = 0.7 + 0.3 * ressort(depuis / 0.25);
      ctx.globalAlpha *= borner(depuis / 0.08);
      ctx.translate(W / 2, y0 + hauteur / 2);
      ctx.scale(k, k);
      ctx.translate(-W / 2, -(y0 + hauteur / 2));
    }
  }

  return {
    dessiner(ctx: SKRSContext2D, t: number): void {
      const ecran = ecrans.findLast((e) => e.debut <= t + 1e-6);
      if (!ecran || t >= ecran.fin) return;
      if (courant?.ecran !== ecran) courant = composer(ecran);
      ctx.save();
      const ailleurs = choix.positions?.find((p) => t >= p.de - 1e-6 && t < p.a - 1e-6);
      if (ailleurs) {
        const { hauteur, y0 } = courant;
        ctx.translate(0, borner(ailleurs.y * H - hauteur / 2, H * 0.05, Math.max(H * 0.05, H * 0.95 - hauteur)) - y0);
      }
      if (entree !== 'aucune') arriver(ctx, t - ecran.debut + 1 / cadre.ips);
      DESSINS[modele](ctx, t);
      ctx.restore();
    },
  };
}

function agrandi(ctx: SKRSContext2D, image: Lutin, couche: Couche, p: Place, k: number, px: number): void {
  ctx.save();
  ctx.translate(p.x + p.l / 2, p.y - px * 0.35);
  ctx.scale(k, k);
  poser(ctx, image, couche, -p.l / 2, px * 0.35);
  ctx.restore();
}

// Sous-titres incrustés : lisibles sur tout fond, dans la zone que les plateformes ne recouvrent pas.
import type { SKRSContext2D } from '@napi-rs/canvas';
import type { Mot, Segment, SousTitres, StyleSousTitres } from '../noyau/types.ts';
import { borner, courber } from './animation.ts';
import type { Cadre } from './calques.ts';
import { largeurDe, lutin, poser, type Lutin, type Style } from './texte.ts';

interface Ecran { debut: number; fin: number; mots: Mot[] }
interface Place { x: number; y: number; l: number; k: number; repos?: Lutin; actif?: Lutin }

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
export function ecransDe(sousTitres: SousTitres, parEcran: number): Ecran[] {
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
        groupe[groupe.length - 1] = { texte: `${dernier.texte}${joint}${signe}`, debut: dernier.debut, fin: mot.fin };
        continue;
      }
      if (dernier && (groupe.length >= parEcran || mot.debut - dernier.fin > 0.6 || /[.!?…]$/.test(dernier.texte))) clore();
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

export function creerSousTitres(sousTitres: SousTitres, choix: StyleSousTitres, cadre: Cadre) {
  const { W, H, petit } = cadre;
  const modele = choix.modele ?? 'karaoke';
  const vertical = H / W > 1.5;
  const px = (choix.taille ?? { karaoke: 0.075, classique: 0.052, mot: 0.15 }[modele]) * petit;
  const majuscules = choix.majuscules ?? modele !== 'classique';
  const parLigne = choix.motsParLigne ?? { karaoke: 3, classique: 7, mot: 1 }[modele];
  const active = choix.couleurActive ?? '#ffe14d';
  const largeurMax = W * (vertical ? 0.8 : 0.84);
  // Zone sûre : le bas d'un format vertical est couvert par la légende et les boutons. Une position choisie dans le projet passe avant.
  const libre = choix.y !== undefined;
  const haut = H * (vertical && !libre ? 0.1 : 0.05), bas = H * (vertical && !libre ? 0.78 : 0.95);
  const centre = (choix.y ?? (vertical ? 0.68 : H >= W ? 0.8 : 0.84)) * H;
  const ecrans = ecransDe(sousTitres, modele === 'mot' ? 1 : modele === 'classique' ? parLigne * 2 : parLigne);

  const styleA = (taille: number): Style => ({
    police: choix.police, graisse: choix.graisse ?? (modele === 'classique' ? 700 : 800), px: taille,
    couleur: choix.couleur ?? '#ffffff',
    contour: { couleur: choix.contour ?? '#000000', px: taille * 0.12 },
    ombre: { couleur: 'rgba(0,0,0,0.65)', flou: taille * 0.3, dx: 0, dy: taille * 0.06 },
  });

  let courant: { ecran: Ecran; style: Style; places: Place[]; textes: string[]; hauteur: number } | null = null;

  function composer(ecran: Ecran) {
    const textes = ecran.mots.map((m) => (majuscules ? m.texte.toLocaleUpperCase('fr') : m.texte));
    let style = styleA(px);
    // La police rétrécit jusqu'à ce que le mot le plus long tienne.
    const plusLarge = Math.max(...textes.map((t) => largeurDe(t, style)));
    const place = largeurMax / (modele === 'karaoke' ? 1.14 : 1) - 2 * style.contour!.px;
    if (plusLarge > place) style = styleA((px * place) / plusLarge);
    const espace = largeurDe(' ', style) + (modele === 'karaoke' ? style.px * 0.22 : 0);
    const lignes: { debut: number; l: number[]; total: number }[] = [];
    textes.forEach((texte, i) => {
      const l = largeurDe(texte, style);
      let ligne = lignes.at(-1);
      const pleine = ligne && (ligne.total + espace + l > largeurMax - 2 * style.contour!.px || (modele === 'classique' && ligne.l.length >= parLigne));
      if (!ligne || pleine) lignes.push((ligne = { debut: i, l: [l], total: l }));
      else { ligne.l.push(l); ligne.total += espace + l; }
    });
    const pas = style.px * 1.25;
    const hauteur = lignes.length * pas;
    const y0 = borner(centre - hauteur / 2, haut, Math.max(haut, bas - hauteur));
    const places: Place[] = [];
    lignes.forEach((ligne, n) => {
      let x = W / 2 - ligne.total / 2;
      for (const l of ligne.l) {
        // Le mot actif grossit sans jamais toucher ses voisins.
        places.push({ x, y: y0 + n * pas + pas / 2 + style.px * 0.35, l, k: Math.min(1.1, 1 + (0.7 * espace) / l) });
        x += l + espace;
      }
    });
    return { ecran, style, places, textes, hauteur };
  }

  return {
    dessiner(ctx: SKRSContext2D, t: number): void {
      const ecran = ecrans.findLast((e) => e.debut <= t + 1e-6);
      if (!ecran || t >= ecran.fin) return;
      if (courant?.ecran !== ecran) courant = composer(ecran);
      const { style, places, textes } = courant;
      const actif = modele === 'karaoke' ? Math.max(0, ecran.mots.findLastIndex((m) => m.debut <= t + 1e-6)) : -1;
      for (const couche of ['dessous', 'dessus'] as const) {
        places.forEach((p, i) => {
          if (i === actif) return;
          p.repos ??= lutin(textes[i]!, style);
          if (modele === 'mot') {
            const k = 0.8 + 0.2 * courber('sortie', (t - ecran.debut) / 0.1);
            agrandi(ctx, p.repos, couche, p, k, style.px);
          } else poser(ctx, p.repos, couche, p.x, p.y);
        });
      }
      const p = places[actif];
      if (p) {
        p.actif ??= lutin(textes[actif]!, style, active);
        const k = 1 + (p.k - 1) * courber('sortie', (t - ecran.mots[actif]!.debut) / 0.1);
        agrandi(ctx, p.actif, 'dessous', p, k, style.px);
        agrandi(ctx, p.actif, 'dessus', p, k, style.px);
      }
    },
  };
}

function agrandi(ctx: SKRSContext2D, image: Lutin, couche: 'dessous' | 'dessus', p: Place, k: number, px: number): void {
  ctx.save();
  ctx.translate(p.x + p.l / 2, p.y - px * 0.35);
  ctx.scale(k, k);
  poser(ctx, image, couche, -p.l / 2, px * 0.35);
  ctx.restore();
}

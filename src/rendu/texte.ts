// Mise en page du texte et « lutins » : chaque bloc de texte est dessiné une fois, puis recopié à chaque image.
import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import { fonte } from './polices.ts';

export interface Style {
  police: string | undefined;
  graisse: number;
  /** Tailles en pixels. */
  px: number;
  couleur: string;
  contour?: { couleur: string; px: number } | undefined;
  ombre?: { couleur: string; flou: number; dx: number; dy: number } | undefined;
  lueur?: { couleur: string; flou: number } | undefined;
  espacement?: number | undefined;
  /** Remplace `couleur` ; les points sont comptés depuis le centre du bloc de texte. */
  degrade?: { x0: number; y0: number; x1: number; y1: number; couleurs: string[] } | undefined;
}

const mesureur = createCanvas(8, 8).getContext('2d');
const graphemes = new Intl.Segmenter('fr', { granularity: 'grapheme' });
export const lettresDe = (texte: string) => Array.from(graphemes.segment(texte), (s) => s.segment);

export function largeurDe(texte: string, style: Style): number {
  mesureur.font = fonte(style.graisse, style.px, style.police);
  mesureur.letterSpacing = `${style.espacement ?? 0}px`;
  return mesureur.measureText(texte).width;
}

/** Retour à la ligne entre les mots ; un mot plus large que la place est coupé entre deux lettres. */
export function couper(texte: string, style: Style, largeurMax: number): string[] {
  const lignes: string[] = [];
  for (const paragraphe of texte.split('\n')) {
    let ligne = '';
    // L'espace insécable du français (« Prêt ? ») ne coupe pas.
    for (const mot of paragraphe.split(/[ \t]+/).filter(Boolean)) {
      const essai = ligne ? `${ligne} ${mot}` : mot;
      if (largeurDe(essai, style) <= largeurMax) { ligne = essai; continue; }
      if (ligne) lignes.push(ligne);
      ligne = '';
      if (largeurDe(mot, style) <= largeurMax) { ligne = mot; continue; }
      for (const l of lettresDe(mot)) {
        if (ligne && largeurDe(ligne + l, style) > largeurMax) { lignes.push(ligne); ligne = ''; }
        ligne += l;
      }
    }
    lignes.push(ligne);
  }
  return lignes;
}

/** Deux couches : tous les contours passent sous tous les remplissages, même entre lettres voisines. */
export interface Lutin { lueur?: Canvas; dessous: Canvas | null; dessus: Canvas; dx: number; dy: number }

/** `couleur` absente : celle du style, ou son dégradé vu depuis `origine` (début de la ligne de base dans le bloc). */
export function lutin(texte: string, style: Style, couleur?: string, origine = { x: 0, y: 0 }): Lutin {
  const { px, contour, ombre, lueur } = style;
  const marge = Math.ceil((contour?.px ?? 0) + Math.max(ombre ? ombre.flou * 1.5 + Math.max(Math.abs(ombre.dx), Math.abs(ombre.dy)) : 0, (lueur?.flou ?? 0) * 1.5) + px * 0.3);
  const montee = Math.ceil(px * 1.15);
  const l = Math.ceil(largeurDe(texte, style)) + 2 * marge;
  const h = montee + Math.ceil(px * 0.45) + 2 * marge;
  const preparer = () => {
    const c = createCanvas(l, h);
    const x = c.getContext('2d');
    x.font = fonte(style.graisse, px, style.police);
    x.textBaseline = 'alphabetic';
    x.lineJoin = 'round';
    x.letterSpacing = `${style.espacement ?? 0}px`;
    return { c, x };
  };
  const ombrer = (x: SKRSContext2D) => {
    if (!ombre) return;
    x.shadowColor = ombre.couleur;
    x.shadowBlur = ombre.flou;
    x.shadowOffsetX = ombre.dx;
    x.shadowOffsetY = ombre.dy;
  };
  let dessous: Canvas | null = null;
  if (contour && contour.px > 0) {
    const { c, x } = preparer();
    ombrer(x);
    x.strokeStyle = contour.couleur;
    x.lineWidth = contour.px * 2;
    x.strokeText(texte, marge, marge + montee);
    dessous = c;
  }
  const { c, x } = preparer();
  if (!dessous) ombrer(x);
  const d = couleur === undefined ? style.degrade : undefined;
  if (d) {
    const ex = marge - origine.x, ey = marge + montee - origine.y;
    const g = x.createLinearGradient(d.x0 + ex, d.y0 + ey, d.x1 + ex, d.y1 + ey);
    d.couleurs.forEach((teinte, i) => g.addColorStop(i / (d.couleurs.length - 1), teinte));
    x.fillStyle = g;
  } else x.fillStyle = couleur ?? style.couleur;
  x.fillText(texte, marge, marge + montee);
  // dx, dy : du coin du lutin au début de la ligne de base.
  const pose: Lutin = { dessous, dessus: c, dx: -marge, dy: -marge - montee };
  if (lueur) {
    const halo = preparer();
    halo.x.shadowColor = lueur.couleur;
    halo.x.shadowBlur = lueur.flou;
    halo.x.fillStyle = lueur.couleur;
    // Deux passes : une seule donne un halo à peine visible.
    halo.x.fillText(texte, marge, marge + montee);
    halo.x.fillText(texte, marge, marge + montee);
    pose.lueur = halo.c;
  }
  return pose;
}

export function poser(ctx: SKRSContext2D, l: Lutin, couche: 'lueur' | 'dessous' | 'dessus', x: number, y: number): void {
  const image = l[couche];
  if (image) ctx.drawImage(image, x + l.dx, y + l.dy);
}

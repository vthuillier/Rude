// Compose une image du montage. Le rendu et l'aperçu passent tous deux par ici : ils ne peuvent pas diverger.
import { createCanvas, type Canvas, type GlobalCompositeOperation, type SKRSContext2D } from '@napi-rs/canvas';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import type { Calque } from '../noyau/types.ts';
import { etatDe, type Etat } from './animation.ts';
import { creerEffets } from './effets.ts';
import { acteurCode, acteurForme, acteurImage, acteurTexte, acteurVideo, type Acteur, type Boite, type Cadre } from './calques.ts';
import type { Montage } from './montage.ts';
import { creerSousTitres } from './soustitres.ts';

export class Scene {
  readonly cadre: Cadre;
  readonly toile: Canvas;
  #montage: Montage;
  #ctx: SKRSContext2D;
  #acteurs = new Map<Calque, Acteur>();
  #calque: Canvas | null = null;
  #flous: Canvas[] = [];
  #sousTitres: ReturnType<typeof creerSousTitres> | null;
  #effets: ReturnType<typeof creerEffets> | null;

  constructor(montage: Montage) {
    const { largeur: W, hauteur: H, ips } = montage;
    this.#montage = montage;
    this.cadre = { W, H, petit: Math.min(W, H), ips };
    this.toile = createCanvas(W, H);
    this.#ctx = this.toile.getContext('2d');
    this.#effets = montage.projet.effets ? creerEffets(montage.projet.effets, this.cadre) : null;
    this.#sousTitres = montage.sousTitres ? creerSousTitres(montage.sousTitres, montage.projet.sousTitres?.style ?? {}, this.cadre) : null;
  }

  #acteur(c: Calque): Acteur {
    let a = this.#acteurs.get(c);
    if (a) return a;
    const m = this.#montage;
    switch (c.type) {
      case 'image': a = acteurImage(c, m.fichiers.get(c)!, this.cadre, m.luts.get(c)); break;
      case 'video': a = acteurVideo(c, m.videos.get(c)!, this.cadre, m.luts.get(c)); break;
      case 'texte': a = acteurTexte(c, this.cadre); break;
      case 'forme': a = acteurForme(c, this.cadre); break;
      case 'code': a = acteurCode(c, m.dessins.get(c)!, this.cadre); break;
    }
    this.#acteurs.set(c, a);
    return a;
  }

  /** Image numéro n du montage. Les ressources des calques qui ne sont plus visibles sont rendues. */
  async image(n: number): Promise<Canvas> {
    const { W, H, ips } = this.cadre;
    const t = n / ips;
    const ctx = this.#ctx;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = this.#montage.projet.fond ?? '#000000';
    ctx.fillRect(0, 0, W, H);
    for (const c of this.#montage.projet.calques) {
      // Demi-milliseconde de tolérance : 0,1 + 0,2 ne doit pas décaler d'une image.
      if (t < c.debut - 5e-4 || t >= c.debut + c.duree - 5e-4) {
        this.#acteurs.get(c)?.liberer();
        this.#acteurs.delete(c);
        continue;
      }
      const tl = Math.max(0, t - c.debut);
      try {
        const etat = etatDe(c, tl);
        if (etat.opacite <= 0 || etat.echelle <= 0) continue;
        const acteur = this.#acteur(c);
        const boite = await acteur.preparer(tl);
        if (boite) await this.#poser(acteur, boite, etat, c.fusion, tl);
      } catch (e) {
        if (e instanceof ErreurRude) throw e;
        throw new ErreurRude(`Calque « ${c.id} » : ${messageDe(e)}`);
      }
    }
    this.#effets?.(ctx, t);
    this.#sousTitres?.dessiner(ctx, t);
    return this.toile;
  }

  async #poser(acteur: Acteur, boite: Boite, etat: Etat, fusion: string | undefined, t: number): Promise<void> {
    const { W, H, petit } = this.cadre;
    const sigma = etat.flou * petit;
    const echelle = etat.echelle;
    const demiL = (boite.l / 2) * echelle, demiH = (boite.h / 2) * echelle;
    let cx = etat.x * W, cy = etat.y * H;
    // Glisser : à 1, la boîte est entièrement sortie du cadre.
    cx += etat.glisseX > 0 ? etat.glisseX * (W - cx + demiL) : etat.glisseX * (cx + demiL);
    cy += etat.glisseY > 0 ? etat.glisseY * (H - cy + demiH) : etat.glisseY * (cy + demiH);
    const angle = (etat.rotation * Math.PI) / 180;

    const tracer = async (x: SKRSContext2D) => {
      x.translate(cx, cy);
      if (angle) x.rotate(angle);
      x.scale(echelle, echelle);
      const v = etat.volet;
      if (v) {
        const l = boite.l + 2 * boite.marge, h = boite.h + 2 * boite.marge;
        x.beginPath();
        x.rect(-l / 2 + v.x0 * l, -h / 2 + v.y0 * h, Math.max(0, v.x1 - v.x0) * l, Math.max(0, v.y1 - v.y0) * h);
        x.clip();
      }
      await acteur.dessiner(x, t);
    };

    const ctx = this.#ctx;
    const mode = fusion as GlobalCompositeOperation | undefined;
    if (sigma <= 0 && !(acteur.groupe && (etat.opacite < 1 || mode))) {
      ctx.save();
      ctx.globalAlpha = etat.opacite;
      if (mode) ctx.globalCompositeOperation = mode;
      await tracer(ctx);
      ctx.restore();
      return;
    }

    this.#calque ??= createCanvas(W, H);
    const x = this.#calque.getContext('2d');
    x.reset();
    x.save();
    await tracer(x);
    x.restore();
    // Seule la zone du calque est recopiée (rotation comprise, plus l'étalement du flou).
    const l = (boite.l + 2 * boite.marge) * echelle, h = (boite.h + 2 * boite.marge) * echelle;
    const enveloppeL = Math.abs(l * Math.cos(angle)) + Math.abs(h * Math.sin(angle));
    const enveloppeH = Math.abs(l * Math.sin(angle)) + Math.abs(h * Math.cos(angle));
    const x0 = Math.max(0, Math.floor(cx - enveloppeL / 2 - 3 * sigma)), y0 = Math.max(0, Math.floor(cy - enveloppeH / 2 - 3 * sigma));
    const lz = Math.min(W, Math.ceil(cx + enveloppeL / 2 + 3 * sigma)) - x0, hz = Math.min(H, Math.ceil(cy + enveloppeH / 2 + 3 * sigma)) - y0;
    if (lz <= 0 || hz <= 0) return;
    ctx.save();
    ctx.globalAlpha = etat.opacite;
    if (mode) ctx.globalCompositeOperation = mode;
    if (sigma > 0) {
      // Flouter en petit puis agrandir : même aspect, bien plus rapide.
      const k = Math.max(1, Math.min(8, sigma / 3));
      const l = Math.ceil(lz / k), h = Math.ceil(hz / k);
      const petite = this.#brouillon(0, l, h), floue = this.#brouillon(1, l, h);
      petite.drawImage(this.#calque, x0, y0, lz, hz, 0, 0, l, h);
      floue.filter = `blur(${sigma / k}px)`;
      floue.drawImage(petite.canvas, 0, 0);
      // Un fond plein cadre flouté est recopié un peu plus grand : ses bords assombris sortent du cadre.
      const d = etat.rotation === 0 && boite.l * echelle >= W && boite.h * echelle >= H ? 3 * sigma : 0;
      ctx.drawImage(floue.canvas, 0, 0, l, h, x0 - d, y0 - d, lz + 2 * d, hz + 2 * d);
    } else ctx.drawImage(this.#calque, x0, y0, lz, hz, x0, y0, lz, hz);
    ctx.restore();
  }

  /** Toiles de travail du flou, réutilisées d'une image à l'autre. */
  #brouillon(i: number, l: number, h: number): SKRSContext2D {
    let c = this.#flous[i];
    if (!c || c.width !== l || c.height !== h) c = this.#flous[i] = createCanvas(l, h);
    const x = c.getContext('2d');
    x.reset();
    return x;
  }

  liberer(): void {
    for (const a of this.#acteurs.values()) a.liberer();
    this.#acteurs.clear();
  }
}

// Compose une image du montage. Le rendu et l'aperçu passent tous deux par ici : ils ne peuvent pas diverger.
import { existsSync } from 'node:fs';
import { createCanvas, type Canvas, type GlobalCompositeOperation, type SKRSContext2D } from '@napi-rs/canvas';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { cheminMedia } from '../noyau/projet.ts';
import type { Calque, Effets } from '../noyau/types.ts';
import { etatDe, hasard, type Etat } from './animation.ts';
import { creerEffets } from './effets.ts';
import { creerLut } from './etalonnage.ts';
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
  #transparent: boolean;

  /** `transparent` : le fond du montage n'est pas peint, les couleurs restent prémultipliées par l'alpha. */
  constructor(montage: Montage, { transparent = false } = {}) {
    this.#transparent = transparent;
    const { largeur: W, hauteur: H, ips } = montage;
    this.#montage = montage;
    this.cadre = { W, H, petit: Math.min(W, H), ips };
    this.toile = createCanvas(W, H);
    this.#ctx = this.toile.getContext('2d');
    this.#effets = montage.projet.effets ? this.#creerEffets(montage.projet.effets) : null;
    for (const c of montage.projet.calques) this.#masque(c);
    this.#sousTitres = montage.sousTitres ? creerSousTitres(montage.sousTitres, montage.projet.sousTitres?.style ?? {}, this.cadre) : null;
  }

  /** Les fichiers que seuls les effets utilisent sont vérifiés ici, avant le premier calcul. */
  #trouver(qui: string, source: string): string {
    const chemin = cheminMedia(this.#montage.nom, source);
    if (!existsSync(chemin)) throw new ErreurRude(`${qui} : fichier introuvable : ${chemin}`);
    return chemin;
  }

  #masque(c: Calque): string | undefined {
    if ((c.type !== 'image' && c.type !== 'video') || typeof c.masque !== 'object') return undefined;
    return this.#trouver(`calque « ${c.id} »`, c.masque.source);
  }

  #creerEffets(effets: Effets) {
    const e = effets.etalonnage;
    const cube = e?.lut ? this.#trouver('effets.etalonnage', e.lut) : null;
    return creerEffets(effets, this.cadre, creerLut(e, cube) ?? undefined);
  }

  #acteur(c: Calque): Acteur {
    let a = this.#acteurs.get(c);
    if (a) return a;
    const m = this.#montage;
    switch (c.type) {
      case 'image': a = acteurImage(c, m.fichiers.get(c)!, this.cadre, m.luts.get(c), this.#masque(c)); break;
      case 'video': a = acteurVideo(c, m.videos.get(c)!, this.cadre, m.luts.get(c), this.#masque(c)); break;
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
    if (this.#transparent) ctx.clearRect(0, 0, W, H);
    else {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = this.#montage.projet.fond ?? '#000000';
      ctx.fillRect(0, 0, W, H);
    }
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
    let echelle = etat.echelle;
    // Un calque qui couvre le cadre grandit d'autant qu'il tremble : aucun bord n'apparaît.
    if (etat.trem && !etat.rotation && boite.l * echelle >= W - 1 && boite.h * echelle >= H - 1) echelle *= 1 + 2 * etat.trem.amplitude;
    const demiL = (boite.l / 2) * echelle, demiH = (boite.h / 2) * echelle;
    let cx = etat.x * W, cy = etat.y * H;
    // Glisser : à 1, la boîte est entièrement sortie du cadre.
    const course = etat.glisseX > 0 ? W - cx + demiL : cx + demiL;
    cx += etat.glisseX * course;
    cy += etat.glisseY > 0 ? etat.glisseY * (H - cy + demiH) : etat.glisseY * (cy + demiH);
    if (etat.trem) { cx += etat.trem.x * petit; cy += etat.trem.y * petit; }
    const angle = (etat.rotation * Math.PI) / 180;

    const tracer = async (x: SKRSContext2D) => {
      x.translate(cx, cy);
      if (angle) x.rotate(angle);
      x.scale(echelle, echelle);
      const v = etat.volet;
      const l = boite.l + 2 * boite.marge, h = boite.h + 2 * boite.marge;
      if (v) {
        x.beginPath();
        x.rect(-l / 2 + v.x0 * l, -h / 2 + v.y0 * h, Math.max(0, v.x1 - v.x0) * l, Math.max(0, v.y1 - v.y0) * h);
        x.clip();
      }
      if (etat.iris !== null && etat.iris < 1) {
        x.beginPath();
        x.arc(0, 0, (etat.iris * Math.hypot(l, h)) / 2, 0, 2 * Math.PI);
        x.clip();
      }
      if (etat.volets !== null && etat.volets < 1) {
        const pas = l / 8;
        x.beginPath();
        for (let i = 0; i < 8; i++) x.rect(-l / 2 + i * pas, -h / 2, pas * etat.volets, h);
        x.clip();
      }
      await acteur.dessiner(x, t);
    };

    const ctx = this.#ctx;
    const mode = fusion as GlobalCompositeOperation | undefined;
    const file = etat.file * course;
    const traine = Math.abs(file) > 1 || etat.radial > 0.002;
    if (sigma <= 0 && !traine && !etat.glitch && !(acteur.groupe && (etat.opacite < 1 || mode))) {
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
    const etalementX = 3 * sigma + Math.abs(file) + (enveloppeL / 2) * etat.radial + (etat.glitch ? 0.2 * petit : 0);
    const etalementY = 3 * sigma + (enveloppeH / 2) * etat.radial;
    const x0 = Math.max(0, Math.floor(cx - enveloppeL / 2 - etalementX)), y0 = Math.max(0, Math.floor(cy - enveloppeH / 2 - etalementY));
    const lz = Math.min(W, Math.ceil(cx + enveloppeL / 2 + etalementX)) - x0, hz = Math.min(H, Math.ceil(cy + enveloppeH / 2 + etalementY)) - y0;
    if (lz <= 0 || hz <= 0) return;
    if (etat.glitch) this.#trancher(x, x0, y0, lz, hz, etat.glitch);
    ctx.save();
    ctx.globalAlpha = etat.opacite;
    if (mode) ctx.globalCompositeOperation = mode;
    if (traine) {
      // En demi-taille quand la traînée est longue : elle masque la perte de détail.
      const k = Math.abs(file) > 40 || etat.radial > 0.08 ? 2 : 1;
      const flou = this.#trainee(x0, y0, lz, hz, k, file, etat.radial, cx, cy);
      if (sigma > 0) ctx.filter = `blur(${sigma}px)`;
      ctx.drawImage(flou, 0, 0, flou.width, flou.height, x0, y0, lz, hz);
    } else if (sigma > 0) {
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

  /**
   * Traînée de mouvement : la zone est moyennée avec elle-même décalée (filé) ou agrandie (zoom), à des pas
   * qui doublent. Quatre passes valent seize poses, sans que les erreurs d'arrondi s'accumulent.
   */
  #trainee(x0: number, y0: number, lz: number, hz: number, k: number, file: number, radial: number, cx: number, cy: number): Canvas {
    const l = Math.ceil(lz / k), h = Math.ceil(hz / k);
    let source = this.#brouillon(2, l, h), cible = this.#brouillon(3, l, h);
    source.drawImage(this.#calque!, x0, y0, lz, hz, 0, 0, l, h);
    for (const part of [1 / 15, 2 / 15, 4 / 15, 8 / 15]) {
      cible.reset();
      cible.globalAlpha = 0.5;
      cible.drawImage(source.canvas, 0, 0);
      cible.globalCompositeOperation = 'lighter';
      const ox = (cx - x0) / k, oy = (cy - y0) / k, s = (1 + radial) ** part;
      // La traînée suit le mouvement : elle s'étire vers les positions déjà quittées.
      cible.translate(ox - (file * part) / k, oy);
      cible.scale(s, s);
      cible.drawImage(source.canvas, -ox, -oy);
      [source, cible] = [cible, source];
    }
    return source.canvas as unknown as Canvas;
  }

  /** Glitch : des bandes horizontales décalées, et le rouge et le bleu écartés. */
  #trancher(x: SKRSContext2D, x0: number, y0: number, l: number, h: number, { force, graine }: { force: number; graine: number }): void {
    const { petit } = this.cadre;
    const donnees = x.getImageData(x0, y0, l, h);
    const p = donnees.data;
    const source = Uint8ClampedArray.from(p);
    const ecart = Math.round(force * 0.022 * petit);
    let fin = 0, d = 0, bande = 0;
    for (let y = 0; y < h; y++) {
      if (y >= fin) {
        fin += Math.ceil((0.01 + 0.07 * hasard(graine, bande)) * petit);
        // Une bande sur deux environ reste en place.
        d = hasard(graine, bande + 101) < 0.5 ? 0 : Math.round((hasard(graine, bande + 211) * 2 - 1) * force * 0.14 * petit);
        bande++;
      }
      const ligne = y * l * 4;
      for (let u = 0; u < l; u++) {
        const i = ligne + u * 4;
        const v = u - d, ur = v - ecart, ub = v + ecart;
        const ir = ur >= 0 && ur < l ? ligne + ur * 4 : -1, iv = v >= 0 && v < l ? ligne + v * 4 : -1, ib = ub >= 0 && ub < l ? ligne + ub * 4 : -1;
        const ar = ir < 0 ? 0 : source[ir + 3]!, av = iv < 0 ? 0 : source[iv + 3]!, ab = ib < 0 ? 0 : source[ib + 3]!;
        const a = Math.max(ar, av, ab);
        p[i + 3] = a;
        if (!a) continue;
        // Cas courant : les trois sources sont également opaques, aucune pondération.
        if (ar === av && av === ab) {
          p[i] = source[ir]!;
          p[i + 1] = source[iv + 1]!;
          p[i + 2] = source[ib + 2]!;
          continue;
        }
        p[i] = ar ? (source[ir]! * ar) / a : 0;
        p[i + 1] = av ? (source[iv + 1]! * av) / a : 0;
        p[i + 2] = ab ? (source[ib + 2]! * ab) / a : 0;
      }
    }
    x.putImageData(donnees, x0, y0);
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

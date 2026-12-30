// Titre en cascade (anime.js), qui bat sur chaque temps de la musique (infos.son).
import { animer, spring, stagger } from 'rude/anime';

const LIGNES = ['EN', 'RYTHME'];
const lettres = animer(Array.from({ length: LIGNES.join('').length }, () => ({ y: 1, o: 0 })), (tl, c) =>
  tl.add(c, { y: 0, ease: spring({ bounce: 0.4, duration: 0.5 }), delay: stagger(0.06) }, 0.15)
    .add(c, { o: 1, duration: 0.15, ease: 'linear', delay: stagger(0.06) }, 0.15));

export function dessiner(ctx, { t, largeur: L, hauteur: H, son }) {
  const px = L * 0.2;
  const coup = 1 + 0.09 * Math.exp(-son.depuisTemps * 7);
  const etat = lettres(t);
  ctx.translate(L / 2, H * 0.24);
  ctx.scale(coup, coup);
  ctx.font = `800 ${px}px Poppins`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  let n = 0;
  LIGNES.forEach((ligne, i) => {
    let x = -ctx.measureText(ligne).width / 2;
    for (const signe of ligne) {
      const l = etat[n++];
      ctx.globalAlpha = l.o;
      ctx.fillText(signe, x, (i - 0.5) * px * 1.05 + l.y * px * 0.8);
      x += ctx.measureText(signe).width;
    }
  });
}

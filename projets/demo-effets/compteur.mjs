// Compteur qui monte jusqu'à 300 000 pendant que la voix le dit, puis bat avec la musique.
import { animer } from 'rude/anime';

const a = animer({ n: 0, o: 0, y: 1 }, (tl, c) => tl
  .add(c, { o: 1, y: 0, duration: 0.35, ease: 'out(3)' }, 0)
  .add(c, { n: 300000, duration: 1.3, ease: 'out(4)' }, 0)
  .add(c, { o: 0, y: -0.6, duration: 0.3, ease: 'in(3)' }, 3.3));

export function dessiner(ctx, { t, largeur: L, hauteur: H, son }) {
  const { n, o, y } = a(t);
  const coup = 1 + 0.05 * Math.exp(-son.depuisTemps * 7);
  ctx.globalAlpha = Math.max(0, o);
  ctx.translate(L / 2, H * 0.17 + y * L * 0.05);
  ctx.scale(coup, coup);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 ${L * 0.155}px Poppins`;
  ctx.fillText(String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, '\u00a0'), 0, 0);
  ctx.fillStyle = '#ffc79a';
  ctx.font = `600 ${L * 0.048}px Poppins`;
  ctx.fillText('particules', 0, L * 0.115);
}

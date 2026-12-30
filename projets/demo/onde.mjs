// Pistes sonores qui apparaissent quand on les entend. Une piste avec `parle` ne bouge que pendant ses paroles.
export function dessiner(ctx, { t, largeur: L, hauteur: H, parametres }) {
  parametres.pistes.forEach(({ nom, couleur, debut, parle }, i) => {
    const p = Math.min(1, Math.max(0, (t - debut) / 0.45));
    if (p === 0) return;
    const e = 1 - (1 - p) ** 3;
    const force = parle ? Math.max(0, ...parle.map(([a, b]) => Math.min(1, (t - a) / 0.1, (b - t) / 0.1))) : 1;
    const h = H * 0.052, y = H * (0.125 + i * 0.058), x = L * 0.1 - (1 - e) * L * 0.3;
    ctx.globalAlpha = e;
    ctx.fillStyle = 'rgba(8,14,22,0.72)';
    ctx.beginPath(); ctx.roundRect(x, y, L * 0.8, h, h * 0.3); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `600 ${L * 0.037}px Poppins`; ctx.textBaseline = 'middle';
    ctx.fillText(nom, x + L * 0.035, y + h / 2);
    ctx.fillStyle = couleur;
    const vitesse = 9.1 - i * 2.1;
    for (let b = 0; b < 30; b++) {
      const f = Math.abs(Math.sin(t * vitesse + b * 0.9) * Math.sin(t * vitesse * 0.37 + b * 0.31));
      const hb = h * (0.1 + 0.62 * f * force);
      ctx.beginPath(); ctx.roundRect(x + L * (0.29 + b * 0.0162), y + h / 2 - hb / 2, L * 0.009, hb, L * 0.0045); ctx.fill();
    }
  });
}

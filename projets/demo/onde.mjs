// Trois pistes sonores qui s'animent l'une après l'autre : voix, musique, ambiance.
const PISTES = [['Voix', '#ff8a3d', 9.1], ['Musique', '#38d6c4', 5.3], ['Ambiance', '#ffd166', 2.7]];
export function dessiner(ctx, { t, largeur: L, hauteur: H, parametres }) {
  const departs = parametres.departs;
  PISTES.forEach(([nom, couleur, vitesse], i) => {
    const p = Math.min(1, Math.max(0, (t - departs[i]) / 0.45));
    if (p === 0) return;
    const e = 1 - (1 - p) ** 3;
    const y = H * (0.125 + i * 0.069), x0 = L * 0.1, h = H * 0.062;
    ctx.globalAlpha = e;
    ctx.fillStyle = 'rgba(8,14,22,0.72)';
    ctx.beginPath(); ctx.roundRect(x0 - (1 - e) * L * 0.3, y, L * 0.8, h, h * 0.3); ctx.fill();
    const x = x0 - (1 - e) * L * 0.3;
    ctx.fillStyle = '#fff'; ctx.font = `600 ${L * 0.042}px Poppins`; ctx.textBaseline = 'middle';
    ctx.fillText(nom, x + L * 0.035, y + h / 2);
    ctx.fillStyle = couleur;
    for (let b = 0; b < 30; b++) {
      const f = Math.abs(Math.sin(t * vitesse + b * 0.9) * Math.sin(t * vitesse * 0.37 + b * 0.31));
      const hb = h * (0.1 + 0.62 * f * e);
      ctx.beginPath(); ctx.roundRect(x + L * (0.29 + b * 0.0162), y + h / 2 - hb / 2, L * 0.009, hb, L * 0.0045); ctx.fill();
    }
  });
}

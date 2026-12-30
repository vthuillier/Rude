// Anneau de barres : graves en bas, aigus en haut ; un cercle s'élargit à chaque temps.
export function dessiner(ctx, { t, largeur: L, hauteur: H, son }) {
  const coup = Math.exp(-son.depuisTemps * 6);
  const R = L * (0.2 + 0.025 * coup);
  ctx.translate(L / 2, H * 0.46);
  if (son.depuisTemps < 0.5) {
    const p = son.depuisTemps / 0.5;
    ctx.globalAlpha = (1 - p) * 0.7;
    ctx.strokeStyle = '#ffd9a0';
    ctx.lineWidth = L * 0.008 * (1 - p);
    ctx.beginPath(); ctx.arc(0, 0, R + L * 0.24 * p, 0, 2 * Math.PI); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  const N = 72;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 2 * Math.PI;
    const haut = (1 - Math.sin(a)) / 2; // 0 en bas, 1 en haut
    const energie = haut < 0.5 ? son.graves + (son.mediums - son.graves) * haut * 2 : son.mediums + (son.aigus - son.mediums) * (haut * 2 - 1);
    const relief = 0.55 + 0.45 * Math.sin(i * 2.4 + t * 5) ** 2;
    ctx.save();
    ctx.rotate(a);
    ctx.fillStyle = `hsl(${20 + 210 * haut} 100% ${62 + 14 * coup}%)`;
    ctx.beginPath(); ctx.roundRect(R, -L * 0.005, L * (0.012 + 0.17 * energie * relief), L * 0.01, L * 0.005); ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = `rgba(255,236,210,${0.25 + 0.75 * coup})`;
  ctx.beginPath(); ctx.arc(0, 0, R * 0.55 * (0.8 + 0.3 * coup), 0, 2 * Math.PI); ctx.fill();
}

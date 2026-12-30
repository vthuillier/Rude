// Les étapes se cochent une à une.
export function dessiner(ctx, { t, largeur: L, hauteur: H, parametres }) {
  const { etapes, pas } = parametres;
  etapes.forEach((nom, i) => {
    const p = Math.min(1, Math.max(0, (t - i * pas) / 0.35));
    if (p === 0) return;
    const e = 1 - (1 - p) ** 3, y = H * (0.17 + i * 0.066), r = L * 0.034;
    ctx.globalAlpha = e;
    ctx.fillStyle = 'rgba(8,14,22,0.75)';
    ctx.beginPath(); ctx.roundRect(L * 0.16, y - H * 0.027, L * 0.68, H * 0.054, H * 0.016); ctx.fill();
    ctx.fillStyle = '#38d6c4';
    ctx.beginPath(); ctx.arc(L * 0.225, y, r * e, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#08121a'; ctx.lineWidth = L * 0.009; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(L * 0.21, y); ctx.lineTo(L * 0.221, y + L * 0.012); ctx.lineTo(L * 0.241, y - L * 0.012); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.font = `600 ${L * 0.046}px Poppins`; ctx.textBaseline = 'middle';
    ctx.fillText(nom, L * 0.29, y);
  });
}

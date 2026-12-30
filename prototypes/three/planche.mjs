import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { createCanvas, loadImage } = createRequire(import.meta.url)('@napi-rs/canvas');
process.chdir(new URL('sorties/', import.meta.url).pathname);
const image = async (f, n) => loadImage(execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', `select=eq(n\\,${n}),scale=in_color_matrix=bt709`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 1 << 26 }));
function toile(w, h) { const c = createCanvas(w, h), x = c.getContext('2d'); x.fillStyle = '#111'; x.fillRect(0, 0, w, h); return [c, x]; }
const titre = (x, t, px, py) => { x.fillStyle = '#000a'; x.fillRect(px, py, 260, 40); x.fillStyle = '#fff'; x.font = 'bold 26px Arial'; x.fillText(t, px + 10, py + 29); };
const moteurs = [['Blender EEVEE', 'blender-renard.mp4'], ['three.js WebGPU', 'three-renard.mp4']];
const poses = [0, 30, 60, 90];
let [c, x] = toile(4 * 540, 2 * 960);
for (const [l, [nom, f]] of moteurs.entries()) {
  for (const [k, n] of poses.entries()) x.drawImage(await image(f, n), k * 540, l * 960, 540, 960);
  titre(x, nom, 0, l * 960);
}
writeFileSync('planche-renard.png', c.toBuffer('image/png'));
// Détails à 100 % : visage, contact au sol.
[c, x] = toile(2 * 700, 1500);
for (const [k, [nom, f]] of moteurs.entries()) {
  const i = await image(f, 30);
  x.drawImage(i, 300, 500, 700, 700, k * 700, 0, 700, 700);
  x.drawImage(i, 190, 1150, 700, 700, k * 700, 700, 700, 700);
  titre(x, nom, k * 700, 0);
}
writeFileSync('planche-details.png', c.toBuffer('image/png'));
[c, x] = toile(4 * 540, 960);
for (const [k, n] of [0, 40, 80, 119].entries()) x.drawImage(await image('three-particules.mp4', n), k * 540, 0, 540, 960);
writeFileSync('planche-particules.png', c.toBuffer('image/png'));

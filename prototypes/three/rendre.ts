// node rendre.ts renard|particules [--transparent] [--passes 16] [--nombre 300000] [--images 120] [--image 30] [--verifier]
// Temps imposé (image i : t = i/ips), pixels bruts envoyés à ffmpeg.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { adaptateur, fauxCanevas } from './dawn.ts';

const debut = performance.now();
const THREE = await import('three/webgpu');
const TSL = await import('three/tsl');
const { bloom } = await import('three/addons/tsl/display/BloomNode.js');

export interface Scene3 {
  scene: import('three/webgpu').Scene;
  camera: import('three/webgpu').PerspectiveCamera;
  triangles: number;
  poser(image: number, passe: number): void;
}

const { values: o, positionals: [nom = 'renard'] } = parseArgs({
  allowPositionals: true,
  options: {
    transparent: { type: 'boolean', default: false }, passes: { type: 'string' }, nombre: { type: 'string', default: '300000' },
    images: { type: 'string', default: '120' }, image: { type: 'string' }, verifier: { type: 'boolean', default: false },
  },
});
if (nom !== 'renard' && nom !== 'particules') throw new Error(`Scène inconnue : ${nom}`);
const [largeur, hauteur, ips] = [1080, 1920, 30];
const images = Number(o.images);
const passes = Number(o.passes ?? (nom === 'renard' ? 24 : 1));
const dossier = fileURLToPath(new URL('sorties/', import.meta.url));
mkdirSync(dossier, { recursive: true });

const gpu = await adaptateur();
const renderer = new THREE.WebGPURenderer({ canvas: fauxCanevas(largeur, hauteur) as any, alpha: true });
await renderer.init();
renderer.setSize(largeur, hauteur, false);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.setClearColor(0x000000, 0);

const s: Scene3 = nom === 'renard'
  ? await (await import('./renard.ts')).renard(renderer, largeur, hauteur, images)
  : await (await import('./particules.ts')).particules(renderer, largeur, hauteur, images, ips, Number(o.nombre));

// Chaîne : la scène en flottants, le halo éventuel, puis la courbe des couleurs et le sRGB.
const { pass, vec3, vec4, mix, color, uv, texture, uniform, float } = TSL;
const passe = pass(s.scene, s.camera, { samples: nom === 'renard' ? 0 : 4 });
let lumiere: any = passe.getTextureNode('output');
if (nom === 'particules') {
  lumiere = lumiere.add(bloom(lumiere, 0.4, 0.45, 0.8));
  if (!o.transparent) lumiere = vec4(lumiere.rgb.add(mix(color('#0b0a1c'), color('#010104'), uv().sub(0.5).length().mul(1.6).clamp())), 1);
}
const chaine = new THREE.RenderPipeline(renderer);
const cibleFinale = new THREE.RenderTarget(largeur, hauteur);

// Accumulation des passes (renard) : moyenne en demi-flottants, avant la courbe des couleurs.
const cibleScene = new THREE.RenderTarget(largeur, hauteur, { type: THREE.HalfFloatType });
const cumul = new THREE.RenderTarget(largeur, hauteur, { type: THREE.FloatType });
const poids = uniform(1 / passes);
const ajout = new THREE.MeshBasicNodeMaterial();
ajout.colorNode = texture(cibleScene.texture).rgb.mul(poids);
ajout.blending = THREE.AdditiveBlending;
ajout.depthTest = ajout.depthWrite = false;
const quadAjout = new THREE.QuadMesh(ajout);

if (nom === 'renard') {
  // La passe de scène écrit du linéaire sans courbe : la courbe n'est appliquée qu'à la moyenne.
  chaine.outputNode = texture(cumul.texture);
} else if (o.transparent) {
  // Alpha : la couverture est la plus forte composante affichée (et l'opacité des objets pleins), couleur non prémultipliée.
  const affiche = TSL.renderOutput(vec4(lumiere.rgb, 1), THREE.NeutralToneMapping, THREE.SRGBColorSpace).rgb;
  const alpha = TSL.max(affiche.r, affiche.g, affiche.b, passe.getTextureNode('output').a).clamp();
  chaine.outputColorTransform = false;
  chaine.outputNode = vec4(affiche.div(TSL.max(alpha, float(1 / 255))).clamp(), alpha);
} else {
  chaine.outputNode = vec4(lumiere.rgb, 1);
}

const scenePrete = performance.now();

// Hors boucle d'animation, three ne change jamais « d'image » : la passe de scène, le halo et les ombres
// resteraient ceux du premier rendu. Appel à une partie interne de three, à revoir à chaque mise à jour.
const nouvelleImage = () => (renderer as any)._nodes.nodeFrame.update();

async function rendre(i: number): Promise<Buffer> {
  nouvelleImage();
  if (nom === 'renard') {
    renderer.setRenderTarget(cumul);
    renderer.clear();
    renderer.autoClear = true;
    for (let p = 0; p < passes; p++) {
      s.poser(i, p);
      nouvelleImage();
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(cibleScene);
      renderer.render(s.scene, s.camera);
      renderer.setRenderTarget(cumul);
      renderer.autoClear = false;
      quadAjout.render(renderer);
      renderer.autoClear = true;
    }
    renderer.toneMapping = THREE.NeutralToneMapping;
  } else {
    s.poser(i, 0);
  }
  renderer.setRenderTarget(cibleFinale);
  chaine.render();
  const lu = await renderer.readRenderTargetPixelsAsync(cibleFinale, 0, 0, largeur, hauteur) as Uint8Array;
  // WebGPU aligne les lignes sur 256 octets.
  const ligne = largeur * 4, pas = Math.ceil(ligne / 256) * 256;
  if (lu.length === ligne * hauteur) return Buffer.from(lu);
  const net = Buffer.allocUnsafe(ligne * hauteur);
  for (let y = 0; y < hauteur; y++) net.set(lu.subarray(y * pas, y * pas + ligne), y * ligne);
  return net;
}

const empreinte = (b: Buffer) => createHash('sha256').update(b).digest('hex').slice(0, 16);

if (o.verifier) {
  // La même image, rendue deux fois avec d'autres images entre les deux.
  const a = await rendre(30);
  const autre = await rendre(77);
  const b = await rendre(30);
  if (empreinte(autre) === empreinte(a)) throw new Error('Image figée : les images 30 et 77 sont identiques');
  let max = 0, n = 0;
  for (let k = 0; k < a.length; k++) { const d = Math.abs(a[k] - b[k]); if (d) n++; if (d > max) max = d; }
  console.log(JSON.stringify({ scene: nom, octetsDifferents: n, ecartMax: max, empreintes: [empreinte(a), empreinte(b)] }));
  process.exit(0);
}

const suffixe = o.transparent ? '-alpha' : '';
const brut = ['-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${largeur}x${hauteur}`];

if (o.image !== undefined) {
  const chemin = `${dossier}three-${nom}${suffixe}-${o.image}.png`;
  const f = spawn('ffmpeg', [...brut, '-i', '-', '-frames:v', '1', ...(o.transparent ? [] : ['-pix_fmt', 'rgb24']), chemin], { stdio: ['pipe', 'inherit', 'inherit'] });
  f.stdin.end(await rendre(Number(o.image)));
  await once(f, 'close');
  console.log(chemin, `${((performance.now() - debut) / 1000).toFixed(1)} s`);
  process.exit(0);
}

const sortie = `${dossier}three-${nom}${suffixe}.${o.transparent ? 'mov' : 'mp4'}`;
// Mêmes réglages d'encodage que Rude (src/generation/trois_d.ts).
const codec = o.transparent
  ? ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', '-vendor', 'apl0']
  : ['-vf', 'scale=out_color_matrix=bt709:out_range=tv:sws_dither=ed,noise=alls=2:allf=t,format=yuv420p', '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', '-aq-mode', '3',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart'];
const ffmpeg = spawn('ffmpeg', [...brut, '-framerate', String(ips), '-i', '-', ...codec, sortie], { stdio: ['pipe', 'inherit', 'inherit'] });

let premiere = 0, rendu = 0;
const empreintes = createHash('sha256');
for (let i = 0; i < images; i++) {
  const t = performance.now();
  const pixels = await rendre(i);
  if (i === 0) premiere = performance.now() - t; else rendu += performance.now() - t;
  empreintes.update(pixels);
  if (!ffmpeg.stdin.write(pixels)) await once(ffmpeg.stdin, 'drain');
}
ffmpeg.stdin.end();
const [code] = await once(ffmpeg, 'close');
if (code) throw new Error(`ffmpeg : code ${code}`);
const mesures = {
  scene: nom, transparent: o.transparent, gpu, images, passes, triangles: Math.round(s.triangles),
  totalS: +((performance.now() - debut) / 1000).toFixed(2),
  demarrageS: +((scenePrete - debut + premiere) / 1000).toFixed(2),
  msParImage: +(rendu / Math.max(1, images - 1)).toFixed(1),
  memoireMaxMo: Math.round(process.resourceUsage().maxRSS / 1024),
  empreinte: empreintes.digest('hex').slice(0, 16),
};
writeFileSync(`${dossier}mesures-${nom}${suffixe}.json`, JSON.stringify(mesures, null, 2));
console.log(JSON.stringify(mesures));
process.exit(0);

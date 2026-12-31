// Rend un module d'effet three.js, image par image, à temps imposé. Lancé par src/generation/effet.ts dans un
// processus à part : Dawn retient le processus, et une panne du GPU ne doit pas emporter `rude`.
// Entrée : la demande en JSON sur stdin. Sortie : un JSON sur stdout. Progression et messages : stderr.
import './alias.ts';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createCanvas, ImageData, loadImage, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { InfosSon } from '../noyau/types.ts';
import { chargerPolices, fonte } from '../rendu/polices.ts';
import { sonA } from '../rendu/rythme.ts';
import type { DemandeMoteur, ResultatMoteur } from '../generation/effet.ts';

// stdout ne porte que le résultat ; three écrit ses avertissements dans la console.
const ecrire = (...m: unknown[]) => { process.stderr.write(`${m.map(String).join(' ')}\n`); };
console.log = console.info = console.warn = console.debug = ecrire;
const pannes: string[] = [];
console.error = (...m: unknown[]) => { pannes.push(m.map(String).join(' ')); ecrire(...m); };

const d = JSON.parse(readFileSync(0, 'utf8')) as DemandeMoteur;
const { largeur, hauteur, ips, images, transparent } = d;

const { adaptateur, fauxCanevas } = await import('./dawn.ts');
const THREE = await import('three/webgpu');
const TSL = await import('three/tsl');
const { clone: cloner } = await import('three/addons/utils/SkeletonUtils.js');
const { bloom: halo } = await import('three/addons/tsl/display/BloomNode.js');
const { creerOmbres } = await import('./ombres.ts');

const gpu = await adaptateur();
const renderer = new THREE.WebGPURenderer({ canvas: fauxCanevas(largeur, hauteur), alpha: true });
await renderer.init();
renderer.setSize(largeur, hauteur, false);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.setClearColor(0x000000, 0);
(renderer.backend as unknown as { device: GPUDevice }).device.addEventListener('uncapturederror', (e) => {
  pannes.push((e as GPUUncapturedErrorEvent).error.message);
});

/** Texture depuis une toile Skia : les lignes sont retournées, l'origine des textures est en bas. */
function versTexture(l: number, h: number, dessiner: (ctx: SKRSContext2D) => void) {
  const c: Canvas = createCanvas(l, h);
  const x = c.getContext('2d');
  x.translate(0, h);
  x.scale(1, -1);
  dessiner(x);
  const t = new THREE.DataTexture(new Uint8Array(x.getImageData(0, 0, l, h).data.buffer), l, h);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Modèle .glb, squelette compris. Sans navigateur, c'est Skia qui décode les textures. Un fichier n'est lu qu'une fois. */
const modeles = new Map<string, Promise<any>>();
function lireModele(source: string): Promise<any> {
  const connu = modeles.get(source);
  if (connu) return connu;
  const charge = (async () => {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const loader = new GLTFLoader();
    loader.register((parser: any) => ({
      name: 'rude-textures',
      async loadTexture(i: number) {
        const { textures, images = [], samplers = [] } = parser.json;
        const image = images[textures[i].source];
        if (image?.bufferView === undefined) throw new Error(`${source} : seules les textures incluses dans le .glb sont lues`);
        const lue = await loadImage(Buffer.from(await parser.getDependency('bufferView', image.bufferView)));
        // glTF compte les lignes depuis le haut : pas de retournement.
        const t = versTexture(lue.width, lue.height, (x) => { x.setTransform(1, 0, 0, 1, 0, 0); x.drawImage(lue, 0, 0); });
        const s = samplers[textures[i].sampler] ?? {};
        const bord = (v?: number) => (v === 33071 ? THREE.ClampToEdgeWrapping : v === 33648 ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping);
        t.wrapS = bord(s.wrapS);
        t.wrapT = bord(s.wrapT);
        // GLTFLoader fixe ensuite l'espace de couleur selon l'usage ; il ne touche pas aux autres réglages.
        t.colorSpace = THREE.NoColorSpace;
        parser.associations.set(t, { textures: i });
        return t;
      },
    }) as any);
    const octets = readFileSync(`${d.racine}/${source}`);
    const { scene } = await loader.parseAsync(octets.buffer.slice(octets.byteOffset, octets.byteOffset + octets.byteLength) as ArrayBuffer, '');
    scene.traverse((o: any) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    return scene;
  })();
  modeles.set(source, charge);
  return charge;
}

/** `n` points tirés dans l'encre d'un texte, centrés, large de 1. Même texte, mêmes points. */
function pointsDuTexte(mot: string, n: number, police?: string): Float32Array {
  const px = 300;
  const lignes = mot.split('\n');
  const mesure = createCanvas(8, 8).getContext('2d');
  mesure.font = fonte(900, px, police);
  const l = Math.ceil(Math.max(...lignes.map((x) => mesure.measureText(x).width))) + 20;
  const pas = px * 1.05;
  const h = Math.ceil(pas * lignes.length + px * 0.3);
  const x = createCanvas(l, h).getContext('2d');
  x.font = mesure.font;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  lignes.forEach((s, i) => x.fillText(s, l / 2, px * 0.15 + pas * (i + 0.5)));
  const { data } = x.getImageData(0, 0, l, h);
  const encre: number[] = [];
  for (let i = 0; i < l * h; i++) if (data[i * 4 + 3]! > 128) encre.push(i);
  if (!encre.length) throw new Error(`texte sans encre : « ${mot} »`);
  // Suite de Weyl : des points répartis sans hasard, plus réguliers qu'un tirage.
  const points = new Float32Array(n * 3);
  const suite = (i: number, k: number) => (i * k) % 1;
  for (let i = 0; i < n; i++) {
    const e = encre[Math.floor(suite(i + 1, 0.6180339887498949) * encre.length)]!;
    points[i * 3] = ((e % l) + suite(i + 1, 0.7548776662466927) - l / 2) / l;
    points[i * 3 + 1] = -(Math.floor(e / l) + suite(i + 1, 0.5698402909980532) - h / 2) / l;
  }
  return points;
}

/** Matière qui ajoute sa lumière sans couvrir ce qu'il y a derrière : l'addition ordinaire de three masque le fond. */
const additif = <M extends InstanceType<typeof THREE.Material>>(matiere: M): M => Object.assign(matiere, {
  transparent: true, depthWrite: false, blending: THREE.CustomBlending,
  blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
});

chargerPolices();
const ombres = creerOmbres(THREE, TSL, renderer);
const temps = TSL.uniform(0);
const attaques = d.son?.rythme.attaques.map((a) => a.t) ?? [];
const sonDe = (t: number): InfosSon | undefined => (d.son ? sonA(d.son.rythme, attaques, d.son.piste, d.son.debut + t) : undefined);

const module = (await import(pathToFileURL(d.script).href)) as { creer?: (contexte: unknown) => unknown };
if (typeof module.creer !== 'function') throw new Error('le module doit exporter une fonction « creer(contexte) »');
const e = (await module.creer({
  largeur, hauteur, ips, images, duree: images / ips, transparent, parametres: d.parametres, temps, renderer, sonA: sonDe, pointsDuTexte, additif,
  toile: versTexture, ombreContact: ombres.ombreContact,
  modele: async (source: string) => cloner(await lireModele(source)),
  image: async (source: string) => {
    const i = await loadImage(d.racine + '/' + source);
    return versTexture(i.width, i.height, (x) => x.drawImage(i, 0, 0));
  },
})) as {
  scene?: InstanceType<typeof THREE.Scene>; camera?: InstanceType<typeof THREE.PerspectiveCamera>;
  poser?: (infos: { t: number; p: number; image: number; son?: InfosSon }) => void;
  bloom?: { force?: number; rayon?: number; seuil?: number }; fond?: any;
};
if (!(e?.scene as any)?.isScene || !(e.camera as any)?.isCamera) throw new Error('« creer » doit rendre { scene, camera, poser? }');

// La scène en flottants, le halo, puis la courbe des couleurs et le sRGB.
const { max, vec4, float } = TSL;
const passe = TSL.pass(e.scene!, e.camera!, { samples: 4 });
const vue: any = passe.getTextureNode('output');
let lumiere: any = vue;
if (e.bloom) lumiere = lumiere.add(halo(vue, e.bloom.force ?? 0.4, e.bloom.rayon ?? 0.45, e.bloom.seuil ?? 0.8));
const chaine = new THREE.RenderPipeline(renderer);
if (transparent) {
  // La lumière ajoutée (halo, particules) n'a pas d'opacité : la plus forte composante affichée en tient lieu.
  const affiche: any = TSL.renderOutput(vec4(lumiere.rgb, 1), THREE.NeutralToneMapping, THREE.SRGBColorSpace).rgb;
  const alpha: any = max(affiche.r, affiche.g, affiche.b, vue.a).clamp();
  chaine.outputColorTransform = false;
  chaine.outputNode = vec4(affiche.div(max(alpha, float(1 / 255))).clamp(), alpha);
} else {
  const fond: any = e.fond === undefined ? TSL.color('#000000') : typeof e.fond === 'string' ? TSL.color(e.fond) : e.fond;
  chaine.outputNode = vec4(lumiere.rgb.add(fond.rgb.mul(float(1).sub(vue.a.clamp()))), 1);
}
const cible = new THREE.RenderTarget(largeur, hauteur);

/** Flou de mouvement : les sous-images sont moyennées en lumière linéaire, couleurs pondérées par leur opacité. */
function accumulateur(n: number) {
  const somme = new THREE.RenderTarget(largeur, hauteur, { type: THREE.FloatType, depthBuffer: false });
  const moyenne = new THREE.RenderTarget(largeur, hauteur, { depthBuffer: false });
  const une: any = TSL.texture(cible.texture);
  const ajouter = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
  });
  ajouter.fragmentNode = vec4((TSL.sRGBTransferEOTF(une.rgb) as any).mul(une.a), une.a).div(n);
  const tout: any = TSL.texture(somme.texture);
  const rendu = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false, blending: THREE.NoBlending, transparent: true });
  rendu.fragmentNode = vec4(TSL.sRGBTransferOETF(tout.rgb.div(max(tout.a, float(1e-6)))) as any, tout.a);
  const [plus, fin] = [new THREE.QuadMesh(ajouter), new THREE.QuadMesh(rendu)];
  return {
    ajouter(j: number) {
      renderer.setRenderTarget(somme);
      if (!j) renderer.clear();
      renderer.autoClear = false;
      plus.render(renderer);
      renderer.autoClear = true;
    },
    finir() {
      renderer.setRenderTarget(moyenne);
      fin.render(renderer);
      return moyenne;
    },
  };
}
const N = d.echantillons ?? 1;
const flou = N > 1 ? accumulateur(N) : undefined;

async function rendre(i: number): Promise<Buffer> {
  for (let j = 0; j < N; j++) {
    // Hors boucle d'animation, three ne change jamais « d'image » : la passe de scène resterait celle du premier rendu.
    // Partie interne de three, à revoir à chaque mise à jour ; le contrôle d'image figée la surveille.
    (renderer as any)._nodes.nodeFrame.update();
    // Obturateur à 180° : les sous-images couvrent la première moitié de la durée de l'image.
    const t = (i + (N > 1 ? (j + 0.5) / N / 2 : 0)) / ips;
    temps.value = t;
    const son = sonDe(t);
    e.poser?.({ t, p: images > 1 ? (t * ips) / (images - 1) : 0, image: i, ...(son ? { son } : {}) });
    ombres.peindre(e.scene!);
    renderer.setRenderTarget(cible);
    chaine.render();
    flou?.ajouter(j);
  }
  const lu = (await renderer.readRenderTargetPixelsAsync(flou ? flou.finir() : cible, 0, 0, largeur, hauteur)) as Uint8Array;
  if (pannes.length) throw new Error(`three.js : ${[...new Set(pannes)].join('\n').slice(0, 1500)}`);
  // WebGPU aligne les lignes sur 256 octets.
  const ligne = largeur * 4, pas = Math.ceil(ligne / 256) * 256;
  if (lu.length === ligne * hauteur) return Buffer.from(lu);
  const net = Buffer.allocUnsafe(ligne * hauteur);
  for (let y = 0; y < hauteur; y++) net.set(lu.subarray(y * pas, y * pas + ligne), y * ligne);
  return net;
}

const finir = (r: ResultatMoteur) => process.stdout.write(JSON.stringify(r), () => process.exit(0));

if (d.instants) {
  // Aperçu : une image, ou une planche. Un damier montre ce qui est transparent.
  const n = d.instants.length;
  const colonnes = Math.min(n, largeur > hauteur ? 3 : 5);
  const k = n === 1 ? 1 : Math.min(1, 360 / Math.min(largeur, hauteur));
  const [l, h] = [Math.round(largeur * k), Math.round(hauteur * k)];
  const planche = createCanvas(colonnes * l, Math.ceil(n / colonnes) * h);
  const x = planche.getContext('2d');
  for (const [j, t] of d.instants.entries()) {
    const pixels = await rendre(Math.min(images - 1, Math.max(0, Math.round(t * ips))));
    const c = createCanvas(largeur, hauteur);
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels), largeur, hauteur), 0, 0);
    const [ox, oy] = [(j % colonnes) * l, Math.floor(j / colonnes) * h];
    if (transparent) for (let a = 0; a < l; a += 20) for (let b = 0; b < h; b += 20) { x.fillStyle = (a + b) % 40 ? '#555' : '#777'; x.fillRect(ox + a, oy + b, 20, 20); }
    x.drawImage(c, ox, oy, l, h);
  }
  writeFileSync(d.sortie, await planche.encode('png'));
  finir({ gpu, figee: false });
} else {
  const ffmpeg = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${largeur}x${hauteur}`, '-framerate', String(ips), '-i', 'pipe:0', ...d.codec, d.sortie],
    { stdio: ['pipe', 'ignore', 'inherit'] });
  const fin = once(ffmpeg, 'close');
  ffmpeg.stdin.on('error', () => {}); // l'échec remonte par « close »
  let premiere: Buffer | undefined;
  let figee = images > 1;
  for (let i = 0; i < images; i++) {
    const pixels = await rendre(i);
    premiere ??= pixels;
    if (figee && i > 0 && !pixels.equals(premiere)) figee = false;
    if (ffmpeg.exitCode !== null) break;
    if (!ffmpeg.stdin.write(pixels)) await Promise.race([once(ffmpeg.stdin, 'drain'), fin]);
    if ((i + 1) % 60 === 0) ecrire(`rude:image ${i + 1}/${images}`);
  }
  ffmpeg.stdin.end();
  const [code] = (await fin) as [number | null];
  if (code !== 0) throw new Error(`ffmpeg a échoué (code ${code})`);
  finir({ gpu, figee });
}

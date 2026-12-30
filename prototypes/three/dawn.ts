// Prépare Node pour le WebGPURenderer de three : Dawn (vrai GPU, Metal), faux canevas, textures décodées par Skia.
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { create, globals } from 'webgpu';

Object.assign(globalThis, globals);
const gpu = create([]);
Object.defineProperty(globalThis.navigator, 'gpu', { value: gpu, configurable: true });
Object.assign(globalThis, {
  self: globalThis,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
  // GLTFLoader décode les textures par createImageBitmap : ici, des pixels bruts.
  createImageBitmap: async (blob: Blob) => {
    const image = await loadImage(Buffer.from(await blob.arrayBuffer()));
    const toile = createCanvas(image.width, image.height);
    const ctx = toile.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    return { data: new Uint8Array(data.buffer), width: image.width, height: image.height, close() {} };
  },
});

export const fauxCanevas = (width: number, height: number) => ({
  width, height, style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {},
  getContext: () => ({ configure() {}, unconfigure() {} }),
});

export async function adaptateur() {
  const a = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!a || (a.info as any).isFallbackAdapter || /swiftshader/i.test(a.info.description)) throw new Error('Pas de vrai GPU');
  const { vendor, device, architecture, description } = a.info;
  return `${vendor} ${device} (${architecture}), ${description}`;
}

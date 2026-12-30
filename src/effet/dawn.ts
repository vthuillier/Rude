// Prépare Node pour le WebGPURenderer de three : Dawn (le vrai GPU, par Metal) et un faux canevas. Aucun navigateur.
import { create, globals } from 'webgpu';

Object.assign(globalThis, globals);
const gpu = create([]);
Object.defineProperty(globalThis.navigator, 'gpu', { value: gpu, configurable: true });
Object.assign(globalThis, { self: globalThis, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} });

export const fauxCanevas = (width: number, height: number) => ({
  width, height, style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {},
  getContext: () => ({ configure() {}, unconfigure() {} }),
}) as unknown as HTMLCanvasElement;

/** Nom du GPU. Refuse un rendu logiciel : il serait cent fois plus lent, sans le dire. */
export async function adaptateur(): Promise<string> {
  const a = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  const infos = a?.info as (GPUAdapterInfo & { isFallbackAdapter?: boolean }) | undefined;
  if (!infos || infos.isFallbackAdapter || /swiftshader/i.test(infos.description)) throw new Error('Aucun vrai GPU accessible par WebGPU');
  return `${infos.vendor} ${infos.device}`;
}

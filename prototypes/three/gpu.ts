// Quel GPU Dawn utilise-t-il ? Un rendu logiciel fausserait toutes les mesures.
import { create, globals } from 'webgpu';
Object.assign(globalThis, globals);
const gpu = create([]);
const adaptateur = await gpu.requestAdapter({ powerPreference: 'high-performance' });
const i = adaptateur!.info;
console.log({ vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description, repli: (i as any).isFallbackAdapter });
process.exit(0);

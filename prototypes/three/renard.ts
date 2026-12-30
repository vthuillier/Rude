// Scène de comparaison : mêmes modèle, caméra, lumières et décor que blender/scene.py, ambiance « studio ».
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { float, lights, mix, output, positionWorld, positionWorldDirection, smoothstep, color, vec4 } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Scene3 } from './rendre.ts';

const MODELE = new URL('../../projets/demo/medias/renard3d-hd.glb', import.meta.url);
const rad = THREE.MathUtils.degToRad;

/** Suite de Halton : des tirages bien répartis et toujours les mêmes. */
const halton = (i: number, base: number) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); } return r; };
const direction = (azimut: number, elevation: number) => new THREE.Vector3(Math.sin(azimut) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimut) * Math.cos(elevation));

export async function renard(renderer: THREE.WebGPURenderer, largeur: number, hauteur: number, images: number): Promise<Scene3> {
  const scene = new THREE.Scene();

  // Ambiante uniforme (#fdfbf8, 0,55) : la moitié en carte d'environnement (reflets), la moitié en lumière de ciel
  // à direction tirée au sort à chaque passe, ce qui donne l'occlusion ambiante par accumulation.
  const blanc = new THREE.Scene();
  blanc.background = new THREE.Color('#fdfbf8');
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(blanc).texture;
  scene.environmentIntensity = 0.55 * 0.4;
  scene.backgroundNode = mix(color('#dcd7d0'), color('#b3aea8'), positionWorldDirection.y.div(0.22).clamp());

  const octets = readFileSync(MODELE);
  const gltf = await new GLTFLoader().parseAsync(octets.buffer.slice(octets.byteOffset, octets.byteOffset + octets.byteLength), '');
  const modele = gltf.scene;
  let triangles = 0;
  modele.traverse((o: any) => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
    for (const t of Object.values(o.material) as any[]) {
      if (t?.isTexture && t.image?.data) { t.isDataTexture = true; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; }
    }
  });

  // Sujet normalisé à 2 unités, posé au sol, porté par un pivot animé.
  const boite = new THREE.Box3().setFromObject(modele, true);
  const taille = boite.getSize(new THREE.Vector3());
  const echelle = 2 / Math.max(taille.x, taille.y, taille.z);
  const porteur = new THREE.Group();
  porteur.scale.setScalar(echelle);
  porteur.position.set(-(boite.min.x + boite.max.x) / 2, -boite.min.y, -(boite.min.z + boite.max.z) / 2).multiplyScalar(echelle);
  porteur.add(modele);
  const pivot = new THREE.Group();
  pivot.add(porteur);
  scene.add(pivot);
  pivot.updateMatrixWorld(true);

  const rayon = Math.max(taille.length() * echelle / 2, 0.5);
  const centre = new THREE.Box3().setFromObject(pivot, true).getCenter(new THREE.Vector3());

  // [couleur, part, azimut, élévation, taille de la source, ombre, éclaire le sol]
  const definitions = [
    ['#fff4e6', 0.74, -38, 42, 3.4, true, true], ['#f1f4ff', 0.20, 52, 18, 4.5, true, true],
    ['#ffffff', 0.90, 152, 38, 2.4, true, false], ['#fff1df', 0.60, -150, 30, 2.4, true, false],
  ] as const;
  const distanceLumiere = rayon * 3.2;
  const lampe = (teinte: string, intensite: number, ombre: boolean) => {
    const l = new THREE.DirectionalLight(teinte, intensite);
    l.target.position.copy(centre);
    scene.add(l, l.target);
    if (ombre) {
      l.castShadow = true;
      l.shadow.mapSize.set(2048, 2048);
      const c = l.shadow.camera;
      c.left = c.bottom = -rayon * 2.2; c.right = c.top = rayon * 2.2; c.near = 0.1; c.far = distanceLumiere * 3;
      l.shadow.bias = -0.0001; l.shadow.normalBias = 0.003; l.shadow.radius = 3;
    }
    return l;
  };
  const lampes = definitions.map(([teinte, part, az, el, tailleSource, ombre]) => {
    const l = lampe(teinte, Math.PI * part, ombre);
    const vers = direction(rad(az), rad(el));
    const u = new THREE.Vector3(0, 1, 0).cross(vers).normalize();
    const v = vers.clone().cross(u);
    return { l, vers, u, v, rayonSource: (tailleSource * rayon / 1.4) / 2 };
  });
  const ciel = lampe('#fdfbf8', Math.PI * 0.55 * 0.6, true);

  // Sol : se fond dans la couleur de l'horizon, et n'est éclairé que par les deux lampes de face et le ciel.
  const matiereSol = new THREE.MeshStandardNodeMaterial({ color: '#d6d1ca', roughness: 0.42 });
  matiereSol.lightsNode = lights([lampes[0].l, lampes[1].l, ciel]);
  const loin = smoothstep(rayon * 0.9, rayon * 3.4, positionWorld.xz.length()).mul(0.75).add(0.25);
  matiereSol.outputNode = vec4(mix(output.rgb, color('#dcd7d0'), loin), float(1));
  const sol = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), matiereSol);
  sol.rotation.x = -Math.PI / 2;
  sol.position.y = -0.002;
  sol.receiveShadow = true;
  scene.add(sol);

  // Cadrage : le même calcul que blender/scene.py (objectif 70 mm, élévation 13°, marge 0,88).
  const aspect = largeur / hauteur;
  const demi = 18 / 70;
  const [tx, ty] = aspect >= 1 ? [demi, demi / aspect] : [demi * aspect, demi];
  const camera = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(2 * Math.atan(ty)), aspect, 0.05, 2000);
  const avant = direction(0, rad(13)).negate();
  const droite = new THREE.Vector3(1, 0, 0);
  const dessus = droite.clone().cross(avant);
  const sommets: THREE.Vector3[] = [];
  modele.traverse((o: any) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i += Math.max(1, Math.floor(p.count / 1500))) sommets.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld));
  });
  const marge = aspect >= 1 ? 0.86 : 0.88;
  const haut = new THREE.Vector3(0, 1, 0);
  const lacet = (i: number) => rad(35) * Math.sin(2 * Math.PI * i / images);
  let distance = 0;
  const q = new THREE.Vector3();
  for (let i = 0; i < images; i += Math.max(1, Math.floor(images / 36))) {
    for (const p of sommets) {
      q.copy(p).applyAxisAngle(haut, lacet(i)).sub(centre);
      const z = q.dot(avant);
      distance = Math.max(distance, Math.abs(q.dot(droite)) / (tx * marge) - z, Math.abs(q.dot(dessus)) / (ty * marge) - z);
    }
  }
  camera.position.copy(centre).addScaledVector(avant, -distance);
  camera.lookAt(centre);

  return {
    scene, camera, triangles,
    /** Pose à l'image i, puis passe s : décalage sous le pixel (anticrénelage) et point tiré sur chaque source. */
    poser(i, s) {
      pivot.rotation.y = lacet(i);
      camera.setViewOffset(largeur, hauteur, halton(s + 1, 2) - 0.5, halton(s + 1, 3) - 0.5, largeur, hauteur);
      for (const [k, { l, vers, u, v, rayonSource }] of lampes.entries()) {
        const r = Math.sqrt(halton(s + 1, 5 + 2 * k)) * rayonSource, a = 2 * Math.PI * halton(s + 1, 13 + 4 * k);
        l.position.copy(centre).addScaledVector(vers, distanceLumiere).addScaledVector(u, r * Math.cos(a)).addScaledVector(v, r * Math.sin(a));
      }
      const e = Math.asin(Math.sqrt(halton(s + 1, 29))), a = 2 * Math.PI * halton(s + 1, 31);
      ciel.position.copy(centre).addScaledVector(direction(a, Math.max(e, 0.15)), distanceLumiere);
    },
  };
}

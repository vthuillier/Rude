// Scène que Blender fait mal : des centaines de milliers de particules, un shader animé et un halo (bloom).
// Tout est calculé sur le GPU à partir du seul temps t : aucune simulation, aucun état.
import * as THREE from 'three/webgpu';
import { abs, color, cos, float, hash, instanceIndex, mix, mx_noise_float, normalView, positionLocal, positionViewDirection, sin, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl';
import type { Scene3 } from './rendre.ts';

export async function particules(_r: THREE.WebGPURenderer, largeur: number, hauteur: number, images: number, ips: number, nombre: number): Promise<Scene3> {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, largeur / hauteur, 0.1, 100);
  camera.position.set(0, 1.2, 11);
  camera.lookAt(0, 0, 0);
  const temps = uniform(0);

  // Galaxie en spirale : rayon, bras et hauteur tirés du numéro de la particule.
  const h = (n: number) => hash(instanceIndex.add(n * 7919));
  const r = h(1).pow(0.8).mul(3.6).add(0.55);
  const bras = h(2).mul(5).floor().mul(Math.PI * 2 / 5);
  const angle = bras.add(r.mul(1.5)).add(h(3).sub(0.5).mul(float(1.4).div(r))).add(temps.mul(float(1.1).div(r.sqrt())));
  const epaisseur = h(4).sub(0.5).mul(h(5)).mul(1.5).add(sin(angle.mul(3).add(temps.mul(2))).mul(0.12));
  const matiere = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false });
  matiere.positionNode = vec3(cos(angle).mul(r), epaisseur, sin(angle).mul(r));
  matiere.scaleNode = vec2(h(6).pow(6).mul(0.05).add(0.012));
  const teinte = mix(color('#ff7a2e'), color('#3b7bff'), smoothstep(0.7, 3.6, r));
  const scintille = sin(temps.mul(h(7).mul(6).add(2)).add(h(8).mul(6.28))).mul(0.5).add(0.5);
  matiere.colorNode = teinte.mul(h(9).pow(8).mul(5).add(0.22)).mul(scintille.mul(0.7).add(0.3));
  matiere.opacityNode = smoothstep(0.5, 0.05, uv().sub(0.5).length());
  // Addition de lumière, sans toucher à l'alpha : la couverture est calculée à la fin, sur la couleur.
  Object.assign(matiere, {
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const nuage = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), matiere, nombre);
  nuage.frustumCulled = false;

  // Noyau : bruit animé qui déforme et allume la surface, liseré par effet de bord.
  const noyau = new THREE.MeshBasicNodeMaterial();
  const bruit = mx_noise_float(positionLocal.mul(2.6).add(vec3(0, temps.mul(0.7), 0)));
  noyau.positionNode = positionLocal.mul(bruit.mul(0.22).add(1));
  const bord = float(1).sub(abs(normalView.dot(positionViewDirection))).pow(2.2);
  const veines = smoothstep(0.09, 0.0, abs(bruit));
  noyau.colorNode = color('#0d0620').add(color('#ff5fa8').mul(bord.mul(2.4))).add(color('#ffc46a').mul(veines.mul(3.5)));
  const coeur = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 40), noyau);

  const tout = new THREE.Group();
  tout.add(nuage, coeur);
  tout.rotation.x = 0.42;
  scene.add(tout);
  return {
    scene, camera, triangles: nombre * 2,
    poser(i) {
      temps.value = i / ips;
      coeur.rotation.y = i / images * Math.PI;
      camera.position.set(0, 1.2 + 1.8 * Math.sin(Math.PI * i / images), 11 - 1.5 * i / images);
      camera.lookAt(0, 0, 0);
    },
  };
}

// Paysage synthwave pour `rude effet` : grille qui défile entre deux chaînes de montagnes, soleil rayé, étoiles.
//   rude effet <projet> --script effet-synthwave.mjs --duree 8 [--son musique] [--transparent]
// parametres : grille, sol, soleil (deux couleurs), ciel (deux couleurs), vitesse (1), relief (1), graine.
// Avec --son, la grille s'allume sur les temps et les montagnes se dressent avec les graves.
import * as THREE from 'three/webgpu';
import { color, float, fwidth, hash, instanceIndex, mix, mx_noise_float, positionLocal, sin, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl';

export function creer({ largeur, hauteur, temps, parametres, additif }) {
  const { grille = '#ff2bd6', sol = '#12032a', soleil = ['#ffe259', '#ff2e88'], ciel = ['#05021a', '#4b1466'], vitesse = 1, relief = 1, graine = 0 } = parametres;
  const paire = (v, d) => d.map((c, i) => [v].flat()[i] ?? c);
  const [astreHaut, astreBas] = paire(soleil, ['#ffe259', '#ff2e88']), [zenith, horizon] = paire(ciel, ['#05021a', '#4b1466']);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, largeur / hauteur, 0.1, 400);
  camera.position.set(0, 2.2, 8);
  camera.lookAt(0, 2.6, -20);
  const coup = uniform(0), graves = uniform(0);

  // Le sol : des sommets fixes, dont la hauteur et les lignes glissent vers la caméra.
  const x = positionLocal.x, z = positionLocal.z;
  const defile = z.sub(temps.mul(6 * vitesse));
  const bords = smoothstep(2.5, 11, x.abs());
  const bosses = mx_noise_float(vec3(x.mul(0.17), defile.mul(0.17), graine)).abs().mul(5.5)
    .add(mx_noise_float(vec3(x.mul(0.5), defile.mul(0.5), graine + 7)).abs().mul(1.4));
  const hauteurSol = bosses.mul(bords).mul(relief).mul(graves.mul(0.5).add(1));
  const matiere = new THREE.MeshBasicNodeMaterial();
  matiere.positionNode = vec3(x, hauteurSol, z);
  const ligne = (v) => { const d = v.sub(0.5).fract().sub(0.5).abs(), l = fwidth(v).max(0.0001); return smoothstep(l.mul(1.8), l.mul(0.3), d).add(smoothstep(0.14, 0, d).mul(0.22)); };
  const trait = ligne(x.div(1.6)).max(ligne(defile.div(1.6)));
  const lointain = smoothstep(-110, -40, z);
  matiere.colorNode = mix(color(horizon).mul(0.55), mix(color(sol), color(grille).mul(coup.mul(1.6).add(1.5)), trait.clamp()), lointain);
  const terrain = new THREE.Mesh(new THREE.PlaneGeometry(80, 140, 160, 280).rotateX(-Math.PI / 2).translate(0, 0, -60), matiere);
  terrain.frustumCulled = false;
  scene.add(terrain);

  // Le soleil : un disque en dégradé, rayé vers le bas par des fentes qui descendent.
  const disque = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const bas = uv().y.oneMinus(); // 0 en haut du disque
  const fente = bas.mul(14).sub(temps.mul(0.5)).fract();
  disque.colorNode = mix(color(astreHaut), color(astreBas), bas).mul(coup.mul(0.2).add(1.05));
  disque.opacityNode = smoothstep(0.5, 0.494, uv().sub(0.5).length())
    .mul(float(1).sub(smoothstep(bas.sub(0.42).mul(1.1), bas.sub(0.42).mul(1.1).add(0.03), fente).oneMinus().mul(smoothstep(0.45, 0.5, bas))));
  const astre = new THREE.Mesh(new THREE.CircleGeometry(19, 128), disque);
  astre.position.set(0, 13, -135);
  scene.add(astre);

  const etoile = additif(new THREE.SpriteNodeMaterial());
  const h = (n) => hash(instanceIndex.add(n * 7919 + graine));
  etoile.positionNode = vec3(h(1).sub(0.5).mul(260), h(2).mul(110).add(14), -150);
  etoile.scaleNode = vec2(h(3).pow(4).mul(0.9).add(0.25));
  etoile.colorNode = color('#ffffff').mul(sin(temps.mul(h(4).mul(3).add(1)).add(h(5).mul(6.28))).mul(0.4).add(0.7));
  etoile.opacityNode = smoothstep(0.5, 0.1, uv().sub(0.5).length());
  const nuit = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), etoile, 500);
  nuit.frustumCulled = false;
  scene.add(nuit);

  // L'horizon tombe à peu près au milieu du cadre.
  const halo = mix(color(zenith), color(horizon), smoothstep(0.12, 0.52, uv().y));
  return {
    scene, camera, fond: halo,
    bloom: { force: 0.45, rayon: 0.5, seuil: 0.55 },
    poser({ son }) {
      coup.value = son && Number.isFinite(son.depuisTemps) ? Math.exp(-son.depuisTemps * 6) : 0;
      graves.value = son?.graves ?? 0;
    },
  };
}

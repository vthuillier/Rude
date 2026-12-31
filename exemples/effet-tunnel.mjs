// Tunnel de lumière pour `rude effet` : traits qui filent, anneaux, lueur au bout. Transition, fond de titre, montée en puissance.
//   rude effet <projet> --script effet-tunnel.mjs --duree 6 [--son musique --debut 0] [--transparent]
// parametres : couleurs (deux), vitesse (1), traits (90 autour du tunnel), anneaux (0 à 1, 0.6), virage (0 à 1, 0.5), fond.
import * as THREE from 'three/webgpu';
import { atan, color, float, hash, mix, positionWorld, smoothstep, uniform, uv, vec3 } from 'three/tsl';

export function creer({ largeur, hauteur, temps, parametres, additif }) {
  const { couleurs = ['#22d3ee', '#e040fb'], vitesse = 1, traits = 90, anneaux = 0.6, virage = 0.5, fond = '#05030f' } = parametres;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, largeur / hauteur, 0.1, 200);
  const coup = uniform(0), volume = uniform(0);

  // Une seule couleur donnée, ou aucune : le reste vient des défauts.
  const [a, b] = ['#22d3ee', '#e040fb'].map((c, i) => color([couleurs].flat()[i] ?? c));
  const loin = positionWorld.z.negate(); // profondeur devant la caméra
  const tour = atan(positionWorld.y, positionWorld.x).div(Math.PI * 2).add(0.5);
  const fondu = smoothstep(55, 8, loin);
  let lumiere = vec3(0);
  // Trois couches de traits de finesses différentes : un numéro par couloir donne sa phase, sa vitesse et sa teinte.
  for (const [couloirs, finesse, long, k] of [[traits, 0.11, 14, 1], [Math.round(traits * 0.55), 0.22, 22, 0.6], [Math.round(traits * 1.8), 0.09, 9, 0.5]]) {
    const n = tour.mul(couloirs);
    const h = (i) => hash(n.floor().add(i * 977 + couloirs * 13));
    const u = loin.add(temps.mul(vitesse * 16).mul(h(1).mul(0.9).add(0.6))).div(long).add(h(2)).fract();
    // La tête, brillante, vient vers la caméra ; la traîne s'efface vers le fond.
    const trait = smoothstep(0, 0.03, u).mul(smoothstep(0.55, 0.03, u));
    const travers = smoothstep(finesse * 2, 0, n.fract().sub(0.5).abs()).mul(smoothstep(0.35, 0.36, h(3)));
    lumiere = lumiere.add(mix(a, b, smoothstep(0.3, 0.7, h(4))).mul(trait.mul(travers).mul(h(5).pow(3).mul(5).add(0.6)).mul(k)));
  }
  const arc = loin.add(temps.mul(vitesse * 16)).div(7);
  const cercle = smoothstep(0.035, 0, arc.fract().sub(0.5).abs()).add(smoothstep(0.3, 0, arc.fract().sub(0.5).abs()).mul(0.12));
  lumiere = lumiere.add(mix(a, b, hash(arc.floor().add(31))).mul(cercle.mul(anneaux)).mul(coup.mul(2.5).add(1)));

  const matiere = additif(new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide }));
  matiere.colorNode = lumiere.mul(fondu).mul(coup.mul(0.6).add(volume.mul(0.5)).add(1));
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 90, 180, 90, true).rotateX(Math.PI / 2), matiere);
  tube.position.z = -40;
  scene.add(tube);

  const bout = additif(new THREE.SpriteNodeMaterial());
  const d = uv().sub(0.5).length().mul(2);
  bout.colorNode = mix(color('#ffffff'), a, smoothstep(0, 0.25, d)).mul(float(1).sub(d).max(0).pow(3)).mul(coup.mul(1.2).add(1.1));
  const lueur = new THREE.Sprite(bout);
  lueur.position.z = -40;
  lueur.scale.setScalar(16);
  scene.add(lueur);

  return {
    scene, camera, fond,
    bloom: { force: 0.55, rayon: 0.6, seuil: 0.45 },
    poser({ t, son }) {
      coup.value = son && Number.isFinite(son.depuisTemps) ? Math.exp(-son.depuisTemps * 6) : 0;
      volume.value = son?.volume ?? 0;
      // La caméra regarde un peu de côté : le tunnel semble tourner.
      camera.position.set(0.35 * virage * Math.sin(t * 0.9), 0.35 * virage * Math.cos(t * 0.7), 0);
      camera.lookAt(2.2 * virage * Math.sin(t * 0.6), 1.6 * virage * Math.sin(t * 0.47), -20);
      camera.rotateZ(t * 0.15);
      lueur.position.x = 3.5 * virage * Math.sin(t * 0.6);
      lueur.position.y = 2.5 * virage * Math.sin(t * 0.47);
    },
  };
}

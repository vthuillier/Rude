// Pluie ou neige en profondeur pour `rude effet` : les gouttes et flocons proches sont grands, vifs et flous, les lointains fins.
//   rude effet <projet> --script effet-meteo.mjs --duree 6 --parametres '{"temps":"neige"}' [--transparent] [--son musique]
// parametres : temps ('pluie' ou 'neige'), nombre, vent (-1 à 1, 0.25), vitesse (1), couleur, fond (haut et bas, deux couleurs).
// Avec --son, les gouttes s'illuminent sur les temps.
import * as THREE from 'three/webgpu';
import { color, hash, instanceIndex, mix, sin, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl';

export function creer({ largeur, hauteur, temps, parametres, additif }) {
  const neige = parametres.temps === 'neige';
  const { nombre = neige ? 2600 : 1100, vent = 0.25, vitesse = 1, couleur = neige ? '#eef4ff' : '#a9c8ff', fond = neige ? ['#1a2540', '#54678c'] : ['#070b16', '#28344a'] } = parametres;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, largeur / hauteur, 0.1, 100);
  camera.position.z = 10;
  const coup = uniform(0);
  const h = (n) => hash(instanceIndex.add(n * 7919));

  // Plus de gouttes au loin qu'au premier plan : la profondeur se lit d'elle-même.
  const z = h(1).pow(1.6).mul(-22).add(5);
  const recul = z.negate().add(10);
  const demiH = recul.mul(Math.tan((20 * Math.PI) / 180)), demiL = demiH.mul(largeur / hauteur);
  const proche = smoothstep(9, 4, recul);
  const chute = h(2).mul(0.6).add(0.7).mul((neige ? 1.1 : 17) * vitesse);
  const course = demiH.mul(2.3);
  const y = h(3).mul(course).sub(temps.mul(chute)).mod(course).sub(demiH.mul(1.15));
  const balance = neige ? sin(temps.mul(h(4).mul(1.2).add(0.6)).add(h(5).mul(6.28))).mul(0.25) : vec2(0).x;
  const large = demiL.mul(2.6);
  const x = h(6).mul(large).add(temps.mul(vent * (neige ? 1 : 3.5))).add(balance).mod(large).sub(demiL.mul(1.3));

  const matiere = additif(new THREE.SpriteNodeMaterial());
  matiere.positionNode = vec3(x, y, z);
  const q = uv().sub(0.5);
  if (neige) {
    matiere.scaleNode = vec2(h(7).pow(3).mul(0.09).add(0.035).add(proche.mul(0.08)));
    matiere.opacityNode = smoothstep(0.5, mix(0.2, 0.0, proche), q.length()).mul(mix(1, 0.45, proche));
  } else {
    matiere.scaleNode = vec2(proche.mul(0.02).add(0.012), h(7).mul(0.5).add(0.3));
    matiere.rotationNode = vec2(Math.atan((vent * 3.5) / (17 * vitesse))).x;
    matiere.opacityNode = smoothstep(0.5, 0.05, q.x.abs()).mul(smoothstep(0.5, 0.0, q.y.abs())).mul(mix(0.65, 0.3, proche));
  }
  matiere.colorNode = color(couleur).mul(smoothstep(34, 6, recul).mul(0.8).add(0.2)).mul(coup.mul(0.8).add(1));
  const nuee = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), matiere, nombre);
  nuee.frustumCulled = false;
  scene.add(nuee);

  const [haut, bas] = [[fond].flat()[0] ?? '#070b16', [fond].flat()[1] ?? [fond].flat()[0] ?? '#28344a'];
  const ciel = mix(color(haut), color(bas), smoothstep(0.1, 1, uv().y));
  return {
    scene, camera, fond: ciel,
    bloom: { force: neige ? 0.3 : 0.2, rayon: 0.4, seuil: 0.65 },
    poser({ son }) { coup.value = son && Number.isFinite(son.depuisTemps) ? Math.exp(-son.depuisTemps * 7) : 0; },
  };
}

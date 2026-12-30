// Décor réactif : aurore en fond, sol de points qui ondule avec les graves, poussière lumineuse.
import * as THREE from 'three/webgpu';
import { color, float, hash, instanceIndex, mix, mx_fractal_noise_float, sin, smoothstep, uniform, uv, vec2, vec3, exp } from 'three/tsl';

export function creer({ largeur, hauteur, temps, additif }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, largeur / hauteur, 0.1, 200);
  const graves = uniform(0), coup = uniform(0), onde = uniform(10);

  const points = () => { const m = additif(new THREE.SpriteNodeMaterial()); m.opacityNode = smoothstep(0.5, 0.1, uv().sub(0.5).length()); return m; };
  const poser = (m, n) => { const o = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), m, n); o.frustumCulled = false; scene.add(o); };

  // Sol : une grille de points ; une onde part du personnage à chaque temps.
  const cote = 260;
  const i = float(instanceIndex.mod(cote)), j = float(instanceIndex.div(cote));
  const x = i.div(cote).sub(0.5).mul(26), z = j.div(cote).mul(-26).add(5);
  const loin = vec2(x, z).length();
  const crete = exp(loin.sub(onde).pow(2).mul(-1.6)).mul(exp(loin.mul(-0.12)));
  const vague = mx_fractal_noise_float(vec3(x.mul(0.28), z.mul(0.28), temps.mul(0.35)), 3).mul(smoothstep(1.2, 7, loin)).mul(graves.mul(0.8).add(1.1));
  const sol = points();
  sol.positionNode = vec3(x, vague.add(crete.mul(0.35)).sub(1.35), z);
  sol.scaleNode = vec2(crete.mul(0.03).add(0.032));
  sol.colorNode = mix(color('#ff4fa0'), color('#38c8ff'), smoothstep(-0.7, 0.9, vague)).mul(crete.mul(5).add(0.75)).mul(smoothstep(24, 6, loin));
  poser(sol, cote * cote);

  // Poussière qui monte lentement.
  const h = (n) => hash(instanceIndex.add(n * 7919));
  const grains = points();
  grains.positionNode = vec3(h(1).sub(0.5).mul(14), h(2).add(temps.mul(h(3).mul(0.05).add(0.02))).fract().mul(8).sub(1.5), h(4).mul(-9).add(3));
  grains.scaleNode = vec2(h(5).pow(5).mul(0.07).add(0.012));
  grains.colorNode = mix(color('#ffb36b'), color('#7fd8ff'), h(6)).mul(sin(temps.mul(h(7).mul(3).add(1)).add(h(8).mul(6.28))).mul(0.5).add(0.6)).mul(1.3);
  poser(grains, 1800);

  // Aurore : des rideaux de bruit étirés vers le haut, sur le cadre entier.
  const q = uv(); // y = 0 en haut du cadre
  const rideau = (e, v, d) => {
    const n = mx_fractal_noise_float(vec3(q.x.mul(e).add(d), q.y.mul(0.7), temps.mul(v)), 3);
    return exp(n.mul(n).mul(-16)).mul(smoothstep(0.4, 0.64, q.y).oneMinus()).mul(smoothstep(0.0, 0.3, q.y));
  };
  const nuit = mix(color('#0b0824'), color('#1b0b3a'), smoothstep(0.2, 0.62, q.y));
  const fond = nuit.add(color('#1fae9c').mul(rideau(2.2, 0.12, 0)).mul(0.28)).add(color('#8a35e0').mul(rideau(3.1, 0.16, 9)).mul(0.32)).mul(coup.mul(0.25).add(1));

  return {
    scene, camera, fond,
    bloom: { force: 0.4, rayon: 0.5, seuil: 0.7 },
    poser({ t, p, son }) {
      graves.value = son?.graves ?? 0;
      const depuis = son && Number.isFinite(son.depuisTemps) ? son.depuisTemps : 1;
      coup.value = Math.exp(-depuis * 5);
      onde.value = 0.5 + depuis * 14;
      camera.position.set(0.5 * Math.sin(t * 0.4), 0.9, 8.2 - 0.8 * p);
      camera.lookAt(0, 0.7, 0);
    },
  };
}

// Matière fluide pour `rude effet` : dégradé liquide en fond de titre, ou volutes d'encre à poser par-dessus (--transparent).
//   rude effet <projet> --script effet-encre.mjs --duree 6 [--son musique] [--transparent]
// parametres : couleurs (quatre), echelle (1, plus grand : motifs plus petits), vitesse (1), graine,
// densite (0 à 1, 0.5 : part couverte par l'encre quand --transparent).
// Avec --son, les graves tordent la matière et les temps l'éclairent.
import * as THREE from 'three/webgpu';
import { color, mix, mx_fractal_noise_float, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl';

export function creer({ largeur, hauteur, temps, parametres, transparent }) {
  const { couleurs = ['#1b1464', '#8e2de2', '#ff5e7e', '#ffc46b'], echelle = 1, vitesse = 1, graine = 0, densite = 0.5 } = parametres;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 1;
  const torsion = uniform(1), coup = uniform(0);
  // Moins de quatre couleurs données : le reste vient des défauts.
  const [c0, c1, c2, c3] = ['#1b1464', '#8e2de2', '#ff5e7e', '#ffc46b'].map((c, i) => color([couleurs].flat()[i] ?? c));

  const petit = Math.min(largeur, hauteur);
  const q = uv().sub(0.5).mul(vec2(largeur / petit, hauteur / petit)).mul(1.1 * echelle);
  const s = temps.mul(0.09 * vitesse);
  const bruit = (p, z) => mx_fractal_noise_float(vec3(p, z), 2);
  // Bruit déformé par du bruit, deux fois : des volutes au lieu de taches.
  const a = vec2(bruit(q, s.add(graine)), bruit(q.add(vec2(5.2, 1.3)), s.add(graine + 3)));
  const b = vec2(bruit(q.add(a.mul(torsion)), s.mul(1.4).add(graine + 7)), bruit(q.add(a.mul(torsion)).add(vec2(8.3, 2.8)), s.add(graine + 11)));
  const f = bruit(q.add(b.mul(torsion.mul(1.6))), s.mul(0.7).add(graine));

  let teinte = mix(c0, c1, smoothstep(-0.45, 0.35, f));
  teinte = mix(teinte, c2, smoothstep(0.05, 0.75, b.length()));
  teinte = mix(teinte, c3, smoothstep(0.15, 0.7, a.y.add(f.mul(0.4))));
  const veines = smoothstep(0.05, 0, f.sub(0.12).abs()).mul(0.12);
  const matiere = new THREE.MeshBasicNodeMaterial({ transparent: true });
  matiere.colorNode = teinte.add(c3.mul(veines)).mul(coup.mul(0.3).add(1));
  if (transparent) matiere.opacityNode = smoothstep(0.75 - densite * 1.2, 1.05 - densite * 1.2, f.add(b.x.mul(0.8)).add(0.25));
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), matiere));

  return {
    scene, camera,
    poser({ son }) {
      torsion.value = 1 + (son?.graves ?? 0) * 0.45;
      coup.value = son && Number.isFinite(son.depuisTemps) ? Math.exp(-son.depuisTemps * 6) : 0;
    },
  };
}

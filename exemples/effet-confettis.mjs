// Confettis pour `rude effet` : deux canons depuis les coins du bas, ou une pluie continue. À poser sur la vidéo (--transparent).
//   rude effet <projet> --script effet-confettis.mjs --duree 4 --transparent [--echantillons 16]
// parametres : mode ('canon' ou 'pluie'), depart (seconde du tir, 0.2), nombre (700), couleurs (liste), taille (1), fond.
// Avec --son, les confettis grossissent d'un coup à chaque temps.
import * as THREE from 'three/webgpu';

/** Nombre stable de 0 à 1 pour le confetti i, tirage k. */
const h = (i, k) => { const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };

export function creer({ largeur, hauteur, parametres }) {
  const { mode = 'canon', depart = 0.2, nombre = 700, couleurs = ['#ff3b6b', '#ffd23f', '#3ee6a8', '#3aa6ff', '#b96bff', '#ffffff'], taille = 1, fond = '#141026' } = parametres;
  const palette = [couleurs].flat().length ? [couleurs].flat() : ['#ff3b6b', '#ffd23f', '#3ee6a8', '#3aa6ff', '#b96bff', '#ffffff'];
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, largeur / hauteur, 0.1, 100);
  camera.position.z = 12;
  const demiH = Math.tan((20 * Math.PI) / 180) * 12, demiL = demiH * (largeur / hauteur);
  const soleil = new THREE.DirectionalLight('#ffffff', 1.6);
  soleil.position.set(2, 5, 8);
  scene.add(soleil, new THREE.AmbientLight('#ffffff', 1.3));
  const matiere = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.35, metalness: 0.15 });
  const nuee = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.17, 0.26), matiere, nombre);
  nuee.frustumCulled = false;
  const teinte = new THREE.Color();
  for (let i = 0; i < nombre; i++) nuee.setColorAt(i, teinte.set(palette[Math.floor(h(i, 1) * palette.length)]));
  scene.add(nuee);
  const o = new THREE.Object3D(), axe = new THREE.Vector3();

  return {
    scene, camera, fond,
    poser({ t, son }) {
      const coup = son && Number.isFinite(son.depuisTemps) ? Math.exp(-son.depuisTemps * 8) : 0;
      for (let i = 0; i < nombre; i++) {
        const z = h(i, 2) * 5 - 3;
        let x, y, age = t - depart - h(i, 3) * 0.12;
        if (mode === 'pluie') {
          const chute = 1.3 + h(i, 4) * 1.6, course = demiH * 2.8;
          // Au début, le haut du cadre se remplit peu à peu.
          const parcouru = age * chute - h(i, 5) * course;
          y = demiH * 1.3 - (((parcouru % course) + course) % course);
          x = (h(i, 6) * 2 - 1) * demiL * 1.3;
          if (parcouru < 0) age = -1;
        } else {
          const cote = i % 2 ? 1 : -1, a = Math.max(0, age);
          // Frottement de l'air : un jet rapide, puis une chute lente, à vitesse limite.
          const k = 1.9, g = 3.4, elan = (1 - Math.exp(-k * a)) / k;
          const vise = h(i, 4), force = 9 + h(i, 5) * 15;
          x = cote * demiL * 1.15 - cote * force * elan * (0.08 + vise * 0.62) * Math.min(1, largeur / hauteur + 0.35);
          y = -demiH * 1.1 + (force * (1 - vise * 0.35) + g / k) * elan - (g / k) * a * (0.75 + h(i, 6) * 0.5);
        }
        x += Math.sin(age * (2 + h(i, 7) * 3) + h(i, 8) * 6.28) * 0.22 * Math.min(1, Math.max(0, age - 0.3));
        o.position.set(x, y, z);
        axe.set(h(i, 9) - 0.5, h(i, 10) - 0.5, h(i, 11) - 0.5).normalize();
        o.quaternion.setFromAxisAngle(axe, age * (4 + h(i, 12) * 9) + h(i, 13) * 6.28);
        o.scale.setScalar(age < 0 ? 0 : taille * (0.65 + h(i, 14) * 0.7) * (1 + 0.35 * coup));
        o.updateMatrix();
        nuee.setMatrixAt(i, o.matrix);
      }
      nuee.instanceMatrix.needsUpdate = true;
    },
  };
}

// Effet three.js pour `rude effet` : un point, une explosion, une galaxie, puis un mot formé par les particules.
// À copier dans projets/<nom>/ puis :
//   rude effet <projet> --script particules.mjs --duree 12 --parametres '{"mot":"RUDE","eclat":2,"assemble":7}' [--son musique --debut 0]
// parametres, tous facultatifs : mot ; eclat et assemble (secondes ; assemble absent = jamais, eclat 0 = galaxie d'emblée) ;
// passage (durée de l'assemblage) ; nombre ; chaud et froid (couleurs) ; fond ; hauteurMot (0 = centre du cadre).
// Chaque position est calculée depuis `temps` : aucune simulation, une image ne dépend pas des précédentes.
import * as THREE from 'three/webgpu';
import { color, cos, exp, float, hash, instancedBufferAttribute, instanceIndex, mix, mx_noise_vec3, sin, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl';

const doux = (a, b, x) => { const p = Math.min(1, Math.max(0, (x - a) / (b - a))); return p * p * (3 - 2 * p); };

export function creer({ largeur, hauteur, temps, parametres, pointsDuTexte, additif }) {
  const { mot = 'RUDE', eclat = 0, assemble, passage = 2, nombre = 300_000, chaud = '#ff8a3c', froid = '#4a7dff', fond = '#05040d', hauteurMot = 0 } = parametres;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, largeur / hauteur, 0.1, 100);
  const essor = uniform(1), forme = uniform(0), coup = uniform(0);

  // Galaxie en spirale : tout vient du numéro de la particule.
  const h = (n) => hash(instanceIndex.add(n * 7919));
  const age = temps.sub(eclat).max(0);
  const r = h(1).pow(0.8).mul(3.7).add(0.35);
  const bras = h(2).mul(5).floor().mul((Math.PI * 2) / 5);
  const angle = bras.add(r.mul(1.5)).add(h(3).sub(0.5).mul(float(1.4).div(r))).add(age.mul(float(1.1).div(r.sqrt())));
  const relief = h(4).sub(0.5).mul(h(5)).mul(1.5).add(sin(angle.mul(3).add(age.mul(2))).mul(0.12));
  // Chaque particule part à sa propre vitesse : l'explosion a de l'épaisseur.
  const elan = float(1).sub(float(1).sub(essor).pow(h(10).mul(4).add(1.5)));
  const penche = 0.45;
  const plat = vec3(cos(angle).mul(r), relief, sin(angle).mul(r)).mul(elan).mul(coup.mul(0.07).add(1));
  const galaxie = vec3(plat.x, plat.y.mul(Math.cos(penche)).sub(plat.z.mul(Math.sin(penche))), plat.y.mul(Math.sin(penche)).add(plat.z.mul(Math.cos(penche))));

  // Le mot : chaque particule rejoint son point, en retard selon son numéro, par un chemin courbe.
  const largeurMot = Math.min(5.5, 5.9 * (largeur / hauteur));
  const cible = instancedBufferAttribute(new THREE.InstancedBufferAttribute(pointsDuTexte(mot, nombre), 3));
  const place = smoothstep(0, 1, forme.mul(1.6).sub(h(11).mul(0.6)));
  const lettre = cible.mul(largeurMot).mul(coup.mul(0.035).add(1)).add(vec3(0, hauteurMot, h(12).sub(0.5).mul(0.12)));
  const errance = mx_noise_vec3(galaxie.mul(0.7).add(temps.mul(0.3))).mul(place.mul(float(1).sub(place)).mul(5));
  const fremis = mx_noise_vec3(lettre.mul(3).add(temps.mul(0.8))).mul(0.025).mul(place);

  const matiere = additif(new THREE.SpriteNodeMaterial());
  matiere.positionNode = mix(galaxie, lettre, place).add(errance).add(fremis);
  matiere.scaleNode = vec2(mix(h(6).pow(6).mul(0.05).add(0.012), h(6).pow(8).mul(0.022).add(0.011), place));
  const spirale = mix(color(chaud), color(froid), smoothstep(0.6, 3.4, r));
  const ecrit = mix(color(chaud), color('#ffe9d2'), smoothstep(-0.25, 0.2, cible.y.add(cible.x.mul(0.25))));
  const scintille = sin(temps.mul(h(7).mul(6).add(2)).add(h(8).mul(6.28))).mul(0.5).add(0.5);
  const force = h(9).pow(8).mul(5).add(0.22).mul(scintille.mul(0.7).add(0.3));
  matiere.colorNode = mix(spirale.mul(force), ecrit.mul(force.mul(0.35).add(0.08)), place).mul(essor.mul(0.97)).mul(coup.mul(0.5).add(1));
  matiere.opacityNode = smoothstep(0.5, 0.05, uv().sub(0.5).length());
  const nuage = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), matiere, nombre);
  nuage.frustumCulled = false;
  scene.add(nuage);

  // Le point du début, qui flambe à l'explosion puis reste au cœur de la galaxie.
  const vif = uniform(1), taille = uniform(0.3);
  const lueur = additif(new THREE.SpriteNodeMaterial());
  const d = uv().sub(0.5).length().mul(2);
  lueur.scaleNode = vec2(taille);
  lueur.colorNode = mix(color('#fff4e4'), color(chaud), smoothstep(0, 0.35, d)).mul(float(1).sub(d).max(0).pow(3).mul(vif));
  scene.add(new THREE.Sprite(lueur));

  // Étoiles lointaines, et une nébuleuse sombre autour du centre, d'une seule teinte (un orange très sombre vire au rouge) : le cadre n'est jamais vide.
  const etoile = additif(new THREE.SpriteNodeMaterial());
  const large = 16 * Math.max(1, largeur / hauteur);
  etoile.positionNode = vec3(h(21).sub(0.5).mul(large), h(22).sub(0.5).mul(16), h(23).mul(-4).sub(4));
  etoile.scaleNode = vec2(h(24).pow(6).mul(0.06).add(0.018));
  etoile.colorNode = mix(color('#ffffff'), color(froid), h(25)).mul(sin(temps.mul(h(26).mul(2).add(0.5)).add(h(27).mul(6.28))).mul(0.35).add(0.6));
  etoile.opacityNode = smoothstep(0.5, 0.05, uv().sub(0.5).length());
  const ciel = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), etoile, 1200);
  ciel.frustumCulled = false;
  scene.add(ciel);
  const q = uv().sub(0.5).mul(vec2(largeur / hauteur, 1));
  const brume = mx_noise_vec3(vec3(q.mul(3.5), temps.mul(0.12))).x.mul(0.5).add(0.8);
  const nebuleuse = color(fond).add(color(froid).mul(exp(q.dot(q).mul(-9))).mul(brume).mul(0.17));

  return {
    scene, camera, fond: nebuleuse,
    bloom: { force: 0.35, rayon: 0.5, seuil: 0.75 },
    poser({ t, p, son }) {
      const depuis = t - eclat;
      essor.value = eclat > 0 ? (depuis <= 0 ? 0 : 1 - Math.exp(-depuis * 2.2)) : 1;
      forme.value = assemble === undefined ? 0 : doux(assemble, assemble + passage, t);
      coup.value = son ? Math.exp(-son.depuisTemps * 6) * (0.4 + 0.6 * son.graves) : 0;
      const eclair = depuis > 0 && eclat > 0 ? Math.exp(-depuis * 3.5) : 0;
      const attente = eclat > 0 && depuis <= 0 ? 0.55 + 0.45 * Math.sin(t * 4) ** 2 : 0;
      vif.value = attente * 3 + eclair * 5 + (depuis > 0 || eclat === 0 ? 0.9 * (1 - forme.value) * (1 + coup.value) : 0);
      taille.value = attente ? 0.75 + 0.25 * attente : 1.3 + eclair * 7;
      const loin = 10.6 - 0.9 * p;
      const cote = 0.35 * Math.sin(t * 0.5) * (1 - 0.6 * forme.value);
      camera.position.set(loin * Math.sin(cote), 0.5 * (1 - forme.value), loin * Math.cos(cote));
      camera.lookAt(0, 0, 0);
    },
  };
}

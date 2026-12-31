// Ombres de contact douces : ce qui touche presque le sol l'assombrit, sans lumière ni carte d'ombre à régler.
import type * as Trois from 'three/webgpu';
import type * as Tsl from 'three/tsl';

export interface OptionsOmbre {
  /** Centre et hauteur du sol, en unités de la scène. */
  x?: number; y?: number; z?: number;
  /** Côté du carré couvert. */
  taille?: number;
  /** Au-dessus de cette hauteur, un objet n'ombre plus le sol. */
  hauteur?: number;
  force?: number;
  /** Rayon du flou, en part de `taille`. */
  flou?: number;
}

/**
 * `ombreContact` rend un plan transparent à ajouter à la scène ; `peindre` le met à jour avant chaque image.
 * Seuls les objets qui ont `castShadow` (ceux de `modele` d'office) laissent une ombre.
 */
export function creerOmbres(THREE: typeof Trois, TSL: typeof Tsl, renderer: Trois.WebGPURenderer) {
  const { float, positionWorld, texture, vec2, vec3 } = TSL;
  const ombres: { plan: Trois.Mesh; camera: Trois.OrthographicCamera; cible: Trois.RenderTarget; matiere: Trois.Material }[] = [];

  function ombreContact({ x = 0, y = 0, z = 0, taille = 6, hauteur = 1.5, force = 0.6, flou = 0.04 }: OptionsOmbre = {}) {
    const cible = new THREE.RenderTarget(256, 256, { type: THREE.HalfFloatType });
    // La caméra regarde le dessous des objets : le point le plus bas, donc le plus sombre, l'emporte.
    const camera = new THREE.OrthographicCamera(-taille / 2, taille / 2, taille / 2, -taille / 2, 0, hauteur);
    camera.position.set(x, y - 0.002, z);
    camera.up.set(0, 0, 1);
    camera.lookAt(x, y + 1, z);
    const masque = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    masque.colorNode = vec3(float(1).sub(positionWorld.y.sub(y).div(hauteur)).clamp().pow(1.5));

    const ici = vec2(positionWorld.x.sub(x), positionWorld.z.sub(z).negate()).div(taille).add(0.5);
    // Spirale de Vogel : un disque régulier, sans hasard.
    let somme: any = float(0), poids = 0;
    for (let i = 0; i < 48; i++) {
      const r = Math.sqrt((i + 0.5) / 48), a = i * 2.39996, w = Math.exp(-2 * r * r);
      somme = somme.add(texture(cible.texture, ici.add(vec2(Math.cos(a) * r * flou, Math.sin(a) * r * flou))).r.mul(w));
      poids += w;
    }
    const matiere = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    matiere.colorNode = vec3(0);
    matiere.opacityNode = somme.div(poids).mul(force).clamp();
    const plan = new THREE.Mesh(new THREE.PlaneGeometry(taille, taille).rotateX(-Math.PI / 2), matiere);
    plan.position.set(x, y + 0.001, z);
    ombres.push({ plan, camera, cible, matiere: masque });
    return plan;
  }

  function peindre(scene: Trois.Scene) {
    if (!ombres.length) return;
    const caches: Trois.Object3D[] = [];
    scene.traverse((o: any) => { if (o.visible && (o.isMesh || o.isPoints || o.isLine || o.isSprite) && !o.castShadow) { o.visible = false; caches.push(o); } });
    const { background, backgroundNode, overrideMaterial } = scene as any;
    Object.assign(scene, { background: null, backgroundNode: null });
    for (const o of ombres) {
      scene.overrideMaterial = o.matiere;
      renderer.setRenderTarget(o.cible);
      renderer.render(scene, o.camera);
    }
    Object.assign(scene, { background, backgroundNode, overrideMaterial });
    for (const o of caches) o.visible = true;
  }

  return { ombreContact, peindre };
}

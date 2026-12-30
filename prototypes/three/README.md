# Prototype three.js, comparé à Blender

**Intégré depuis dans Rude : `rude effet`, voir `docs/EFFETS.md`.** Ce dossier garde la comparaison avec Blender. three 0.188 (WebGPURenderer) dans Node 26, sans navigateur, avec Dawn (paquet `webgpu` 0.6.2).
GPU vérifié au lancement : `apple apple-m6 (metal-3), Metal driver on macOS`, sans adaptateur de repli.

## Relancer

```
npm install
npm run gpu          # quel GPU
npm run renard       # sorties/three-renard.mp4
npm run particules   # sorties/three-particules.mp4
npm run alpha        # sorties/three-particules-alpha.mov (ProRes 4444)
node rendre.ts renard --image 30     # une image
node rendre.ts particules --verifier # même image rendue deux fois
node planche.mjs     # planches, d'après sorties/
./comparer.sh        # mesures ; demande un projet tmp-proto-three avec medias/renard3d-hd.glb
```

## Mesures (M6, 16 Go, 1080x1920, 30 i/s, 4 s, un rendu à la fois)

| Rendu | Total | Par image | Première image | Mémoire max |
|---|---|---|---|---|
| Renard, Blender EEVEE standard (`rude scene3d`) | 250,3 s | 2064 ms | 2,9 s | 2,4 Go |
| Renard, three (24 passes) | 5,5 s | 36 ms | 0,2 s | 1,7 Go |
| 300 000 particules et halo, three | 3,0 s | 6 ms | 0,1 s | 1,4 Go |
| La même à fond transparent, three | 3,1 s | 7 ms | 0,1 s | 1,3 Go |

Total : de la commande au fichier encodé. Mémoire : empreinte macOS de l'arbre de processus (ffmpeg compris),
relevée environ chaque seconde, donc pics courts possiblement manqués. Machine non isolée (bureau, RustDesk) ;
aucun autre modèle lourd pendant les mesures (verrou de Rude). La scène de particules n'a pas été faite dans Blender.

Déterminisme : particules identiques à l'octet ; renard à 0 à 3 octets près sur 8 millions, écart d'un niveau.

## Qualité vue (images fixes)

- Renard : couleurs, matières, cadrage et lumière très proches de Blender ; bords nets.
- Blender reste meilleur au contact du sol (occlusion plus douce et plus présente) et sur les coutures claires, moins marquées.
- Particules, halo, alpha sur fond uni : propres, sans frange sombre. Le `.mov` transparent pèse 875 Mo pour 4 s.

## Conclusion

Intégrer pour les **effets** (particules, shaders, halo, fonds animés, habillages transparents) : secondes au lieu de minutes.
Garder Blender pour les modèles .glb et le texte 3D : les porter demanderait de doubler `blender/scene.py`
(cinq ambiances, mouvements, zone, texte), pour un gain de 4 min par plan à peser contre ce double entretien.

Forme : une commande `rude effet <projet> --script effet.ts --duree 4 [--transparent]`, sur le modèle du calque `code` :
le module du projet exporte une fonction qui construit la scène et une pose à l'instant t ; la sortie est un média
.mp4 ou .mov, sous le verrou. three et webgpu en dépendances facultatives, versions figées.

## Coût et fragilité

- Disque : three 21 Mo, webgpu 131 Mo (dont 21 Mo utiles sur Mac). `@napi-rs/canvas` est déjà dans Rude.
- Sans boucle d'animation, three fige la passe de scène : il faut `renderer._nodes.nodeFrame.update()` (interne).
  Sans lui la vidéo est immobile, sans aucune erreur.
- Faux canevas, `createImageBitmap` refait avec Skia, textures déclarées en données brutes (`dawn.ts`, `renard.ts`).
- L'API WebGPU de three change souvent (`PostProcessing` est devenu `RenderPipeline`).
- Ombres et occlusion à régler à la main (biais d'ombre, accumulation de passes).

## Non vérifié

Vidéos regardées en mouvement ; autres formats, durées longues, autres .glb et ambiances ; incrustation par
`rude rendre` (essayée avec ffmpeg seul) ; rendu pendant qu'un modèle occupe le GPU ; Linux.

#!/bin/zsh
# Toutes les mesures, une à la fois. Demande un projet temporaire « tmp-proto-three » contenant medias/renard3d-hd.glb.
cd "${0:A:h}"
node mesurer.ts blender-renard -- ./bin/rude scene3d tmp-proto-three --glb medias/renard3d-hd.glb --duree 4 --mouvement balancier --ambiance studio --qualite standard --fichier renard-blender
node mesurer.ts three-renard --verrou -- node prototypes/three/rendre.ts renard
node mesurer.ts three-particules --verrou -- node prototypes/three/rendre.ts particules
node mesurer.ts three-particules-alpha --verrou -- node prototypes/three/rendre.ts particules --transparent

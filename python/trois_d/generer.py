"""Image détourée -> modèle 3D (.glb) avec TripoSR. Usage : generer.py <demande.json>

Demande : {"image": png transparent, "sortie": glb, "resolution": 256, "tsr": dossier de TripoSR, "modele": dépôt HF}.
La progression part sur stderr (préfixe « rude: »), le résultat en JSON sur la dernière ligne de stdout.
outils/TripoSR n'est pas modifié : les modules qu'il importe sans nous servir sont remplacés ici.
"""

import json
import struct
import sys
import types

import numpy as np
import torch
import trimesh
from PIL import Image
from skimage.measure import marching_cubes


def dire(message):
    print(f"rude:{message}", file=sys.stderr, flush=True)


def surface(niveau, isovaleur):
    """Remplace torchmcubes.marching_cubes. torchmcubes rend les sommets en (dim2, dim1, dim0) ;
    TripoSR les remet en (x, y, z). Les faces doivent pointer vers l'extérieur (valeurs fortes = dedans)."""
    volume = niveau.detach().cpu().numpy()
    if not volume.min() < isovaleur < volume.max():
        raise SystemExit("Aucune surface trouvée : le sujet de l'image n'a pas pu être reconstruit.")
    sommets, faces, _, _ = marching_cubes(volume, isovaleur)
    a, b, c = (sommets[faces[:, i]].astype(np.float64) for i in range(3))
    if np.einsum("ij,ij->i", a, np.cross(b, c)).sum() < 0:
        faces = faces[:, ::-1]
    return torch.from_numpy(sommets[:, ::-1].astype(np.float32).copy()), torch.from_numpy(faces.astype(np.int64).copy())


def inutile(*_args, **_kwargs):
    raise RuntimeError("fonction de TripoSR non disponible dans Rude")


def remplacer_modules():
    for nom, contenu in {
        "torchmcubes": {"marching_cubes": surface},
        "rembg": {"remove": inutile, "new_session": inutile},
        "imageio": {"get_writer": inutile},
    }.items():
        module = types.ModuleType(nom)
        module.__dict__.update(contenu)
        sys.modules[nom] = module


def preparer_image(chemin, proportion=0.85):
    """Sujet centré, à 85 % d'un carré, sur fond gris 0,5 : ce que TripoSR a appris."""
    image = Image.open(chemin).convert("RGBA")
    boite = image.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
    if boite is None:
        raise SystemExit("Image entièrement transparente : aucun sujet.")
    sujet = image.crop(boite)
    cote = int(round(max(sujet.size) / proportion))
    toile = Image.new("RGBA", (cote, cote), (0, 0, 0, 0))
    toile.paste(sujet, ((cote - sujet.width) // 2, (cote - sujet.height) // 2))
    rgba = np.asarray(toile, dtype=np.float32) / 255.0
    alpha = rgba[..., 3:4]
    rgb = rgba[..., :3] * alpha + 0.5 * (1 - alpha)
    # Réduction filtrée ici : TripoSR attend du 512 x 512.
    reduite = Image.fromarray((rgb * 255 + 0.5).astype(np.uint8)).resize((512, 512), Image.LANCZOS)
    return np.asarray(reduite, dtype=np.float32) / 255.0


def nettoyer(maillage):
    """Retire les petits morceaux isolés puis lisse légèrement, sans rétrécir."""
    composantes = trimesh.graph.connected_components(maillage.face_adjacency, nodes=np.arange(len(maillage.faces)))
    plus_grand = max(len(c) for c in composantes)
    gardees = np.concatenate([c for c in composantes if len(c) >= 0.04 * plus_grand])
    masque = np.zeros(len(maillage.faces), dtype=bool)
    masque[gardees] = True
    maillage.update_faces(masque)
    maillage.remove_unreferenced_vertices()
    trimesh.smoothing.filter_taubin(maillage, lamb=0.5, nu=0.53, iterations=12)
    return len(composantes)


def orienter(maillage):
    """TripoSR : x vers la caméra, y à droite, z en haut. glTF : x à droite, y en haut, z vers la caméra
    (Blender l'importe alors debout, face à -Y). Puis taille normalisée : plus grande dimension 2, posé sur y=0."""
    sommets = np.asarray(maillage.vertices)[:, [1, 2, 0]]
    bas, haut = sommets.min(axis=0), sommets.max(axis=0)
    centre = (bas + haut) / 2
    sommets = (sommets - [centre[0], bas[1], centre[2]]) * (2.0 / (haut - bas).max())
    maillage.vertices = sommets


def ecrire_glb(chemin, maillage):
    """GLB minimal. Les couleurs de TripoSR sont en sRGB ; glTF les veut linéaires (sur 16 bits)."""
    positions = np.asarray(maillage.vertices, dtype=np.float32)
    normales = np.asarray(maillage.vertex_normals, dtype=np.float32)
    faces = np.asarray(maillage.faces, dtype=np.uint32)
    srgb = np.asarray(maillage.visual.vertex_colors, dtype=np.float32)[:, :3] / 255.0
    lineaire = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
    couleurs = np.ones((len(positions), 4), dtype=np.float32)
    couleurs[:, :3] = lineaire
    couleurs = (couleurs * 65535 + 0.5).astype(np.uint16)

    blocs = [positions.tobytes(), normales.tobytes(), couleurs.tobytes(), faces.tobytes()]
    vues, decalage = [], 0
    for bloc, cible in zip(blocs, [34962, 34962, 34962, 34963]):
        vues.append({"buffer": 0, "byteOffset": decalage, "byteLength": len(bloc), "target": cible})
        decalage += len(bloc)  # tous les blocs ont une taille multiple de 4
    n = len(positions)
    gltf = {
        "asset": {"version": "2.0", "generator": "Rude / TripoSR"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "modele"}],
        "meshes": [{"name": "modele", "primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "COLOR_0": 2}, "indices": 3, "material": 0}]}],
        "materials": [{"name": "couleurs", "pbrMetallicRoughness": {"metallicFactor": 0, "roughnessFactor": 0.7}}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": n, "type": "VEC3", "min": positions.min(axis=0).tolist(), "max": positions.max(axis=0).tolist()},
            {"bufferView": 1, "componentType": 5126, "count": n, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5123, "normalized": True, "count": n, "type": "VEC4"},
            {"bufferView": 3, "componentType": 5125, "count": faces.size, "type": "SCALAR"},
        ],
        "bufferViews": vues,
        "buffers": [{"byteLength": decalage}],
    }
    texte = json.dumps(gltf, separators=(",", ":")).encode()
    texte += b" " * (-len(texte) % 4)
    with open(chemin, "wb") as sortie:
        sortie.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(texte) + 8 + decalage))
        sortie.write(struct.pack("<II", len(texte), 0x4E4F534A) + texte)
        sortie.write(struct.pack("<II", decalage, 0x004E4942) + b"".join(blocs))


def main():
    with open(sys.argv[1], encoding="utf8") as f:
        demande = json.load(f)
    image = preparer_image(demande["image"])

    remplacer_modules()
    sys.path.insert(0, demande["tsr"])
    from tsr.system import TSR

    appareil = "mps" if torch.backends.mps.is_available() else "cpu"
    dire(f"chargement de TripoSR ({appareil})")
    modele = TSR.from_pretrained(demande["modele"], config_name="config.yaml", weight_name="model.ckpt")
    modele.renderer.set_chunk_size(131072)
    modele.to(appareil).eval()
    with torch.no_grad():
        dire("lecture de l'image")
        codes = modele([image], device=appareil)
        dire(f"extraction du maillage (grille {demande['resolution']})")
        maillage = modele.extract_mesh(codes, True, resolution=demande["resolution"])[0]

    dire("nettoyage du maillage")
    morceaux = nettoyer(maillage)
    orienter(maillage)
    ecrire_glb(demande["sortie"], maillage)
    dimensions = (maillage.bounds[1] - maillage.bounds[0]).round(3).tolist()
    print(json.dumps({"sommets": len(maillage.vertices), "faces": len(maillage.faces), "morceaux": morceaux, "dimensions": dimensions}))


if __name__ == "__main__":
    main()

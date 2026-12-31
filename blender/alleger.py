"""Réduit un modèle .glb et recuit ses détails (couleur et relief) depuis l'original. Lancé par :
    blender -b --factory-startup --python-exit-code 1 --python blender/alleger.py -- <demande.json>

Demande : {glb, sortie, faces, texture}. Le modèle garde sa place et sa taille.
"""

import json
import sys

import bpy


def maillage_unique(chemin):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=chemin)
    if any(o.type == "ARMATURE" for o in bpy.context.scene.objects):
        raise SystemExit("Ce modèle a un squelette : allégez-le avant de l'articuler.")
    objets = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not objets:
        raise SystemExit("Le fichier .glb ne contient aucun maillage.")
    choisir(*objets)
    if len(objets) > 1:
        bpy.ops.object.join()
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return bpy.context.view_layer.objects.active


def choisir(*objets):
    """Le premier devient l'objet actif."""
    bpy.ops.object.select_all(action="DESELECT")
    for o in objets:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objets[0]


def image(nom, cote, donnees):
    i = bpy.data.images.new(nom, cote, cote, alpha=False)
    if donnees:
        i.colorspace_settings.name = "Non-Color"
    return i


def main():
    with open(sys.argv[sys.argv.index("--") + 1], encoding="utf8") as f:
        d = json.load(f)
    fin = maillage_unique(d["glb"])
    leger = fin.copy()
    leger.data = fin.data.copy()
    bpy.context.scene.collection.objects.link(leger)

    # Les coutures de texture séparent des sommets confondus : soudés, la réduction ne déchire rien.
    choisir(leger)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.object.mode_set(mode="OBJECT")
    if not fin.data.materials:
        nu = bpy.data.materials.new("nu")
        nu.use_nodes = True
        fin.data.materials.append(nu)
    if leger.data.has_custom_normals:
        bpy.ops.mesh.customdata_custom_splitnormals_clear()
    avant = len(leger.data.polygons)
    if avant > d["faces"]:
        m = leger.modifiers.new("reduire", "DECIMATE")
        m.ratio = d["faces"] / avant
        bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.ops.object.shade_smooth()
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")

    # La couleur de l'original part en lumière : la cuisson la copie sans l'éclairer.
    for m in fin.data.materials:
        n = m.node_tree
        base = next((x for x in n.nodes if x.type == "TEX_IMAGE"), None)
        sortie = next(x for x in n.nodes if x.type == "OUTPUT_MATERIAL")
        e = n.nodes.new("ShaderNodeEmission")
        if base:
            n.links.new(base.outputs["Color"], e.inputs["Color"])
        elif fin.data.color_attributes:
            sommets = n.nodes.new("ShaderNodeVertexColor")
            sommets.layer_name = fin.data.color_attributes[0].name
            n.links.new(sommets.outputs["Color"], e.inputs["Color"])
        n.links.new(e.outputs[0], sortie.inputs["Surface"])
    m = bpy.data.materials.new("leger")
    m.use_nodes = True
    n = m.node_tree
    principal = next(x for x in n.nodes if x.type == "BSDF_PRINCIPLED")
    principal.inputs["Roughness"].default_value = 0.5
    leger.data.materials.clear()
    leger.data.materials.append(m)
    textures = {}
    for nom, relief in (("couleur", False), ("relief", True)):
        t = n.nodes.new("ShaderNodeTexImage")
        t.image = image(nom, d["texture"], relief)
        textures[nom] = t

    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.samples = 1
    s.cycles.device = "CPU"
    b = s.render.bake
    b.use_selected_to_active = True
    taille = max(fin.dimensions)
    b.cage_extrusion, b.max_ray_distance = taille * 0.02, taille * 0.05
    b.margin = 6
    choisir(leger, fin)
    for nom, genre in (("couleur", "EMIT"), ("relief", "NORMAL")):
        n.nodes.active = textures[nom]
        bpy.ops.object.bake(type=genre)
        textures[nom].image.pack()

    n.links.new(textures["couleur"].outputs["Color"], principal.inputs["Base Color"])
    carte = n.nodes.new("ShaderNodeNormalMap")
    n.links.new(textures["relief"].outputs["Color"], carte.inputs["Color"])
    n.links.new(carte.outputs["Normal"], principal.inputs["Normal"])
    choisir(leger)
    # Les tangentes de Blender partent avec le modèle : recalculées à l'affichage, elles tordraient le relief cuit.
    bpy.ops.export_scene.gltf(filepath=d["sortie"], export_format="GLB", use_selection=True, export_animations=False, export_yup=True, export_image_format="JPEG", export_jpeg_quality=90, export_tangents=True)
    print("rude-resultat:" + json.dumps({"facesAvant": avant, "faces": len(leger.data.polygons)}))


main()

"""Scène 3D animée. Lancé par :
    blender -b --factory-startup --python-exit-code 1 --python blender/scene.py -- <demande.json>

Demande : {glb | texte | script, images, largeur, hauteur, ips, mouvement, ambiance, fond, transparent, polices, dossier}
Écrit dossier/00001.png… (RGBA si transparent). La progression part sur stderr (préfixe « rude: »).

Script libre : exécuté avec `bpy`, `mathutils`, `scene` et `infos`. Les objets qu'il crée forment le sujet, cadré et
animé comme les autres. S'il définit `scene.camera`, sa caméra et ses transformations sont respectées telles quelles.
`infos["sol"] = False` ou `infos["eclairage"] = False` retire le sol ou les lumières de l'ambiance.
"""

import json
import math
import os
import sys

import bpy
import mathutils
from mathutils import Vector


def dire(message):
    print(f"rude:{message}", file=sys.stderr, flush=True)


def lineaire(hexa, alpha=1.0):
    """'#rrggbb' (sRGB) -> RGBA linéaire."""
    c = [int(hexa[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c) + (alpha,)


# Lumières : (couleur, puissance, azimut depuis la caméra en degrés, élévation, taille).
AMBIANCES = {
    "studio": {
        "horizon": "#1d2430", "ciel": "#0c0f15", "sol": "#454e60", "rugosite": 0.45, "ambiant": ("#8a94a8", 0.35),
        "lumieres": [("#fff0dd", 260, -40, 42, 1.6), ("#b9ccff", 60, 55, 15, 3.0), ("#7fa8ff", 320, 150, 40, 1.0)],
        "texte": ("#ffc857", "#c2521c"), "lueur": 0.0,
    },
    "neon": {
        "horizon": "#1a0b33", "ciel": "#05030d", "sol": "#0b0818", "rugosite": 0.22, "ambiant": ("#4a2a80", 0.25),
        "lumieres": [("#ff2fa8", 200, -55, 25, 1.2), ("#18d8ff", 170, 60, 20, 1.2), ("#9a4dff", 320, 165, 35, 0.8)],
        "texte": ("#35e6ff", "#c1127f"), "lueur": 1.0, "grille": "#8a2cff",
    },
    "coucher": {
        "horizon": "#ff8a4c", "ciel": "#3b2a63", "sol": "#6b3540", "rugosite": 0.6, "ambiant": ("#a0648c", 0.45),
        "lumieres": [("#ffa04d", 340, -65, 16, 1.0), ("#8d7bff", 70, 50, 25, 3.0), ("#ffd08a", 380, 145, 18, 0.8)],
        "texte": ("#fff0cf", "#8c2433"), "lueur": 0.0, "eclat": 0.45, "soleil": "#ffd27a",
    },
    "nuit": {
        "horizon": "#14254a", "ciel": "#03060f", "sol": "#0e172c", "rugosite": 0.35, "ambiant": ("#3c5590", 0.35),
        "lumieres": [("#a9c4ff", 200, -45, 50, 0.9), ("#3550a0", 50, 55, 10, 3.0), ("#6fd0ff", 340, 155, 35, 0.8)],
        "texte": ("#e6efff", "#2f4b9e"), "lueur": 0.0, "eclat": 0.4, "etoiles": "#cfe0ff",
    },
    "clair": {
        "horizon": "#e9e6e0", "ciel": "#cfd8e6", "sol": "#dcd8d0", "rugosite": 0.8, "ambiant": ("#ffffff", 0.55),
        "lumieres": [("#fff6ea", 170, -40, 50, 2.0), ("#dfe8ff", 40, 60, 20, 3.0), ("#ffffff", 120, 150, 45, 1.5)],
        "texte": ("#1f2a44", "#e0603a"), "lueur": 0.0, "eclat": 0.0,
    },
}


def noeuds(bloc):
    bloc.use_nodes = True
    arbre = bloc.node_tree
    arbre.nodes.clear()
    return arbre


def ajouter(arbre, genre, **entrees):
    n = arbre.nodes.new(genre)
    for cle, valeur in entrees.items():
        cible = n.inputs[int(cle[1:])] if cle[0] == "i" and cle[1:].isdigit() else n.inputs[cle.replace("_", " ")]
        if isinstance(valeur, bpy.types.NodeSocket):
            arbre.links.new(valeur, cible)
        else:
            cible.default_value = valeur
    return n


def calcul(arbre, operation, a, b=0.0):
    n = arbre.nodes.new("ShaderNodeMath")
    n.operation = operation
    for i, v in enumerate((a, b)):
        if isinstance(v, bpy.types.NodeSocket):
            arbre.links.new(v, n.inputs[i])
        else:
            n.inputs[i].default_value = v
    return n.outputs[0]


def rampe(arbre, facteur, arrets):
    n = arbre.nodes.new("ShaderNodeValToRGB")
    elements = n.color_ramp.elements
    while len(elements) < len(arrets):
        elements.new(0.5)
    for e, (position, couleur) in zip(elements, arrets):
        e.position, e.color = position, couleur
    arbre.links.new(facteur, n.inputs["Fac"])
    return n.outputs["Color"]


def monde(scene, a, fond):
    """Ce que voit la caméra (dégradé, soleil, étoiles) est séparé de la lumière ambiante."""
    w = bpy.data.worlds.new("monde")
    scene.world = w
    arbre = noeuds(w)
    direction = ajouter(arbre, "ShaderNodeTexCoord").outputs["Generated"]
    z = ajouter(arbre, "ShaderNodeSeparateXYZ", i0=direction).outputs["Z"]
    if fond:
        couleur = ajouter(arbre, "ShaderNodeRGB").outputs[0]
        couleur.default_value = lineaire(fond)
    else:
        couleur = rampe(arbre, z, [(0.0, lineaire(a["horizon"])), (0.22, lineaire(a["ciel"]))])
        if "etoiles" in a:
            points = ajouter(arbre, "ShaderNodeTexVoronoi", Vector=direction, Scale=90.0).outputs["Distance"]
            etoile = calcul(arbre, "MULTIPLY", calcul(arbre, "LESS_THAN", points, 0.09), calcul(arbre, "GREATER_THAN", z, 0.015))
            couleur = melange(arbre, etoile, couleur, lineaire(a["etoiles"]))
        if "soleil" in a:
            vers = Vector((0.03, 1.0, 0.03)).normalized()
            produit = arbre.nodes.new("ShaderNodeVectorMath")
            produit.operation = "DISTANCE"
            arbre.links.new(direction, produit.inputs[0])
            produit.inputs[1].default_value = vers
            disque = ajouter(arbre, "ShaderNodeMapRange", Value=produit.outputs["Value"], From_Min=0.05, From_Max=0.053, To_Min=1.0, To_Max=0.0)
            couleur = melange(arbre, disque.outputs["Result"], couleur, lineaire(a["soleil"]))
    vue = ajouter(arbre, "ShaderNodeBackground", Color=couleur)
    ambiant = ajouter(arbre, "ShaderNodeBackground", Color=lineaire(a["ambiant"][0]), Strength=a["ambiant"][1])
    rayon = ajouter(arbre, "ShaderNodeLightPath").outputs["Is Camera Ray"]
    choix = ajouter(arbre, "ShaderNodeMixShader", i0=rayon, i1=ambiant.outputs[0], i2=vue.outputs[0])
    ajouter(arbre, "ShaderNodeOutputWorld", Surface=choix.outputs[0])


def melange(arbre, facteur, a, b):
    n = arbre.nodes.new("ShaderNodeMix")
    n.data_type = "RGBA"
    entrees = [s for s in n.inputs if s.type == "RGBA"]
    arbre.links.new(facteur, n.inputs[0])
    for s, v in zip(entrees, (a, b)):
        if isinstance(v, bpy.types.NodeSocket):
            arbre.links.new(v, s)
        else:
            s.default_value = v
    return next(s for s in n.outputs if s.type == "RGBA")


def sol(a, fond, z, rayon):
    """Plan qui se fond dans la couleur de l'horizon : pas de bord ni de ligne dure."""
    bpy.ops.mesh.primitive_plane_add(size=400, location=(0, 0, z - 0.002))
    plan = bpy.context.object
    m = bpy.data.materials.new("sol")
    arbre = noeuds(m)
    position = ajouter(arbre, "ShaderNodeNewGeometry").outputs["Position"]
    xyz = ajouter(arbre, "ShaderNodeSeparateXYZ", i0=position)
    x, y = xyz.outputs["X"], xyz.outputs["Y"]
    distance = calcul(arbre, "SQRT", calcul(arbre, "ADD", calcul(arbre, "POWER", x, 2.0), calcul(arbre, "POWER", y, 2.0)))
    loin = ajouter(arbre, "ShaderNodeMapRange", Value=distance, From_Min=rayon * 1.3, From_Max=rayon * 6.5)
    loin.interpolation_type = "SMOOTHSTEP"
    mat = ajouter(arbre, "ShaderNodeBsdfPrincipled", Base_Color=lineaire(fond or a["sol"]), Roughness=a["rugosite"])
    surface = mat.outputs[0]
    if "grille" in a and not fond:
        traits = []
        for axe in (x, y):
            ecart = calcul(arbre, "ABSOLUTE", calcul(arbre, "SUBTRACT", calcul(arbre, "FRACT", calcul(arbre, "MULTIPLY", axe, 1.25)), 0.5))
            traits.append(calcul(arbre, "GREATER_THAN", ecart, 0.487))
        trait = calcul(arbre, "MAXIMUM", *traits)
        lumineux = ajouter(arbre, "ShaderNodeEmission", Color=lineaire(a["grille"]), Strength=calcul(arbre, "MULTIPLY", trait, 1.6))
        somme = ajouter(arbre, "ShaderNodeAddShader", i0=surface, i1=lumineux.outputs[0])
        surface = somme.outputs[0]
    horizon = ajouter(arbre, "ShaderNodeEmission", Color=lineaire(fond or a["horizon"]))
    fondu = ajouter(arbre, "ShaderNodeMixShader", i0=loin.outputs["Result"], i1=surface, i2=horizon.outputs[0])
    ajouter(arbre, "ShaderNodeOutputMaterial", Surface=fondu.outputs[0])
    plan.data.materials.append(m)


def eclairage(scene, a, centre, rayon, sujet):
    """Trois points, dans un porteur qui suit l'azimut de la caméra. Le contre-jour n'éclaire que le sujet :
    sur le sol, il ferait une grosse tache."""
    receveurs = bpy.data.collections.new("sujet")
    for o in sujet:
        receveurs.objects.link(o)
    porteur = bpy.data.objects.new("lumieres", None)
    porteur.location = centre
    scene.collection.objects.link(porteur)
    for i, (couleur, puissance, azimut, elevation, taille) in enumerate(a["lumieres"]):
        donnees = bpy.data.lights.new(f"lumiere{i}", "AREA")
        donnees.color = lineaire(couleur)[:3]
        echelle = rayon / 1.4
        donnees.energy = puissance * echelle ** 2
        donnees.size = taille * echelle
        donnees.use_shadow = i != 1
        lampe = bpy.data.objects.new(donnees.name, donnees)
        az, el = math.radians(azimut), math.radians(elevation)
        position = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))) * rayon * 3.2
        lampe.location = position
        lampe.rotation_euler = (-position).to_track_quat("-Z", "Y").to_euler()
        lampe.parent = porteur
        if i == 2:
            lampe.light_linking.receiver_collection = receveurs
        scene.collection.objects.link(lampe)
    return porteur


def lisse_sommets(obj):
    """Matériau qui montre les couleurs de sommets, sauf si le modèle apporte ses textures."""
    attributs = obj.data.color_attributes
    textures = any(m and m.use_nodes and any(n.type == "TEX_IMAGE" for n in m.node_tree.nodes) for m in obj.data.materials)
    if textures:
        return
    if not attributs and obj.data.materials:
        return
    m = bpy.data.materials.new("sommets")
    arbre = noeuds(m)
    mat = ajouter(arbre, "ShaderNodeBsdfPrincipled", Roughness=0.55)
    if attributs:
        couleur = arbre.nodes.new("ShaderNodeAttribute")
        couleur.attribute_name = attributs[0].name
        arbre.links.new(couleur.outputs["Color"], mat.inputs["Base Color"])
    else:
        mat.inputs["Base Color"].default_value = lineaire("#c9ced8")
    ajouter(arbre, "ShaderNodeOutputMaterial", Surface=mat.outputs[0])
    obj.data.materials.clear()
    obj.data.materials.append(m)


def importer_glb(chemin):
    bpy.ops.import_scene.gltf(filepath=chemin)
    maillages = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not maillages:
        raise SystemExit("Le fichier .glb ne contient aucun maillage.")
    for o in maillages:
        lisse_sommets(o)


def police(dossier):
    """La police la plus grasse de polices/, sinon une police système."""
    fichiers = []
    for racine, _, noms in os.walk(dossier):
        fichiers += [os.path.join(racine, n) for n in noms if n.lower().endswith((".ttf", ".otf"))]
    poids = ["black", "extrabold", "heavy", "bold", ""]
    fichiers.sort(key=lambda f: (next(i for i, p in enumerate(poids) if p in os.path.basename(f).lower()), "italic" in f.lower(), f))
    for f in fichiers + ["/System/Library/Fonts/Supplemental/Arial Black.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"]:
        if os.path.exists(f):
            return bpy.data.fonts.load(f)
    return None


def aplat(nom, hexa, rugosite, metal=0.0, lueur=0.0):
    m = bpy.data.materials.new(nom)
    arbre = noeuds(m)
    mat = ajouter(arbre, "ShaderNodeBsdfPrincipled", Base_Color=lineaire(hexa), Roughness=rugosite, Metallic=metal,
                  Emission_Color=lineaire(hexa), Emission_Strength=lueur)
    ajouter(arbre, "ShaderNodeOutputMaterial", Surface=mat.outputs[0])
    return m


def couper_lignes(texte, largeur_max):
    """Retour à la ligne automatique, au nombre de caractères."""
    lignes = []
    for paragraphe in texte.split("\n"):
        ligne = ""
        for mot in paragraphe.split():
            essai = f"{ligne} {mot}".strip()
            if ligne and len(essai) > largeur_max:
                lignes.append(ligne)
                ligne = mot
            else:
                ligne = essai
        lignes.append(ligne)
    return "\n".join(lignes)


def creer_texte(scene, texte, a, polices, aspect):
    courbe = bpy.data.curves.new("texte", "FONT")
    fonte = police(polices)
    if fonte:
        courbe.font = fonte
    # Format vertical : lignes plus courtes, donc lettres plus grandes.
    courbe.body = couper_lignes(texte, max(10, round(11 * aspect)))
    courbe.align_x, courbe.align_y = "CENTER", "CENTER"
    courbe.size = 1.0
    courbe.space_line = 0.95
    courbe.extrude = 0.13
    courbe.bevel_depth = 0.022
    courbe.offset = -0.012
    courbe.bevel_resolution = 3
    courbe.resolution_u = 12
    source = bpy.data.objects.new("texte", courbe)
    scene.collection.objects.link(source)
    maillage = bpy.data.meshes.new_from_object(source.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(source)
    if not maillage.vertices:
        raise SystemExit("Texte vide ou sans caractère affichable avec cette police.")

    face, cote = a["texte"]
    maillage.materials.clear()
    maillage.materials.append(aplat("face", face, 0.32, 0.15, max(a.get("eclat", 0.12), 0.55 * a["lueur"])))
    maillage.materials.append(aplat("cote", cote, 0.28, 0.6, 0.9 * a["lueur"]))
    for p in maillage.polygons:
        p.material_index = 0 if p.normal.z > 0.99 else 1
    objet = bpy.data.objects.new("texte", maillage)
    scene.collection.objects.link(objet)
    objet.rotation_euler = (math.radians(90), 0, 0)
    return objet


def points_de(objets, maximum=4000):
    bpy.context.view_layer.update()
    points = []
    maillages = [o for o in objets if o.type in {"MESH", "CURVE", "FONT", "SURFACE", "META"}]
    total = sum(len(o.data.vertices) for o in maillages if o.type == "MESH")
    pas = max(1, total // maximum)
    for o in maillages:
        if o.type == "MESH":
            points += [o.matrix_world @ v.co for v in list(o.data.vertices)[::pas]]
        else:
            points += [o.matrix_world @ Vector(c) for c in o.bound_box]
    if not points:
        raise SystemExit("La scène ne contient aucun objet visible à cadrer.")
    return points


def bornes(points):
    bas = Vector(min(p[i] for p in points) for i in range(3))
    haut = Vector(max(p[i] for p in points) for i in range(3))
    return bas, haut


def doux(s):
    return s * s * (3 - 2 * s)


def etat(mouvement, i, n, est_texte):
    """Pose à l'image i : azimut et recul de la caméra, translation latérale, rotation et élévation du sujet.
    Les mouvements périodiques (u = i/n) bouclent parfaitement."""
    u = i / n
    s = i / max(1, n - 1)
    onde = math.sin(2 * math.pi * u)
    e = {"azimut": 0.0, "recul": 1.0, "travelling": 0.0, "lacet": 0.0, "tangage": 0.0, "hauteur": 0.0}
    if mouvement == "orbite":
        e["azimut"] = math.radians(32) * onde if est_texte else 2 * math.pi * u
    elif mouvement == "tourniquet":
        e["lacet"] = 2 * math.pi * u
    elif mouvement in ("approche", "recul"):
        t = doux(s) if mouvement == "approche" else doux(1 - s)
        e["recul"] = 1.55 - 0.55 * t
        e["azimut"] = math.radians(-22 + 14 * t)
    elif mouvement == "flottement":
        e["hauteur"] = 0.09 * onde
        e["lacet"] = math.radians(14) * math.sin(2 * math.pi * u + 1.2)
        e["tangage"] = math.radians(3.5) * math.cos(2 * math.pi * u)
    elif mouvement == "travelling":
        e["travelling"] = -1 + 2 * (0.15 * s + 0.85 * doux(s))
        e["azimut"] = math.radians(10) * e["travelling"]
    return e


def main():
    with open(sys.argv[sys.argv.index("--") + 1], encoding="utf8") as f:
        d = json.load(f)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    a = AMBIANCES[d["ambiance"]]
    largeur, hauteur, images = d["largeur"], d["hauteur"], d["images"]
    aspect = largeur / hauteur
    infos = {"sol": True, "eclairage": True, "images": images, "ips": d["ips"], "largeur": largeur, "hauteur": hauteur}
    scene.frame_start, scene.frame_end = 1, images
    scene.render.fps = max(1, round(d["ips"]))

    camera_imposee = False
    if d.get("glb"):
        importer_glb(d["glb"])
    elif d.get("texte"):
        creer_texte(scene, d["texte"], a, d["polices"], aspect)
    else:
        with open(d["script"], encoding="utf8") as f:
            code = compile(f.read(), d["script"], "exec")
        exec(code, {"bpy": bpy, "mathutils": mathutils, "scene": scene, "infos": infos, "__name__": "__scene__"})
        scene = bpy.context.scene
        camera_imposee = scene.camera is not None
    sujet = list(scene.objects)

    # Le sujet, normalisé, est posé sur le sol et porté par un pivot qu'on anime.
    pivot = bpy.data.objects.new("pivot", None)
    scene.collection.objects.link(pivot)
    bas, haut = bornes(points_de(sujet))
    taille = haut - bas
    echelle = 1.0 if camera_imposee else 2.0 / max(max(taille), 1e-6)
    if not camera_imposee:
        porteur = bpy.data.objects.new("echelle", None)
        scene.collection.objects.link(porteur)
        porteur.parent = pivot
        porteur.scale = (echelle,) * 3
        porteur.location = -Vector(((bas.x + haut.x) / 2, (bas.y + haut.y) / 2, bas.z)) * echelle
        for o in sujet:
            if o.parent is None:
                o.parent = porteur
    taille = taille * echelle
    rayon = max(taille.length / 2, 0.5)
    points = points_de(sujet)
    bas, haut = bornes(points)
    centre = (bas + haut) / 2
    flotte = d["mouvement"] == "flottement" and not camera_imposee
    # Le sujet ne touche pas le sol quand il flotte ; un texte non plus.
    niveau_sol = bas.z - (0.3 if flotte else 0.12 if d.get("texte") else 0.0)

    porteur_lumieres = eclairage(scene, a, centre, rayon, sujet) if infos["eclairage"] else None
    monde(scene, a, d.get("fond"))
    if infos["sol"] and not d["transparent"]:
        sol(a, d.get("fond"), niveau_sol, rayon)

    etats = [etat(d["mouvement"], i, images, bool(d.get("texte"))) for i in range(images)]
    if not camera_imposee:
        donnees = bpy.data.cameras.new("camera")
        donnees.lens = 70
        donnees.sensor_fit = "AUTO"
        donnees.sensor_width = 36
        camera = bpy.data.objects.new("camera", donnees)
        scene.collection.objects.link(camera)
        scene.camera = camera
        demi = 18 / donnees.lens
        tx, ty = (demi, demi / aspect) if aspect >= 1 else (demi * aspect, demi)
        elevation = math.radians(3.5 if d.get("texte") else 13)

        def base(azimut):
            avant = Vector((-math.sin(azimut) * math.cos(elevation), math.cos(azimut) * math.cos(elevation), -math.sin(elevation)))
            droite = Vector((math.cos(azimut), math.sin(azimut), 0))
            return avant, droite, droite.cross(avant)

        # Une seule distance pour tout le plan : assez grande pour chaque pose (hors approche voulue).
        marge = 0.86 if aspect >= 1 else 0.88
        distance = 0.0
        for e in etats[::max(1, images // 36)] + [etats[-1]]:
            avant, droite, dessus = base(e["azimut"])
            tourne = mathutils.Matrix.Rotation(e["lacet"], 3, "Z")
            monte = Vector((0, 0, e["hauteur"]))
            for p in points[::max(1, len(points) // 900)]:
                q = tourne @ Vector((p.x, p.y, p.z)) + monte - centre
                z = q.dot(avant)
                distance = max(distance, abs(q.dot(droite)) / (tx * marge) - z, abs(q.dot(dessus)) / (ty * marge) - z)
        glissement = 0.16 * distance * tx if d["mouvement"] == "travelling" else 0.0
        if glissement:
            distance *= 1.14

    for i, e in enumerate(etats):
        image = i + 1
        if not camera_imposee:
            avant, droite, _ = base(e["azimut"])
            vise = centre + droite * (e["travelling"] * glissement)
            camera.location = vise - avant * (distance * e["recul"])
            camera.rotation_euler = avant.to_track_quat("-Z", "Y").to_euler()
            camera.keyframe_insert("location", frame=image)
            camera.keyframe_insert("rotation_euler", frame=image)
            pivot.location = (0, 0, e["hauteur"])
            pivot.rotation_euler = (e["tangage"], 0, e["lacet"])
            pivot.keyframe_insert("location", frame=image)
            pivot.keyframe_insert("rotation_euler", frame=image)
            if porteur_lumieres:
                porteur_lumieres.rotation_euler = (0, 0, e["azimut"])
                porteur_lumieres.keyframe_insert("rotation_euler", frame=image)

    rendu = scene.render
    rendu.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 16
    scene.eevee.use_shadows = True
    scene.eevee.shadow_ray_count = 2
    scene.eevee.shadow_step_count = 8
    rendu.resolution_x, rendu.resolution_y, rendu.resolution_percentage = largeur, hauteur, 100
    rendu.film_transparent = d["transparent"]
    rendu.image_settings.file_format = "PNG"
    rendu.image_settings.color_mode = "RGBA" if d["transparent"] else "RGB"
    rendu.image_settings.color_depth = "8"
    rendu.image_settings.compression = 15
    # Garde les couleurs d'origine et adoucit seulement les hautes lumières.
    scene.view_settings.view_transform = "Khronos PBR Neutral"
    rendu.filepath = os.path.join(d["dossier"], "")
    bpy.app.handlers.render_write.append(lambda s, *_: dire(f"image {s.frame_current}/{images}"))
    dire(f"rendu de {images} images en {largeur}x{hauteur}")
    bpy.ops.render.render(animation=True)


main()

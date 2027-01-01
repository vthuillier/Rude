"""Scène 3D animée. Lancé par :
    blender -b --factory-startup --python-exit-code 1 --python blender/scene.py -- <demande.json>

Demande : {glb | texte | script, images, largeur, hauteur, ips, mouvement, ambiance, fond, transparent, qualite, zone, gestes, visage, choix, polices, dossier}
gestes : {ancres, poses} calculés par src/generation/gestes.ts, pour un modèle articulé. choix : seules images à rendre (aperçu).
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


# Une matière éclairée doit rendre sa propre couleur : ambiant + lumières valent environ 1 face à la caméra
# (la puissance est donnée en part de cette exposition). Grandes sources, donc ombres douces et reflets larges.
# Lumières : (couleur, part, azimut depuis la caméra en degrés, élévation, taille, ce qu'elle éclaire).
# « sujet » : contre-jour qui détache le sujet sans tacher le sol.
AMBIANCES = {
    "studio": {
        "horizon": "#dcd7d0", "ciel": "#b3aea8", "sol": "#d6d1ca", "rugosite": 0.42, "ambiant": ("#fdfbf8", 0.55),
        "lumieres": [("#fff4e6", 0.74, -38, 42, 3.4, "tout"), ("#f1f4ff", 0.20, 52, 18, 4.5, "tout"),
                     ("#ffffff", 0.90, 152, 38, 2.4, "sujet"), ("#fff1df", 0.60, -150, 30, 2.4, "sujet")],
        "texte": ("#23262d", "#e07a2e"), "lueur": 0.0, "eclat": 0.0,
    },
    "neon": {
        "horizon": "#2a1150", "ciel": "#0a0618", "sol": "#120c26", "rugosite": 0.22, "ambiant": ("#8f78d8", 0.30),
        "lumieres": [("#ff6cc4", 0.75, -52, 28, 2.2, "tout"), ("#58e2ff", 0.65, 56, 22, 2.2, "tout"),
                     ("#b06bff", 1.60, 162, 35, 1.6, "sujet"), ("#fff4fb", 0.25, 0, 35, 4.0, "sujet")],
        "texte": ("#35e6ff", "#c1127f"), "lueur": 1.0, "grille": "#8a2cff",
    },
    "coucher": {
        "horizon": "#ff9a5e", "ciel": "#5a3f7d", "sol": "#8d5148", "rugosite": 0.6, "ambiant": ("#f0c3b0", 0.42),
        "lumieres": [("#ffc48a", 0.75, -58, 20, 2.6, "tout"), ("#c5b4ff", 0.22, 50, 25, 4.0, "tout"),
                     ("#ffd9a0", 2.00, 148, 20, 1.8, "sujet")],
        "texte": ("#fff0cf", "#8c2433"), "lueur": 0.0, "eclat": 0.45, "soleil": "#ffd27a",
    },
    "nuit": {
        "horizon": "#1e3360", "ciel": "#050a18", "sol": "#1a2748", "rugosite": 0.35, "ambiant": ("#93a8dc", 0.34),
        "lumieres": [("#e6edff", 0.62, -42, 45, 2.6, "tout"), ("#7f97dc", 0.20, 55, 15, 4.0, "tout"),
                     ("#9fdcff", 1.80, 155, 35, 1.8, "sujet")],
        "texte": ("#e6efff", "#2f4b9e"), "lueur": 0.0, "eclat": 0.4, "etoiles": "#cfe0ff",
    },
    "clair": {
        "horizon": "#f3f0eb", "ciel": "#e6e8ec", "sol": "#ebe7e0", "rugosite": 0.7, "ambiant": ("#ffffff", 0.58),
        "lumieres": [("#fff8ee", 0.50, -40, 50, 4.0, "tout"), ("#eef2ff", 0.18, 60, 20, 4.5, "tout"),
                     ("#ffffff", 0.70, 150, 45, 2.6, "sujet")],
        "texte": ("#1f2a44", "#e0603a"), "lueur": 0.0, "eclat": 0.0,
    },
}

# Échantillons, moteur. « haute » : Cycles sur le GPU, reflets et ombres exacts, plusieurs secondes par image.
QUALITES = {"rapide": ("BLENDER_EEVEE", 16), "standard": ("BLENDER_EEVEE", 64), "haute": ("CYCLES", 64)}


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
    """Plan qui se fond dans la couleur de l'horizon : pas de bord ni de ligne dure. Même tout près, il en garde un quart :
    sans cela, le sol s'assombrit entre le sujet et l'horizon."""
    bpy.ops.mesh.primitive_plane_add(size=400, location=(0, 0, z - 0.002))
    plan = bpy.context.object
    m = bpy.data.materials.new("sol")
    arbre = noeuds(m)
    position = ajouter(arbre, "ShaderNodeNewGeometry").outputs["Position"]
    xyz = ajouter(arbre, "ShaderNodeSeparateXYZ", i0=position)
    x, y = xyz.outputs["X"], xyz.outputs["Y"]
    distance = calcul(arbre, "SQRT", calcul(arbre, "ADD", calcul(arbre, "POWER", x, 2.0), calcul(arbre, "POWER", y, 2.0)))
    loin = ajouter(arbre, "ShaderNodeMapRange", Value=distance, From_Min=rayon * 0.9, From_Max=rayon * 3.4, To_Min=0.25)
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
    """Les lumières sont dans un porteur qui suit l'azimut de la caméra."""
    receveurs = bpy.data.collections.new("sujet")
    for o in sujet:
        receveurs.objects.link(o)
    porteur = bpy.data.objects.new("lumieres", None)
    porteur.location = centre
    scene.collection.objects.link(porteur)
    distance = rayon * 3.2
    for i, (couleur, part, azimut, elevation, taille, cible) in enumerate(a["lumieres"]):
        donnees = bpy.data.lights.new(f"lumiere{i}", "AREA")
        donnees.shape = "DISK"
        donnees.color = lineaire(couleur)[:3]
        # Une source de P watts éclaire comme un ciel blanc de force 1 quand P = (pi x distance)^2.
        donnees.energy = part * (math.pi * distance) ** 2
        donnees.size = taille * rayon / 1.4
        lampe = bpy.data.objects.new(donnees.name, donnees)
        az, el = math.radians(azimut), math.radians(elevation)
        position = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))) * distance
        lampe.location = position
        lampe.rotation_euler = (-position).to_track_quat("-Z", "Y").to_euler()
        lampe.parent = porteur
        lampe.visible_camera = False
        if cible == "sujet":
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
    elif mouvement == "balancier":
        e["lacet"] = math.radians(35) * onde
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


def teinte_autour(maillage, repos, image, ellipses):
    """Couleur médiane de la texture juste au-dessus des yeux : celle que prend la paupière (linéaire)."""
    import numpy as np
    uv = maillage.uv_layers.active
    largeur, hauteur = image.size
    pixels = np.empty(largeur * hauteur * 4, np.float32)
    image.pixels.foreach_get(pixels)
    coords = np.empty(len(maillage.loops) * 2, np.float32)
    uv.data.foreach_get("uv", coords)
    sommets = np.empty(len(maillage.loops), np.int32)
    maillage.loops.foreach_get("vertex_index", sommets)
    p, c = repos[sommets], coords.reshape(-1, 2) % 1
    choix = np.zeros(len(p), bool)
    for e in ellipses:
        dx, dz = (p[:, 0] - e["x"]) / e["rx"], (p[:, 2] - e["z"]) / e["rz"]
        r = np.hypot(dx, dz)
        choix |= (r > 1.2) & (r < 1.6) & (dz > 0) & (p[:, 1] < e["avant"])
    if not choix.any():
        return (0.2, 0.12, 0.08)
    x, y = (c[choix, 0] * (largeur - 1)).astype(int), (c[choix, 1] * (hauteur - 1)).astype(int)
    srgb = np.median(pixels.reshape(hauteur, largeur, 4)[y, x, :3], axis=0)
    return tuple(float(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in srgb)


def animer_visage(scene, v):
    """Paupières et bouche peintes dans la matière, à l'endroit du modèle au repos : elles suivent la tête sans géométrie ajoutée."""
    import numpy as np
    bpy.context.view_layer.update()
    ellipses = v.get("yeux", []) + ([v["bouche"]] if v.get("bouche") else [])
    courbes = {nom: [] for nom in ("clignement", "ouverture", "largeur")}
    for o in [o for o in scene.objects if o.type == "MESH"]:
        maillage = o.data
        repos = np.array([o.matrix_world @ s.co for s in maillage.vertices], np.float32)
        # La face avant : devant le milieu de la tête à la hauteur de chaque ellipse.
        for e in ellipses:
            bande = repos[np.abs(repos[:, 2] - e["z"]) < e["rz"]]
            e["avant"] = float((bande[:, 1].min() + bande[:, 1].max()) / 2) if len(bande) else 0.0
        attribut = maillage.attributes.new("rude_repos", "FLOAT_VECTOR", "POINT")
        attribut.data.foreach_set("vector", repos.ravel())
        for m in maillage.materials:
            mat = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if m and m.use_nodes else None
            if mat is None:
                continue
            arbre = m.node_tree
            entree = mat.inputs["Base Color"]
            textures = next((n for n in arbre.nodes if n.type == "TEX_IMAGE" and n.image), None)
            couleur = entree.links[0].from_socket if entree.is_linked else tuple(entree.default_value)
            if v.get("peau"):
                peau = lineaire(v["peau"])[:3]
            elif textures and v.get("yeux"):
                peau = teinte_autour(maillage, repos, textures.image, v["yeux"])
            else:
                peau = (0.2, 0.12, 0.08)
            place = arbre.nodes.new("ShaderNodeAttribute")
            place.attribute_name = "rude_repos"
            p = ajouter(arbre, "ShaderNodeSeparateXYZ", i0=place.outputs["Vector"])
            x, y, z = (p.outputs[k] for k in "XYZ")

            def reglage(nom):
                n = arbre.nodes.new("ShaderNodeValue")
                courbes[nom].append(n.outputs[0])
                return n.outputs[0]

            def passage(valeur, de, a):
                """0 sous « de », 1 au-dessus de « a » ; inversé si de > a."""
                n = ajouter(arbre, "ShaderNodeMapRange", Value=valeur, From_Min=min(de, a), From_Max=max(de, a),
                            To_Min=0.0 if de < a else 1.0, To_Max=1.0 if de < a else 0.0)
                n.interpolation_type = "SMOOTHSTEP"
                return n.outputs["Result"]

            fois = lambda a, b: calcul(arbre, "MULTIPLY", a, b)
            plus = lambda a, b: calcul(arbre, "ADD", a, b)
            moins = lambda a, b: calcul(arbre, "SUBTRACT", a, b)

            def teindre(masque, teinte):
                nonlocal couleur
                couleur = melange(arbre, masque, couleur, teinte if isinstance(teinte, bpy.types.NodeSocket) else (*teinte, 1.0))

            if v.get("yeux"):
                f = reglage("clignement")
            for e in v.get("yeux", []):
                dx = fois(moins(x, e["x"]), 1 / e["rx"])
                dz = fois(moins(z, e["z"]), 1 / e["rz"])
                carre = fois(dx, dx)
                rayon = calcul(arbre, "SQRT", plus(carre, fois(dz, dz)))
                dedans = fois(passage(rayon, 1.14, 1.04), calcul(arbre, "LESS_THAN", y, e["avant"]))
                # La paupière du haut descend, celle du bas monte un peu ; leur bord est courbe.
                haut = plus(moins(1.15, fois(f, 1.55)), fois(carre, 0.3))
                bas = plus(moins(fois(f, 0.75), 1.15), fois(carre, 0.3))
                ecart = moins(dz, haut)
                ferme = calcul(arbre, "MAXIMUM", passage(ecart, -0.05, 0.05), passage(moins(dz, bas), 0.05, -0.05))
                actif = passage(f, 0.02, 0.2)
                teindre(fois(fois(dedans, ferme), actif), tuple(c * 0.92 for c in peau))
                cil = fois(passage(calcul(arbre, "ABSOLUTE", ecart), 0.2, 0.08), passage(calcul(arbre, "ABSOLUTE", dx), 1.05, 0.85))
                teindre(fois(fois(dedans, cil), actif), tuple(c * 0.25 for c in peau))

            e = v.get("bouche")
            if e:
                o_, large = reglage("ouverture"), reglage("largeur")
                actif = fois(passage(o_, 0.02, 0.15), calcul(arbre, "LESS_THAN", y, e["avant"]))
                dx = calcul(arbre, "DIVIDE", moins(x, e["x"]), fois(large, e["rx"]))
                # La lèvre du haut reste à peu près en place : c'est la mâchoire qui descend.
                demi = fois(plus(0.25, fois(o_, 0.75)), e["rz"])
                dz = calcul(arbre, "DIVIDE", moins(z, moins(plus(e["z"], e["rz"] * 0.3), fois(demi, 0.6))), demi)
                rayon = calcul(arbre, "SQRT", plus(fois(dx, dx), fois(dz, dz)))
                teindre(fois(passage(rayon, 1.4, 1.15), actif), tuple(c * 0.45 for c in peau))
                teindre(fois(passage(rayon, 1.1, 0.95), actif), lineaire("#3b1014")[:3])
                langue = calcul(arbre, "SQRT", plus(fois(dx, dx), calcul(arbre, "POWER", plus(dz, 0.95), 2.0)))
                teindre(fois(fois(passage(langue, 0.85, 0.65), passage(rayon, 1.0, 0.85)), actif), lineaire("#c2545a")[:3])
            arbre.links.new(couleur, entree)
    for nom, prises in courbes.items():
        for prise in prises:
            for i, valeur in enumerate(v[nom]):
                prise.default_value = valeur
                prise.keyframe_insert("default_value", frame=i + 1)


def animer_squelette(scene, gestes):
    """Une clé par image et par os. Les angles suivent les axes du modèle au repos ; un os ancré garde sa place."""
    squelette = next((o for o in scene.objects if o.type == "ARMATURE"), None)
    if squelette is None:
        raise SystemExit("Ce modèle n'a pas de squelette : passez-le d'abord dans rude articuler.")
    os_ = squelette.pose.bones
    inconnus = ({n for p in gestes["poses"] for n in p} | set(gestes["ancres"])) - set(os_.keys())
    if inconnus:
        raise SystemExit(f"Os inconnus : {', '.join(sorted(inconnus))}. Os du modèle : {', '.join(sorted(os_.keys()))}")
    for o in scene.objects:
        for m in o.modifiers:
            if m.type == "ARMATURE":
                m.use_deform_preserve_volume = True  # sinon les coudes s'aplatissent
    cibles = {}
    for nom in gestes["ancres"]:
        os = os_[nom]
        if os.parent is None or os.parent.parent is None:
            raise SystemExit(f"« {nom} » ne peut pas être ancré : il lui faut deux os au-dessus de lui.")
        cible = bpy.data.objects.new(f"ancre-{nom}", None)
        scene.collection.objects.link(cible)
        cible.parent = squelette
        cible.rotation_mode = "QUATERNION"
        ik = os.parent.constraints.new("IK")
        ik.target, ik.chain_count = cible, 2
        rotation = os.constraints.new("COPY_ROTATION")
        rotation.target = cible
        cibles[nom] = cible
    repos = {b.name: (b.bone.matrix_local.to_quaternion(), b.bone.matrix_local.to_translation()) for b in os_}
    utiles = sorted({n for p in gestes["poses"] for n in p} | set(cibles))
    for nom in utiles:
        os_[nom].rotation_mode = "QUATERNION"
    for i, pose in enumerate(gestes["poses"]):
        for nom in utiles:
            g = pose.get(nom, {})
            tour = mathutils.Euler([math.radians(g.get(k, 0)) for k in "xyz"], "XYZ").to_quaternion()
            glisse = Vector([g.get(k, 0) for k in ("dx", "dy", "dz")])
            base, place = repos[nom]
            if nom in cibles:
                objet, objet.location, objet.rotation_quaternion = cibles[nom], place + glisse, tour @ base
            else:
                objet = os_[nom]
                objet.rotation_quaternion = base.inverted() @ tour @ base
                objet.location = base.inverted() @ glisse
            objet.keyframe_insert("rotation_quaternion", frame=i + 1)
            objet.keyframe_insert("location", frame=i + 1)

    # Déplacement et orientation du personnage entier : les ancres, filles du squelette, suivent.
    if gestes.get("avance") or gestes.get("cap"):
        squelette.rotation_mode = "XYZ"
        squelette.rotation_euler = (0, 0, math.radians(gestes.get("cap", 0)))
        tourne = squelette.rotation_euler.to_matrix()
        origine = squelette.location.copy()
        for i, (x, y) in enumerate(gestes.get("avance") or [(0, 0)] * len(gestes["poses"])):
            squelette.location = origine + tourne @ Vector((x, y, 0))
            squelette.keyframe_insert("location", frame=i + 1)
    if cibles:
        return poser_les_pieds(scene, squelette, cibles, repos, gestes)


def poser_les_pieds(scene, squelette, cibles, repos, gestes):
    """Une jambe trop courte pour sa cible laisserait le pied glisser : le bassin descend alors juste assez.
    Puis mesure le glissement réel des pieds en appui, dans l'unité du modèle."""
    os_ = squelette.pose.bones
    maillages = [m for o in scene.objects for m in o.modifiers if m.type == "ARMATURE"]
    for m in maillages:
        m.show_viewport = False  # seuls les os comptent ici : la peau ralentirait chaque image
    bassin = next(b for b in os_ if b.parent is None)
    vers_bassin = repos[bassin.name][0].inverted()
    jambes = [(nom, cible) for nom, cible in cibles.items() if nom.startswith("pied")]
    n = len(gestes["poses"])
    for i in range(n):
        scene.frame_set(i + 1)
        baisse = 0.0
        for nom, cible in jambes:
            haut, bas = os_[nom].parent.parent, os_[nom].parent
            longueur = (haut.bone.length + bas.bone.length) * 0.999
            ecart = haut.head - cible.location
            plat = math.hypot(ecart.x, ecart.y)
            if ecart.length > longueur and plat < longueur and ecart.z > 0:
                baisse = max(baisse, ecart.z - math.sqrt(longueur ** 2 - plat ** 2))
        if baisse:
            bassin.location = bassin.location + vers_bassin @ Vector((0, 0, -baisse))
            bassin.keyframe_insert("location", frame=i + 1)
    pire, depart = 0.0, {}
    for i in range(n):
        scene.frame_set(i + 1)
        appuis = gestes["appuis"][i]
        depart = {k: v for k, v in depart.items() if k in appuis}
        for nom in appuis:
            place = squelette.matrix_basis @ os_[nom].head
            pire = max(pire, (place - depart.setdefault(nom, place.copy())).length)
    for m in maillages:
        m.show_viewport = True
    scene.frame_set(1)
    return {"glissement": round(pire, 4), "parcours": round(math.hypot(*gestes["avance"][-1]), 3) if gestes.get("avance") else 0}


def points_animes(scene, objets, images):
    """Points du sujet à une douzaine d'instants : le cadrage contient tous les gestes."""
    points = []
    for image in sorted({1 + round(k * (images - 1) / 11) for k in range(12)}):
        scene.frame_set(image)
        graphe = bpy.context.evaluated_depsgraph_get()
        for o in objets:
            if o.type == "MESH":
                e = o.evaluated_get(graphe)
                points += [e.matrix_world @ v.co for v in list(e.data.vertices)[::max(1, len(e.data.vertices) // 300)]]
    scene.frame_set(1)
    return points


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
        if d.get("visage"):
            animer_visage(scene, d["visage"])
        if d.get("gestes"):
            pieds = animer_squelette(scene, d["gestes"])
            if pieds:
                print("rude-pieds:" + json.dumps(pieds), flush=True)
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
    if d.get("gestes"):
        points = points_animes(scene, sujet, images)
        if d["gestes"].get("avance") or d["gestes"].get("cap"):
            # Le cadre se centre sur le chemin parcouru, pas sur la place de départ.
            b, h = bornes(points)
            centre = (b + h) / 2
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
        if d.get("zone"):
            # Le sujet occupe la bande verticale demandée pendant tout le plan : distance, puis décentrement de l'objectif.
            debut, fin = d["zone"]
            poses = [(base(e["azimut"]), mathutils.Matrix.Rotation(e["lacet"], 3, "Z"), e) for e in etats[::max(1, images // 36)] + [etats[-1]]]
            echantillon = points[::max(1, len(points) // 900)]

            def etendue(loin):
                x, y = [], []
                for (avant, droite, dessus), tourne, e in poses:
                    for p in echantillon:
                        q = tourne @ Vector((p.x, p.y, p.z)) + Vector((0, 0, e["hauteur"])) - centre
                        z = q.dot(avant) + loin * e["recul"]
                        x.append(abs(q.dot(droite)) / (tx * z))
                        y.append(q.dot(dessus) / (ty * z))
                return max(x), min(y), max(y)

            proche, loin = rayon * 1.2, rayon * 200
            for _ in range(24):
                distance = (proche * loin) ** 0.5
                x, y0, y1 = etendue(distance)
                if x > marge or (y1 - y0) / 2 > fin - debut:
                    proche = distance
                else:
                    loin = distance
            distance = loin
            _, y0, y1 = etendue(distance)
            donnees.shift_y = ((y0 + y1) / 2 - (1 - debut - fin)) * ty / (2 * demi)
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
    moteur, echantillons = QUALITES[d.get("qualite") or "standard"]
    rendu.engine = moteur
    if moteur == "CYCLES":
        preferences = bpy.context.preferences.addons["cycles"].preferences
        preferences.compute_device_type = "METAL"
        preferences.get_devices()
        for appareil in preferences.devices:
            appareil.use = appareil.type == "METAL"
        scene.cycles.device = "GPU"
        scene.cycles.samples = echantillons
        scene.cycles.use_denoising = True
        scene.cycles.max_bounces = 6
        rendu.use_persistent_data = True
    else:
        scene.eevee.taa_render_samples = echantillons
        scene.eevee.use_shadows = True
        scene.eevee.shadow_ray_count = 2
        scene.eevee.shadow_step_count = 8
        # Reflets et occlusion ambiante : c'est elle qui assoit le sujet au sol.
        scene.eevee.use_raytracing = echantillons > 16
        scene.eevee.fast_gi_method = "GLOBAL_ILLUMINATION"
        scene.eevee.fast_gi_distance = rayon
    rendu.resolution_x, rendu.resolution_y, rendu.resolution_percentage = largeur, hauteur, 100
    rendu.film_transparent = d["transparent"]
    rendu.image_settings.file_format = "PNG"
    rendu.image_settings.color_mode = "RGBA" if d["transparent"] else "RGB"
    rendu.image_settings.color_depth = "8" if d["transparent"] else "16"  # le dégradé du décor est tramé à l'encodage
    rendu.image_settings.compression = 5
    # Garde les couleurs d'origine et adoucit seulement les hautes lumières.
    scene.view_settings.view_transform = "Khronos PBR Neutral"
    rendu.filepath = os.path.join(d["dossier"], "")
    bpy.app.handlers.render_write.append(lambda s, *_: dire(f"image {s.frame_current}/{images}"))
    if d.get("choix"):
        for rang, image in enumerate(d["choix"], 1):
            scene.frame_set(image)
            rendu.filepath = os.path.join(d["dossier"], f"{rang:04d}.png")
            bpy.ops.render.render(write_still=True)
        return
    dire(f"rendu de {images} images en {largeur}x{hauteur}")
    bpy.ops.render.render(animation=True)


main()

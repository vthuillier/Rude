"""Donne un squelette à un modèle .glb. Lancé par :
    blender -b --factory-startup --python-exit-code 1 --python blender/articuler.py -- <demande.json>

Demande : {glb, vues} rend quatre vues à plat dans le dossier « vues », pour placer les os ;
ou {glb, sortie, parties, squelette: {os: {nom: {de, a, parent?}}, membres: [{os: [noms], rayon}]}} écrit un .glb articulé.
Repère : z vers le haut, face vers -y, x vers la gauche du personnage ; sol à z = 0 si le modèle y est posé.
"""

import json
import math
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.kdtree import KDTree


def arbre(points):
    k = KDTree(len(points))
    for i, p in enumerate(points):
        k.insert(p, i)
    k.balance()
    return k


def importer(chemin):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=chemin)
    maillages = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not maillages:
        raise SystemExit("Le fichier .glb ne contient aucun maillage.")
    if any(o.type == "ARMATURE" for o in bpy.context.scene.objects):
        raise SystemExit("Ce modèle a déjà un squelette.")
    bpy.ops.object.select_all(action="DESELECT")
    for o in maillages:
        monde = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = monde
        o.select_set(True)
    bpy.context.view_layer.objects.active = maillages[0]
    if len(maillages) > 1:
        bpy.ops.object.join()
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return maillages[0]


def vues(objet, dossier):
    points = np.array([v.co for v in objet.data.vertices])
    bas, haut = points.min(axis=0), points.max(axis=0)
    centre = Vector((bas + haut) / 2)
    cote = float((haut - bas).max()) * 1.1
    s = bpy.context.scene
    s.render.engine = "BLENDER_WORKBENCH"
    s.display.shading.color_type = "TEXTURE"
    s.display.shading.show_cavity = True
    s.render.resolution_x = s.render.resolution_y = 1000
    camera = bpy.data.cameras.new("camera")
    camera.type, camera.ortho_scale = "ORTHO", cote
    c = bpy.data.objects.new("camera", camera)
    s.collection.objects.link(c)
    s.camera = c
    for nom, d in {"face": (0, -1, 0), "cote": (1, 0, 0)}.items():
        d = Vector(d)
        c.location = centre + d * cote * 3
        c.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        s.render.filepath = f"{dossier}/{nom}.png"
        bpy.ops.render.render(write_still=True)
    print("rude-resultat:" + json.dumps({"centre": list(centre), "cote": cote, "bas": bas.tolist(), "haut": haut.tolist()}))


def separer(bm, numeros, uv):
    """Décolle chaque membre le long de son sillon et referme les deux trous."""
    partie, bouchon = bm.faces.layers.int["partie"], bm.faces.layers.int["bouchon"]
    for numero in numeros:
        bord = [e for e in bm.edges if len(e.link_faces) == 2 and (e.link_faces[0][partie] == numero) != (e.link_faces[1][partie] == numero)]
        if not bord:
            continue
        # Le bord suit les triangles, en dents de scie : on le lisse avant de séparer.
        voisins = {}
        for e in bord:
            a, b = e.verts
            voisins.setdefault(a, []).append(b)
            voisins.setdefault(b, []).append(a)
        for _ in range(12):
            lisse = {v: (v.co + sum((x.co for x in l), Vector()) / len(l)) / 2 for v, l in voisins.items()}
            for v, co in lisse.items():
                v.co = co
        lieu = arbre([v.co.copy() for v in voisins])
        bmesh.ops.split_edges(bm, edges=bord)
        ouvertes = [e for e in bm.edges if len(e.link_faces) == 1 and all(lieu.find(v.co)[2] < 1e-6 for v in e.verts)]
        dedans = [f for f in bm.faces if f[partie] == numero]
        milieu = sum((f.calc_center_median() for f in dedans), Vector()) / len(dedans)
        for membre in (True, False):
            lot = {e for e in ouvertes if (e.link_faces[0][partie] == numero) == membre}
            while lot:
                e = lot.pop()
                teinte = e.link_faces[0].loops[0][uv].uv.copy()
                boucle = [e.verts[0], e.verts[1]]
                while suite := next((x for x in lot if boucle[-1] in x.verts), None):
                    lot.discard(suite)
                    v = suite.other_vert(boucle[-1])
                    if v is boucle[0]:
                        break
                    boucle.append(v)
                if len(boucle) < 3:
                    continue
                centre = sum((v.co for v in boucle), Vector()) / len(boucle)
                normale = Vector()
                for a, b in zip(boucle, boucle[1:] + boucle[:1]):
                    normale += (a.co - centre).cross(b.co - centre)
                normale.normalize()
                if normale.dot(milieu - centre) > 0:
                    normale.negate()  # du membre vers le corps
                taille = sum((v.co - centre).length for v in boucle) / len(boucle)
                # Le membre se referme en bosse vers le corps ; le corps, d'un léger galbe vers le membre.
                creux = normale * (0.45 * taille if membre else -0.05 * taille)
                # Couleur du bouchon : celle du bord la plus fréquente, le sillon lui-même étant souvent sombre.
                claire = max((l for v in boucle for f in v.link_faces for l in f.loops), key=lambda l: (l.vert.co - centre).length, default=None)
                teinte = claire[uv].uv.copy() if claire else teinte
                anneau, anneaux, faces = boucle, 8 if len(boucle) > 20 else 1, []
                for k in range(1, anneaux):
                    t = math.pi / 2 * k / anneaux
                    suivant = [bm.verts.new(centre + (v.co - centre) * math.cos(t) + creux * math.sin(t)) for v in boucle]
                    for i in range(len(boucle)):
                        j = (i + 1) % len(boucle)
                        faces.append(bm.faces.new((anneau[i], anneau[j], suivant[j], suivant[i])))
                    anneau = suivant
                fond = bm.verts.new(centre + creux)
                faces += [bm.faces.new((anneau[i], anneau[(i + 1) % len(boucle)], fond)) for i in range(len(boucle))]
                for f in faces:
                    f[partie], f[bouchon] = numero if membre else 0, 1
                    for l in f.loops:
                        l[uv].uv = teinte


def articuler(objet, d):
    os, membres = d["squelette"]["os"], d["squelette"].get("membres", [])
    maillage = objet.data
    normales = [Vector() for _ in maillage.vertices]
    for l in maillage.loops:
        normales[l.vertex_index] += l.normal
    origine = arbre([v.co.copy() for v in maillage.vertices])
    bm = bmesh.new()
    bm.from_mesh(maillage)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    partie = bm.faces.layers.int.new("partie")
    bm.faces.layers.int.new("bouchon")
    if membres:
        lu = np.load(d["parties"])
        centres = arbre(lu["centres"])
        for f in bm.faces:
            f[partie] = int(lu["partie"][centres.find(f.calc_center_median())[1]])
        separer(bm, range(1, len(membres) + 1), bm.loops.layers.uv.active or bm.loops.layers.uv.new("uv"))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(maillage)
    bm.free()
    if "custom_normal" in maillage.attributes:
        maillage.attributes.remove(maillage.attributes["custom_normal"])
    maillage.update()

    # Normales d'origine sur la surface d'origine, bien plus fines que ce maillage ; calculées sur les bouchons.
    bouchons = [x.value for x in maillage.attributes["bouchon"].data]
    douces = {}
    for p in maillage.polygons:
        if bouchons[p.index]:
            for i in p.vertices:
                douces[i] = douces.get(i, Vector()) + p.normal * p.area
    finales = [None] * len(maillage.loops)
    for p in maillage.polygons:
        for i in p.loop_indices:
            v = maillage.loops[i].vertex_index
            finales[i] = (douces[v] if bouchons[p.index] else normales[origine.find(maillage.vertices[v].co)[1]]).normalized()
    maillage.normals_split_custom_set(finales)
    appartenance = [0] * len(maillage.vertices)
    for p, x in zip(maillage.polygons, maillage.attributes["partie"].data):
        for i in p.vertices:
            appartenance[i] = x.value

    donnees = bpy.data.armatures.new("squelette")
    squelette = bpy.data.objects.new("squelette", donnees)
    bpy.context.scene.collection.objects.link(squelette)
    bpy.context.view_layer.objects.active = squelette
    bpy.ops.object.mode_set(mode="EDIT")
    for nom, x in os.items():
        b = donnees.edit_bones.new(nom)
        b.head, b.tail = x["de"], x["a"]
    for nom, x in os.items():
        if x.get("parent"):
            donnees.edit_bones[nom].parent = donnees.edit_bones[x["parent"]]
    bpy.ops.object.mode_set(mode="OBJECT")

    # Chaque partie n'écoute que ses os. L'influence d'un os baisse avec la distance, et passe de l'un à l'autre en douceur.
    points = np.array([v.co for v in maillage.vertices])
    appartenance = np.array(appartenance)
    detaches = {n for m in membres for n in m["os"]}
    poids = {nom: np.zeros(len(points)) for nom in os}
    for numero in range(len(membres) + 1):
        choix = appartenance == numero
        noms = membres[numero - 1]["os"] if numero else [n for n in os if n not in detaches]
        if not choix.any():
            continue
        parts = influence(points[choix], noms, os)
        for nom, w in zip(noms, parts.T):
            poids[nom][choix] = w
    for nom, w in poids.items():
        g = objet.vertex_groups.new(name=nom)
        for i in np.flatnonzero(w > 1e-3):
            g.add([int(i)], float(w[i]), "REPLACE")
    objet.parent = squelette
    objet.modifiers.new("squelette", "ARMATURE").object = squelette
    for nom in ("partie", "bouchon"):
        maillage.attributes.remove(maillage.attributes[nom])
    bpy.ops.export_scene.gltf(filepath=d["sortie"], export_format="GLB", export_skins=True, export_animations=False, export_yup=True)
    print("rude-resultat:" + json.dumps({"os": len(os), "sommets": len(points)}))


def influence(p, noms, os):
    """Descend l'arbre des os : à chaque articulation, un passage doux de part et d'autre du plan bissecteur."""
    w = np.zeros((len(p), len(noms)))
    rang = {n: i for i, n in enumerate(noms)}
    v = lambda n, c: np.array(os[n][c], float)

    def distance(n):
        a, b = v(n, "de"), v(n, "a")
        u = np.clip((p - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)[:, None]
        return np.linalg.norm(p - a - u * (b - a), axis=1)

    def etage(n):
        """L'os, et tous ceux qui en descendent."""
        return [n] + [y for x in noms if os[x].get("parent") == n for y in etage(x)]

    racines = [n for n in noms if os[n].get("parent") not in rang]
    if len(racines) != 1:
        raise SystemExit(f"Une partie doit avoir un seul os de départ : {', '.join(racines)}")
    w[:, rang[racines[0]]] = 1
    file = [racines[0]]
    while file:
        pere = file.pop(0)
        for fils in [n for n in noms if os[n].get("parent") == pere]:
            file.append(fils)
            a, b = v(fils, "de"), v(fils, "a")
            d = (b - a) / np.linalg.norm(b - a)
            dp = v(pere, "a") - v(pere, "de")
            dp /= np.linalg.norm(dp)
            aligne = d @ dp > 0.5 and np.linalg.norm(a - v(pere, "a")) < 0.02
            axe = (d + dp) / np.linalg.norm(d + dp) if aligne else d
            souple = os[fils].get("souplesse", 0.06)
            t = np.clip(((p - a) @ axe + souple) / (2 * souple), 0, 1)
            part = t * t * (3 - 2 * t)
            if not aligne:
                # Branche (jambe, queue, oreille) : seulement les points plus proches d'elle que du reste du corps.
                lignee = etage(fils)
                ecart = np.min([distance(n) for n in noms if n not in lignee], axis=0) - np.min([distance(n) for n in lignee], axis=0)
                if "zone" in os[fils]:
                    ecart = os[fils]["zone"] - np.min([distance(n) for n in lignee], axis=0)
                u = np.clip((ecart + souple) / (2 * souple), 0, 1)
                part = part * u * u * (3 - 2 * u)
            passe = w[:, rang[pere]] * part
            w[:, rang[fils]] = passe
            w[:, rang[pere]] -= passe
    return w


def main():
    with open(sys.argv[sys.argv.index("--") + 1], encoding="utf8") as f:
        d = json.load(f)
    objet = importer(d["glb"])
    if d.get("vues"):
        vues(objet, d["vues"])
    else:
        articuler(objet, d)


main()

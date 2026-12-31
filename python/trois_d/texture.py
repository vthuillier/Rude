"""Forme brute + image source -> modèle texturé (.glb). Usage : texture.py <demande.json>, une étape par appel :

  preparer : {"etape", "dossier", "image", "forme"}  nettoie, simplifie, déplie, retrouve la prise de vue.
  guide    : {"etape", "dossier", "vue", "sortie"}   image du modèle sous un nouvel angle : parties déjà connues en couleur,
                                                     le reste en gris. Sert de modèle à la retouche.
  ajouter  : {"etape", "dossier", "vue", "image", "detouree"?}  recale la vue peinte et l'ajoute.
  cuire    : {"etape", "dossier", "sortie", "taille"} fond toutes les vues dans une texture et écrit le .glb.

Principe : la couleur d'un point est la moyenne des vues qui le voient, pesée par leur angle ; l'image source l'emporte
partout où elle voit bien. Une vue générée est d'abord accordée (position et teinte) à ce qui est déjà connu.
"""

import io
import json
import os
import struct
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, binary_erosion, binary_fill_holes, binary_opening, distance_transform_edt, gaussian_filter, label, map_coordinates
from scipy.spatial import cKDTree

from trame import Camera, interpoler, lire_en, tramer

# Côté des vues en mémoire. Plus fin que les images (environ 1 Mpx) : chaque recalage les relit, et y perdrait en netteté.
COTE = 2048
# Les réglages en pixels sont donnés pour 1024 : on les multiplie par E.
E = COTE // 1024
# Couleur des zones à peindre : la plus éloignée de celles du sujet, pour que la retouche ne la prenne pas pour une matière.
ATTENTES = {"magenta": (1.0, 0.1, 0.9), "green": (0.1, 1.0, 0.2), "blue": (0.1, 0.25, 1.0)}


def dire(message):
    print(f"rude:{message}", file=sys.stderr, flush=True)


# --- Maillage -------------------------------------------------------------------------------------------------------

def morceaux(faces, n):
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    aretes = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]]])
    return connected_components(coo_matrix((np.ones(len(aretes)), aretes.T), shape=(n, n)), directed=False)[1]


def recoller(sommets, faces):
    """Jette les poussières et rapproche du corps chaque morceau qui flotte à côté, jusqu'au contact."""
    marques = morceaux(faces, len(sommets))
    tailles = np.bincount(marques)
    corps = tailles.argmax()
    garder = tailles >= max(0.0004 * len(sommets), 50)
    recolles = 0
    arbre = cKDTree(sommets[marques == corps])
    for m in np.flatnonzero(garder):
        if m == corps:
            continue
        ici = marques == m
        ecarts, proches = arbre.query(sommets[ici])
        i = ecarts.argmin()
        etendue = np.ptp(sommets[ici], axis=0).max()
        if ecarts[i] > 0.006:
            vers = arbre.data[proches[i]] - sommets[ici][i]
            sommets[ici] += vers * (1 + 0.18 * etendue / ecarts[i])
            recolles += 1
    bonnes = garder[marques[faces[:, 0]]]
    utilises, inverse = np.unique(faces[bonnes], return_inverse=True)
    return sommets[utilises], inverse.reshape(-1, 3), int((~garder).sum()), recolles


def normales_de(sommets, faces):
    a, b, c = (sommets[faces[:, i]] for i in range(3))
    n = np.cross(b - a, c - a)
    total = np.stack([np.bincount(faces.ravel(), np.repeat(n[:, k], 3), len(sommets)) for k in range(3)], -1)
    return (total / (np.linalg.norm(total, axis=1, keepdims=True) + 1e-20)).astype(np.float32)


def lisser(sommets, faces, tours=8):
    """Lissage bilatéral des normales puis des sommets : gomme les vaguelettes de la grille, garde les arêtes."""
    from scipy.sparse import coo_matrix

    a, b, c = (faces[:, i] for i in range(3))
    # Faces voisines par une arête.
    aretes = np.sort(np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]]), axis=1)
    cle = aretes[:, 0].astype(np.int64) * len(sommets) + aretes[:, 1]
    ordre = np.argsort(cle, kind="stable")
    pareil = np.flatnonzero(cle[ordre][1:] == cle[ordre][:-1])
    f1, f2 = ordre[pareil] % len(faces), ordre[pareil + 1] % len(faces)
    n = np.cross(sommets[b] - sommets[a], sommets[c] - sommets[a])
    aire = np.linalg.norm(n, axis=1)
    n /= aire[:, None] + 1e-20
    for _ in range(tours):
        poids = np.exp(-((1 - (n[f1] * n[f2]).sum(1)) / 0.06) ** 2)
        w = coo_matrix((np.concatenate([poids * aire[f2], poids * aire[f1]]), (np.concatenate([f1, f2]), np.concatenate([f2, f1]))), shape=(len(faces),) * 2).tocsr()
        n = n * aire[:, None] + w @ n
        n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-20
    v = sommets.astype(np.float64).copy()
    compte = np.bincount(faces.ravel(), minlength=len(v))[:, None]
    for _ in range(tours):
        milieu = v[faces].mean(1)
        bouge = np.zeros_like(v)
        for k in range(3):
            s = faces[:, k]
            d = n * ((milieu - v[s]) * n).sum(1, keepdims=True)
            for j in range(3):
                bouge[:, j] += np.bincount(s, d[:, j], len(v))
        v += bouge / np.maximum(compte, 1)
    return v.astype(np.float32)


# --- Vues -----------------------------------------------------------------------------------------------------------

class Modele:
    def __init__(self, dossier):
        self.dossier, self.lues = dossier, {}
        with np.load(os.path.join(dossier, "modele.npz")) as d:
            self.sommets, self.normales, self.faces = d["sommets"], d["normales"], d["faces"]
            self.uv, self.origine, self.faces_uv = d["uv"], d["origine"], d["faces_uv"]
        with open(os.path.join(dossier, "vues.json"), encoding="utf8") as f:
            self.vues = json.load(f)

    def enregistrer(self):
        with open(os.path.join(self.dossier, "vues.json"), "w", encoding="utf8") as f:
            json.dump(self.vues, f, indent=1)

    def camera(self, vue, taille=COTE):
        return Camera(**self.vues[vue]["camera"], taille=taille)

    def trame(self, camera):
        triangle, bary, profondeur = tramer(camera.projeter(self.sommets), self.faces, camera.taille, camera.taille)
        return triangle >= 0, interpoler(self.sommets, self.faces, triangle, bary), interpoler(self.normales, self.faces, triangle, bary), profondeur

    def charger(self, vue):
        """Image, profondeur et confiance (faible près des bords) d'une vue déjà acceptée. Gardées en mémoire."""
        if vue not in self.lues:
            self.lues[vue] = self.lire(vue)
        return self.lues[vue]

    def lire(self, vue):
        camera = self.camera(vue)
        masque, _, normales, profondeur = self.trame(camera)
        with np.load(os.path.join(self.dossier, f"vue-{vue}.npz")) as d:
            image = d["image"].astype(np.float32)
            oublis = d["oublis"] if "oublis" in d else None
        # Une marche de profondeur (cassure, pas simple pente) est un bord : la couleur y vient souvent de l'objet voisin.
        z = np.where(masque, profondeur, -9)
        marche = np.zeros_like(masque)
        for axe in (0, 1):
            marche |= np.abs(np.roll(z, 1, axe) - 2 * z + np.roll(z, -1, axe)) > 0.009
        bord = np.clip((distance_transform_edt(masque & ~marche) / E - 1.5) / 8, 0, 1).astype(np.float32)
        if oublis is not None:
            bord[oublis] = -0.02  # annule le poids : ces pixels ne sont pas peints
        return camera, image, np.where(masque, profondeur, -9).astype(np.float32), bord

    def couleurs(self, points, normales, vues=None):
        """Couleur, poids total et netteté (0 à 1 : la meilleure vue, sans priorité) de points du modèle."""
        nettete = np.zeros(len(points), np.float32)
        somme, total = np.zeros((len(points), 3), np.float32), np.zeros(len(points), np.float32)
        for vue in vues if vues is not None else [v for v, d in self.vues.items() if d["prete"]]:
            camera, image, profondeur, bord = self.charger(vue)
            p = camera.projeter(points)
            cos = (normales * camera.vers_camera(points)).sum(1)
            x, y = p[:, 0], p[:, 1]
            dans = (cos > 0.1) & (x > 1) & (y > 1) & (x < COTE - 1) & (y < COTE - 1)
            i = np.flatnonzero(dans)
            xi, yi = x[i], y[i]
            # Le point le plus proche parmi les pixels voisins doit être lui-même, à une tolérance près.
            colonne, ligne = xi.astype(int), yi.astype(int)
            devant = np.max([profondeur[np.clip(ligne + a, 0, COTE - 1), np.clip(colonne + b, 0, COTE - 1)] for a in (0, 1) for b in (0, 1)], 0)
            visible = p[i, 2] > devant - 0.006 - 0.012 * (1 - cos[i])
            i, xi, yi = i[visible], xi[visible], yi[visible]
            angle = np.clip((cos[i] - 0.15) / 0.65, 0, 1)
            poids = angle ** 3 * np.maximum(0.02 + lire_en(bord, xi, yi), 0)
            nettete[i] = np.maximum(nettete[i], poids)
            poids = poids * self.vues[vue]["priorite"]
            poids = poids ** 1.5  # franc : une moyenne molle dédouble les détails
            somme[i] += lire_en(image, xi, yi) * poids[:, None]
            total[i] += poids
        return somme / np.maximum(total, 1e-12)[:, None], total, nettete


def etendre(image, masque):
    """Prolonge les couleurs du sujet hors de son masque : aucun liseré de fond ne passe dans la texture."""
    proche = distance_transform_edt(~masque, return_distances=False, return_indices=True)
    return image[tuple(proche)]


def reduire(image):
    """Moyenne par blocs E x E : l'image en 1024."""
    c = COTE // E
    return image.reshape(c, E, c, E, *image.shape[2:]).mean((1, 3), dtype=np.float32)


def agrandir(image):
    """De 1024 à COTE, en douceur (corrections et décalages, jamais les couleurs)."""
    y, x = ((np.mgrid[:COTE, :COTE].astype(np.float32) + 0.5) / E - 0.5)
    lu = [map_coordinates(c, [y, x], order=1, mode="nearest") for c in np.moveaxis(np.atleast_3d(image), -1, 0)]
    return np.stack(lu, -1).reshape(COTE, COTE, *image.shape[2:])


def relire(image, ou):
    """Image lue à d'autres positions, en cubique : la lecture linéaire l'adoucit à chaque passage."""
    return np.stack([map_coordinates(image[..., k], ou, order=3, mode="nearest") for k in range(3)], -1).clip(0, 1)


def contour_du_modele(normales, masque, camera):
    from pose import contours

    n, petit = reduire(normales) @ camera.rotation.T, reduire(masque) > 0.5
    return sum(contours(n[..., i].astype(np.float32), petit) for i in range(3)) / 3


def recaler(image, alpha, reference, masque, force=1.0):
    """Glisse l'image de quelques pixels pour que silhouette et contours tombent sur ceux du modèle."""
    from pose import contours
    from skimage.registration import optical_flow_tvl1

    reduit = 2
    def signature(gris, m):
        # Distance au bord (guide loin des contours) + contours internes.
        d = np.clip(distance_transform_edt(m) - distance_transform_edt(~m), -24, 24) / 24
        return (0.7 * d + 0.5 * gris)[::reduit, ::reduit].astype(np.float32)

    petit, vu = reduire(masque) > 0.5, reduire(alpha) > 0.5
    a = signature(reference, petit)
    b = signature(contours(reduire(image.mean(-1)) * vu, vu), vu)
    v, u = optical_flow_tvl1(a, b, attachment=8, tightness=0.45, num_warp=8)
    u, v = (gaussian_filter(np.kron(c, np.ones((reduit, reduit))), 9).astype(np.float32) * reduit * force for c in (u, v))
    norme = np.hypot(u, v)
    frein = np.minimum(1, 22 / np.maximum(norme, 1e-6))
    y, x = np.mgrid[:COTE, :COTE].astype(np.float32)
    ou = [y + agrandir(v * frein) * E, x + agrandir(u * frein) * E]
    plein = etendre(image, binary_erosion(alpha, iterations=3 * E))
    return relire(plein, ou), float(np.percentile(norme[petit], 90))


def boite(masque):
    lignes, colonnes = np.nonzero(masque)
    return colonnes.min(), colonnes.max() + 1, lignes.min(), lignes.max() + 1


def accorder(image, connue, confiance, masque):
    """Corrige la teinte d'une vue générée, en douceur, d'après les parties déjà connues."""
    entiere, sur = image, masque & (confiance > 0.02)
    # La teinte varie lentement : elle se mesure en 1024, sur les seuls pixels connus.
    part_sure = reduire(sur)
    compte = np.maximum(part_sure, 1e-6)[..., None]
    image, connue, confiance = reduire(image * sur[..., None]) / compte, reduire(connue * sur[..., None]) / compte, reduire(confiance * sur) / compte[..., 0]
    sur = part_sure > 0.5
    if sur.sum() < 400:
        return entiere
    rapport = np.log((connue + 0.04) / (image + 0.04)).clip(-0.7, 0.7)
    poids = np.where(sur, np.minimum(confiance, 0.3), 0)
    # Les pixels très différents sont un détail déplacé, pas une dérive de teinte.
    poids = poids * np.exp(-(np.abs(rapport).max(-1) / 0.35) ** 2)
    correction = np.zeros_like(image)
    reste = np.ones(sur.shape + (1,), np.float32)
    moyenne = (rapport * poids[..., None]).sum((0, 1)) / max(poids.sum(), 1e-6)
    for sigma in (14, 40, 110):
        fond = gaussian_filter(poids, sigma)[..., None]
        local = np.stack([gaussian_filter(rapport[..., k] * poids, sigma) for k in range(3)], -1) / np.maximum(fond, 1e-6)
        part = np.clip(fond / 0.04, 0, 1) * reste
        correction += local * part
        reste = reste - part
    correction += moyenne * reste
    return np.clip((entiere + 0.04) * np.exp(agrandir(correction)) - 0.04, 0, 1)


# --- Étapes ---------------------------------------------------------------------------------------------------------

def carre(chemin, marge=0.1):
    image = Image.open(chemin).convert("RGBA")
    boite = image.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
    if boite is None:
        raise SystemExit("Image entièrement transparente : aucun sujet.")
    sujet = image.crop(boite)
    cote = round(max(sujet.size) * (1 + 2 * marge))
    toile = Image.new("RGBA", (cote, cote), (255, 255, 255, 0))
    toile.paste(sujet, ((cote - sujet.width) // 2, (cote - sujet.height) // 2))
    return toile


def preparer(d):
    import fast_simplification
    import xatlas
    from pose import COTE as PETIT, chercher

    with np.load(d["forme"]) as f:
        sommets, faces = f["sommets"], f["faces"]
    sommets, faces, jetes, recolles = recoller(sommets.copy(), faces)
    dire(f"nettoyage : {jetes} poussières retirées, {recolles} morceaux recollés")
    sommets = lisser(sommets, faces)
    sommets, faces = fast_simplification.simplify(sommets, faces, target_count=d.get("faces", 160000))
    bas, haut = sommets.min(0), sommets.max(0)
    sommets = sommets - (bas + haut) / 2
    sommets = (sommets / np.linalg.norm(sommets, axis=1).max()).astype(np.float32)
    faces = faces.astype(np.int64)
    normales = normales_de(sommets, faces)

    dire("recherche de la prise de vue")
    legers, faces_legeres = fast_simplification.simplify(sommets, faces, target_count=20000)
    source = np.asarray(carre(d["image"]).resize((PETIT, PETIT), Image.LANCZOS), np.float32) / 255
    camera, scores = chercher(legers, normales_de(legers, faces_legeres), faces_legeres, source[..., 3], source[..., :3].mean(-1))
    dire(f"prise de vue : azimut {camera['azimut']:.0f}°, élévation {camera['elevation']:.0f}°, recouvrement {scores['recouvrement']:.0%}")

    dire("dépliage")
    atlas = xatlas.Atlas()
    atlas.add_mesh(sommets, faces.astype(np.uint32), normales)
    decoupe = xatlas.ChartOptions()
    decoupe.max_iterations = 1
    rangement = xatlas.PackOptions()
    rangement.padding, rangement.resolution, rangement.bilinear = 6, 4096, True
    atlas.generate(decoupe, rangement)
    origine, faces_uv, uv = atlas[0]
    np.savez(os.path.join(d["dossier"], "modele.npz"), sommets=sommets, normales=normales, faces=faces, uv=uv, origine=origine, faces_uv=faces_uv.astype(np.int64))

    m = Modele.__new__(Modele)
    m.dossier, m.sommets, m.normales, m.faces = d["dossier"], sommets, normales, faces
    m.vues = {"source": {"camera": camera, "priorite": 4.0, "prete": True}}
    c = m.camera("source")
    masque, _, n, _ = m.trame(c)
    image = np.asarray(carre(d["image"]).resize((COTE, COTE), Image.LANCZOS), np.float32) / 255
    recalee, ecart = recaler(image[..., :3], image[..., 3] > 0.6, contour_du_modele(n, masque, c), masque)
    np.savez(os.path.join(d["dossier"], "vue-source.npz"), image=recalee.astype(np.float16))
    # Les autres vues tournent autour du sujet à partir de l'angle de la source.
    a = camera["azimut"]
    demi = np.abs(np.concatenate([Camera(a + t, 0, champ=18).projeter(sommets)[:, :2] - COTE / 2 for t in (0, 60, 120)])).max() / (COTE / 2)
    for nom, azimut, elevation, priorite in [("droite", a + 62, 8, 1.4), ("gauche", a - 62, 8, 1.4), ("dos", a + 180, 8, 1.0), ("dessus", a, 72, 0.5)]:
        m.vues[nom] = {"camera": {"azimut": azimut, "elevation": elevation, "champ": 18.0, "echelle": 0.88 / demi}, "priorite": priorite, "prete": False}
    m.enregistrer()
    return {"sommets": len(sommets), "faces": len(faces), "recolles": recolles, "camera": {k: round(v, 3) for k, v in camera.items()}, **scores, "recalage": round(ecart, 1)}


def ombrage(normales, camera):
    """Relief gris, éclairé de face : la retouche y lit la forme."""
    n = normales @ camera.rotation.T
    n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-9
    return 0.4 + 0.6 * np.clip(n @ np.array([-0.3, 0.45, 0.84]), 0, 1)


def couleur_attente(m):
    with np.load(os.path.join(m.dossier, "vue-source.npz")) as d:
        image = d["image"].astype(np.float32)
    masque = m.trame(m.camera("source"))[0]
    pixels = image[masque][::37]
    teinte = lambda c: (c - c.mean(-1, keepdims=True))
    ecart = {nom: np.percentile(np.linalg.norm(teinte(pixels) - teinte(np.array(c, np.float32)), axis=1), 2) for nom, c in ATTENTES.items()}
    # Fond : le gris le plus éloigné des clartés du sujet, pour retrouver sa silhouette ensuite.
    gris = pixels.mean(-1)[np.ptp(pixels, axis=1) < 0.15]
    fond = max((0.93, 0.55, 0.3), key=lambda f: -(np.abs(gris - f) < 0.12).mean()) if len(gris) else 0.93
    return max(ecart, key=ecart.get), fond


def pas_peint(image, attente, masque):
    """Pixels qui ont gardé la couleur d'attente : la retouche les a oubliés. Marge comprise, le bord étant mélangé."""
    teinte = lambda c: c - c.mean(-1, keepdims=True)
    a, t = teinte(np.array(attente, np.float32)), teinte(image)
    force = t @ (a / np.linalg.norm(a))
    oubli = masque & (force > 0.12) & (force > 0.85 * np.linalg.norm(t, axis=-1))
    return binary_dilation(oubli, iterations=6 * E) & masque


def guide(d):
    m = Modele(d["dossier"])
    c = m.camera(d["vue"])
    masque, points, normales, _ = m.trame(c)
    points, normales = points[masque], normales[masque]
    couleur, _, nettete = m.couleurs(points, normales)
    connus = nettete > 0.03
    # Un trou de quelques pixels se comble avec la couleur voisine ; le reste est à peindre.
    if connus.any() and not connus.all():
        arbre = cKDTree(np.concatenate([points[connus], 0.03 * normales[connus]], 1))
        trous = np.flatnonzero(~connus)
        ecart, i = arbre.query(np.concatenate([points[trous], 0.03 * normales[trous]], 1), k=6, workers=-1)
        proches = ecart[:, 0] < 0.007
        couleur[trous[proches]] = couleur[np.flatnonzero(connus)[i[proches]]].mean(1)
        connus[trous[proches]] = True
    nom, fond = couleur_attente(m)
    attente = np.array(ATTENTES[nom], np.float32) * ombrage(normales, c)[:, None]
    image = np.full((COTE, COTE, 3), fond, np.float32)
    image[masque] = np.where(connus[:, None], couleur, attente)
    Image.fromarray((reduire(image) * 255 + 0.5).clip(0, 255).astype(np.uint8)).save(d["sortie"])
    return {"connu": round(float(connus.mean()), 3), "couleur": nom}


def caler(image, alpha, masque):
    """La retouche recentre parfois le sujet, ou ajoute un détail qui dépasse : on cherche l'échelle et le décalage
    qui superposent le mieux les deux silhouettes, plutôt que de faire coïncider leurs boîtes."""
    from scipy.optimize import minimize

    alpha = binary_opening(alpha, iterations=2 * E)
    marques, n = label(alpha)
    if not n:
        return 0.0, image, alpha
    alpha = marques == np.bincount(marques.ravel())[1:].argmax() + 1
    pas = 4 * E
    petit, cible = gaussian_filter(alpha.astype(np.float32), 2 * E)[::pas, ::pas], masque[::pas, ::pas]
    lignes, colonnes = np.mgrid[:COTE, :COTE].astype(np.float32)
    milieu = COTE / 2

    def position(x, y, r):
        return [(y - milieu) * r[1] + milieu + r[3] * 100 * E, (x - milieu) * r[0] + milieu + r[2] * 100 * E]

    def ecart(r):
        ici = position(colonnes[::pas, ::pas], lignes[::pas, ::pas], r)
        vu = map_coordinates(petit, [ici[0] / pas, ici[1] / pas], order=1) > 0.5
        return 1 - (vu & cible).sum() / max((vu | cible).sum(), 1)

    (x0, x1, y0, y1), (u0, u1, v0, v1) = boite(masque), boite(alpha)
    ex, ey = (u1 - u0) / (x1 - x0), (v1 - v0) / (y1 - y0)
    departs = [[1, 1, 0, 0]] + [[a, b, ((u0 + u1) / 2 - milieu - ((x0 + x1) / 2 - milieu) * a) / (100 * E), ((v0 + v1) / 2 - milieu - ((y0 + y1) / 2 - milieu) * b) / (100 * E)]
                                for a, b in ((ex, ey), (ey, ey), (ex, ex))]
    simplexe = lambda r: np.array([r] + [np.array(r) + np.eye(4)[i] * [0.05, 0.05, 0.3, 0.3][i] for i in range(4)])
    r = min((minimize(ecart, d, method="Nelder-Mead", options={"maxfev": 160, "initial_simplex": simplexe(d)}) for d in departs), key=lambda r: r.fun).x
    ou = position(colonnes, lignes, r)
    image = relire(image, ou)
    alpha = map_coordinates(alpha.astype(np.float32), ou, order=1) > 0.5
    return float((alpha & masque).sum() / max((alpha | masque).sum(), 1)), image, alpha


def ajouter(d):
    m = Modele(d["dossier"])
    c = m.camera(d["vue"])
    masque, points, normales, _ = m.trame(c)
    image = np.asarray(Image.open(d["image"]).convert("RGB").resize((COTE, COTE), Image.LANCZOS), np.float32) / 255
    # Deux façons de retrouver la silhouette : écart au fond (net, mais une ombre peinte le trompe) et détourage fourni.
    fond = np.median(np.concatenate([image[:12].reshape(-1, 3), image[:, :12].reshape(-1, 3), image[:, -12:].reshape(-1, 3)]), 0)
    essais = [binary_fill_holes(np.abs(image - fond).max(-1) > seuil) for seuil in (0.05, 0.12)]
    if d.get("detouree"):
        essais.append(np.asarray(Image.open(d["detouree"]).convert("RGBA").resize((COTE, COTE), Image.LANCZOS))[..., 3] > 150)
    resultats = [caler(image, alpha, masque) for alpha in essais]
    recouvrement, image, alpha = max(resultats, key=lambda r: r[0])
    if recouvrement < 0.92:
        dire(f"vue {d['vue']} écartée : la retouche a changé la silhouette ({recouvrement:.0%})")
        return {"acceptee": False, "recouvrement": round(recouvrement, 3)}
    alpha &= binary_dilation(masque, iterations=12 * E)  # un détail ajouté hors du modèle ne doit pas tirer le recalage
    recalee, ecart = recaler(image, alpha, contour_du_modele(normales, masque, c), masque)
    autres = [v for v, x in m.vues.items() if x["prete"] and v != d["vue"]]
    couleur, _, confiance = m.couleurs(points[masque], normales[masque], autres)
    connue, sure = np.zeros_like(image), np.zeros((COTE, COTE), np.float32)
    connue[masque], sure[masque] = couleur, confiance
    recalee = accorder(recalee, connue, sure, masque)
    oublis = pas_peint(recalee, ATTENTES[couleur_attente(m)[0]], masque)
    manque = float(oublis.sum() / masque.sum())
    # Une retouche qui a tourné le sujet ou changé un détail se voit là où la couleur est déjà connue.
    ecarts = gaussian_filter(np.abs(recalee - connue).max(-1), 2 * E)[sure > 0.2]
    infidele = float((ecarts > 0.18).mean()) if len(ecarts) > 0.12 * masque.sum() else 0.0
    infidele += manque
    precedent = m.vues[d["vue"]].get("infidele")
    if precedent is not None and infidele >= precedent:
        return {"acceptee": False, "recouvrement": round(recouvrement, 3), "infidele": round(infidele, 3)}
    m.vues[d["vue"]]["infidele"] = infidele
    np.savez(os.path.join(d["dossier"], f"vue-{d['vue']}.npz"), image=recalee.astype(np.float16), oublis=oublis)
    m.vues[d["vue"]]["prete"] = True
    m.enregistrer()
    # Au-delà du seuil, la vue sert en attendant mieux : l'appelant réessaie avec une autre graine.
    return {"acceptee": infidele < 0.1, "recouvrement": round(recouvrement, 3), "infidele": round(infidele, 3), "pasPeint": round(manque, 3), "recalage": round(ecart, 1)}


def cuire(d):
    m = Modele(d["dossier"])
    taille = d.get("taille", 4096)
    dire(f"texture {taille}")
    uv = m.uv.copy()
    plan = np.concatenate([uv * taille, np.zeros((len(uv), 1))], 1)
    triangle, bary, _ = tramer(plan, m.faces_uv, taille, taille)
    masque = triangle >= 0
    points = interpoler(m.sommets[m.origine], m.faces_uv, triangle, bary)[masque]
    normales = interpoler(m.normales[m.origine], m.faces_uv, triangle, bary)[masque]
    del triangle, bary
    normales /= np.linalg.norm(normales, axis=1, keepdims=True) + 1e-9
    couleur, confiance = np.zeros_like(points), np.zeros(len(points), np.float32)
    for i in range(0, len(points), 2_000_000):
        couleur[i:i + 2_000_000], confiance[i:i + 2_000_000], _ = m.couleurs(points[i:i + 2_000_000], normales[i:i + 2_000_000])
    vus = confiance > 1e-4
    caches = np.flatnonzero(~vus)
    if len(caches) and vus.any():
        # Jamais vu (dessous, plis) : couleur des points connus les plus proches et de même orientation.
        connus = np.flatnonzero(vus)[::max(1, int(vus.sum()) // 400_000)]
        arbre = cKDTree(np.concatenate([points[connus], 0.08 * normales[connus]], 1))
        ecart, i = arbre.query(np.concatenate([points[caches], 0.08 * normales[caches]], 1), k=8, workers=-1)
        w = 1 / (ecart + 0.003) ** 2
        couleur[caches] = (couleur[connus[i]] * w[..., None]).sum(1) / w.sum(1, keepdims=True)
    texture = np.zeros((taille, taille, 3), np.float32)
    texture[masque] = couleur
    texture = etendre(texture, masque)
    ecrire_glb(d["sortie"], m, Image.fromarray((texture * 255 + 0.5).clip(0, 255).astype(np.uint8)))
    return {"vues": [v for v, x in m.vues.items() if x["prete"]], "jamaisVu": round(len(caches) / len(points), 3), "texture": taille}


def ecrire_glb(chemin, m, texture):
    """GLB : une matière mate-satinée, une texture JPEG haute qualité. Plus grande dimension 2, posé sur y = 0."""
    p = m.sommets[m.origine]
    bas, haut = p.min(0), p.max(0)
    p = ((p - [(bas[0] + haut[0]) / 2, bas[1], (bas[2] + haut[2]) / 2]) * (2 / (haut - bas).max())).astype(np.float32)
    tampon = io.BytesIO()
    texture.save(tampon, "JPEG", quality=94, subsampling=0)
    blocs = [p.tobytes(), m.normales[m.origine].astype(np.float32).tobytes(), m.uv.astype(np.float32).tobytes(), m.faces_uv.astype(np.uint32).tobytes(), tampon.getvalue()]
    blocs = [b + b"\0" * (-len(b) % 4) for b in blocs]
    vues, decalage = [], 0
    for bloc, cible in zip(blocs, [34962, 34962, 34962, 34963, None]):
        vues.append({"buffer": 0, "byteOffset": decalage, "byteLength": len(bloc), **({"target": cible} if cible else {})})
        decalage += len(bloc)
    n = len(p)
    gltf = {
        "asset": {"version": "2.0", "generator": "Rude / TripoSG"}, "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "modele"}],
        "meshes": [{"name": "modele", "primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2}, "indices": 3, "material": 0}]}],
        "materials": [{"name": "texture", "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0, "roughnessFactor": 0.5}}],
        "textures": [{"source": 0, "sampler": 0}], "samplers": [{"magFilter": 9729, "minFilter": 9987}],
        "images": [{"bufferView": 4, "mimeType": "image/jpeg"}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": n, "type": "VEC3", "min": p.min(0).tolist(), "max": p.max(0).tolist()},
            {"bufferView": 1, "componentType": 5126, "count": n, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": n, "type": "VEC2"},
            {"bufferView": 3, "componentType": 5125, "count": m.faces_uv.size, "type": "SCALAR"},
        ],
        "bufferViews": vues, "buffers": [{"byteLength": decalage}],
    }
    texte = json.dumps(gltf, separators=(",", ":")).encode()
    texte += b" " * (-len(texte) % 4)
    with open(chemin, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(texte) + 8 + decalage))
        f.write(struct.pack("<II", len(texte), 0x4E4F534A) + texte)
        f.write(struct.pack("<II", decalage, 0x004E4942) + b"".join(blocs))


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf8") as fichier:
        demande = json.load(fichier)
    print(json.dumps({"preparer": preparer, "guide": guide, "ajouter": ajouter, "cuire": cuire}[demande["etape"]](demande)))

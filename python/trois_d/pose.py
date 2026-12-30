"""Retrouve d'où l'image source a été prise : la caméra dont la silhouette et les contours du modèle collent à l'image."""

import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter, sobel
from scipy.optimize import minimize

from trame import Camera, interpoler, tramer

COTE = 256


def contours(gris, masque):
    """Force des contours internes, entre 0 et 1, adoucie pour tolérer un petit décalage."""
    g = gaussian_filter(gris, 1.0)
    force = np.hypot(sobel(g, 0), sobel(g, 1))
    interieur = distance_transform_edt(masque) > 3
    force = np.where(interieur, force, 0)
    force = np.minimum(force / (np.percentile(force[interieur], 95) + 1e-6), 1) if interieur.any() else force
    return gaussian_filter(force, 1.5)


def rendre(camera, points, normales, faces):
    triangle, bary, profondeur = tramer(camera.projeter(points), faces, COTE, COTE)
    masque = triangle >= 0
    n = interpoler(normales, faces, triangle, bary) @ camera.rotation.T
    return masque, n


def ressemblance(masque, n, cible_masque, cible_contours):
    union = (masque | cible_masque).sum()
    iou = (masque & cible_masque).sum() / max(union, 1)
    a = sum(contours(n[..., i], masque) for i in range(3)) / 3
    commun = masque & cible_masque
    if commun.sum() < 50:
        return iou, 0.0
    x, y = a[commun] - a[commun].mean(), cible_contours[commun] - cible_contours[commun].mean()
    return iou, float((x * y).sum() / (np.linalg.norm(x) * np.linalg.norm(y) + 1e-9))


def cadrer(camera, points, boite):
    """Échelle et décalage qui donnent au modèle la même boîte que le sujet de l'image."""
    p = camera.projeter(points)[:, :2]
    bas, haut = p.min(0), p.max(0)
    x0, y0, x1, y1 = boite
    f = ((x1 - x0) / (haut[0] - bas[0]) * (y1 - y0) / (haut[1] - bas[1])) ** 0.5
    centre = ((bas + haut) / 2 - COTE / 2) * f
    camera.echelle *= f
    camera.dx = ((x0 + x1) / 2 - COTE / 2 - centre[0]) / (COTE / 2)
    camera.dy = -((y0 + y1) / 2 - COTE / 2 - centre[1]) / (COTE / 2)
    return camera


def chercher(points, normales, faces, alpha, gris):
    """alpha, gris : image source carrée COTE x COTE. Rend les réglages de la caméra et les scores."""
    cible = alpha > 0.5
    lignes, colonnes = np.nonzero(cible)
    boite = colonnes.min(), lignes.min(), colonnes.max() + 1, lignes.max() + 1
    cible_contours = contours(gris * cible, cible)

    def note(x, details=False):
        c = Camera(x[0], x[1], x[2], x[3], x[4], x[5], x[6], COTE)
        iou, accord = ressemblance(*rendre(c, points, normales, faces), cible, cible_contours)
        # La silhouette commande ; les contours internes départagent la gauche de la droite et la face du dos.
        total = iou + 0.35 * accord
        return (total, iou, accord) if details else -total

    def depart(azimut, elevation, champ):
        c = cadrer(Camera(azimut, elevation, champ=champ, taille=COTE), points, boite)
        return [azimut, elevation, 0.0, champ, c.echelle, c.dx, c.dy]

    essais = [depart(a, e, 25.0) for a in range(-180, 180, 10) for e in (0, 15, 30)]
    # Le modèle est reconstruit face à +z : à score voisin, une vue de face est bien plus probable qu'une vue de dos.
    essais.sort(key=lambda x: note(x) + 0.0006 * abs(x[0]))
    meilleurs = []
    for x in essais[:5]:
        pas = np.array([6, 6, 2, 8, 0.05 * x[4], 0.03, 0.03])
        r = minimize(note, x, method="Nelder-Mead", options={"maxfev": 260, "initial_simplex": np.array([x] + [np.array(x) + np.eye(7)[i] * pas for i in range(7)])},
                     bounds=[(-200, 200), (-40, 80), (-15, 15), (4, 60), (0.1, 5), (-1, 1), (-1, 1)])
        meilleurs.append((r.fun + 0.0006 * abs(r.x[0]), list(r.x)))
    x = min(meilleurs)[1]
    total, iou, accord = note(x, True)
    cles = ("azimut", "elevation", "roulis", "champ", "echelle", "dx", "dy")
    return dict(zip(cles, map(float, x))), {"recouvrement": round(float(iou), 4), "contours": round(accord, 3)}

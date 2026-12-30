"""Petit moteur de trame (numpy) : quel triangle couvre quel pixel, avec tampon de profondeur.
Sert à chercher la pose, à voir ce que chaque prise de vue cache, et à remplir la texture. Repère : x à droite,
y en haut, z vers la caméra (celui de glTF) ; les images ont leur ligne 0 en haut.
"""

import numpy as np


def tramer(points, faces, largeur, hauteur):
    """points : (n, 3) en pixels (x, y) et profondeur (plus grand = plus proche).
    Rend, pour chaque pixel, le numéro du triangle visible (-1 si aucun) et ses coordonnées barycentriques."""
    p = points[faces].astype(np.float64)
    a, b, c = p[:, 0], p[:, 1], p[:, 2]
    aire = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (b[:, 1] - a[:, 1]) * (c[:, 0] - a[:, 0])
    # Pixels dont le centre (i + 0,5) tombe dans la boîte du triangle.
    bas = np.ceil(p[..., :2].min(1) - 0.5).astype(np.int64).clip(0)
    haut = np.minimum(np.floor(p[..., :2].max(1) - 0.5).astype(np.int64), [largeur - 1, hauteur - 1])
    taille = haut - bas + 1
    bons = (np.abs(aire) > 1e-12) & (taille > 0).all(1)
    triangle = np.full(largeur * hauteur, -1, np.int32)
    profondeur = np.full(largeur * hauteur, -np.inf)
    bary = np.zeros((largeur * hauteur, 3), np.float32)
    cote = taille.max(1)
    seuil, precedent = 1, 0
    while precedent < max(largeur, hauteur):
        choisis = np.flatnonzero(bons & (cote > precedent) & (cote <= seuil))
        dy, dx = np.divmod(np.arange(seuil * seuil), seuil)
        lot = max(1, 4_000_000 // (seuil * seuil))
        for i in range(0, len(choisis), lot):
            t = choisis[i:i + lot]
            x, y = bas[t, 0, None] + dx, bas[t, 1, None] + dy
            dedans = (x <= haut[t, 0, None]) & (y <= haut[t, 1, None])
            ligne, colonne = np.nonzero(dedans)
            t, x, y = t[ligne], x[ligne, colonne], y[ligne, colonne]
            px, py = x + 0.5, y + 0.5
            u = ((b[t, 0] - px) * (c[t, 1] - py) - (b[t, 1] - py) * (c[t, 0] - px)) / aire[t]
            v = ((c[t, 0] - px) * (a[t, 1] - py) - (c[t, 1] - py) * (a[t, 0] - px)) / aire[t]
            w = 1 - u - v
            ok = (u >= -1e-9) & (v >= -1e-9) & (w >= -1e-9)
            t, u, v, w, pixel = t[ok], u[ok], v[ok], w[ok], (y * largeur + x)[ok]
            z = u * a[t, 2] + v * b[t, 2] + w * c[t, 2]
            devant = z > profondeur[pixel]
            t, u, v, w, pixel, z = t[devant], u[devant], v[devant], w[devant], pixel[devant], z[devant]
            ordre = np.argsort(z, kind="stable")  # le plus proche est écrit en dernier
            pixel = pixel[ordre]
            profondeur[pixel], triangle[pixel] = z[ordre], t[ordre]
            bary[pixel] = np.stack([u, v, w], -1)[ordre]
        precedent, seuil = seuil, seuil * 2
    return triangle.reshape(hauteur, largeur), bary.reshape(hauteur, largeur, 3), profondeur.reshape(hauteur, largeur)


def interpoler(valeurs, faces, triangle, bary):
    """Valeurs par sommet -> image (0 hors du sujet)."""
    image = np.zeros(triangle.shape + valeurs.shape[1:], np.float32)
    vus = triangle >= 0
    image[vus] = np.einsum("nk,nk...->n...", bary[vus], valeurs[faces[triangle[vus]]])
    return image


def lire_en(image, x, y):
    """Lecture bilinéaire de `image` aux positions (x, y) en pixels, bords prolongés."""
    h, l = image.shape[:2]
    x, y = np.clip(np.asarray(x) - 0.5, 0, l - 1.001), np.clip(np.asarray(y) - 0.5, 0, h - 1.001)
    i, j = x.astype(np.int64), y.astype(np.int64)
    fx, fy = x - i, y - j
    if image.ndim == 3:
        fx, fy = fx[..., None], fy[..., None]
    return ((image[j, i] * (1 - fx) + image[j, i + 1] * fx) * (1 - fy) + (image[j + 1, i] * (1 - fx) + image[j + 1, i + 1] * fx) * fy).astype(np.float32)


class Camera:
    """Perspective. azimut : 0 de face, 90 du côté droit de l'image (+x) ; élévation positive : vue de dessus."""

    def __init__(self, azimut=0.0, elevation=0.0, roulis=0.0, champ=20.0, echelle=1.0, dx=0.0, dy=0.0, taille=1024):
        a, e, r = np.radians([azimut, elevation, roulis])
        lacet = np.array([[np.cos(a), 0, -np.sin(a)], [0, 1, 0], [np.sin(a), 0, np.cos(a)]])
        tangage = np.array([[1, 0, 0], [0, np.cos(e), -np.sin(e)], [0, np.sin(e), np.cos(e)]])
        rouler = np.array([[np.cos(r), -np.sin(r), 0], [np.sin(r), np.cos(r), 0], [0, 0, 1]])
        self.rotation = rouler @ tangage @ lacet
        self.distance = 1 / np.tan(np.radians(champ) / 2)
        self.echelle, self.dx, self.dy, self.taille = echelle, dx, dy, taille

    def projeter(self, points):
        """Points du modèle (dans la sphère unité environ) -> pixels et profondeur (croissante vers la caméra)."""
        p = points @ self.rotation.T
        facteur = self.echelle * self.distance / (self.distance - p[:, 2])
        demi = self.taille / 2
        return np.stack([demi * (1 + p[:, 0] * facteur + self.dx), demi * (1 - p[:, 1] * facteur - self.dy), p[:, 2]], -1)

    def vers_camera(self, points):
        """Direction unitaire de chaque point vers l'œil, dans le repère du modèle."""
        oeil = self.rotation.T @ np.array([0, 0, self.distance])
        d = oeil - points
        return d / np.linalg.norm(d, axis=1, keepdims=True)

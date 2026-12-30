"""Sépare des membres soudés au corps : une coupe minimale suit le sillon le plus creux entre les deux.

Demande : {glb, sortie, membres: [{os: [[x, y, z], ...], rayon, parent: [[x, y, z], [x, y, z]]}]} (repère de Blender : z en haut, face vers -y).
Écrit sortie (.npz) : centre de chaque triangle et numéro de son membre (0 : corps).
"""

import json
import sys

import numpy as np
import trimesh
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import breadth_first_order, maximum_flow


def plus_proche(points, a, b):
    ab = b - a
    u = np.clip((points - a) @ ab / max(ab @ ab, 1e-12), 0, 1)[:, None]
    return a + u * ab


def main():
    with open(sys.argv[1], encoding="utf8") as f:
        d = json.load(f)
    m = trimesh.load(d["glb"], force="mesh", process=False)
    m = trimesh.Trimesh(m.vertices, m.faces, process=False)
    m.merge_vertices(merge_tex=True, merge_norm=True)
    p = m.vertices[:, [0, 2, 1]] * [1, -1, 1]
    centres = p[m.faces].mean(axis=1)
    n = len(centres)
    voisins, aretes = m.face_adjacency, m.face_adjacency_edges
    longueur = np.linalg.norm(p[aretes[:, 0]] - p[aretes[:, 1]], axis=1)
    # Couper dans un creux ne coûte presque rien ; sur une surface plate ou bombée, toute sa longueur.
    cout = longueur * (np.where(m.face_adjacency_convex, 1, np.exp(-m.face_adjacency_angles / 0.12)) + 0.01)
    partie = np.zeros(n, int)
    rapport = []
    for numero, membre in enumerate(d["membres"], 1):
        os, rayon = np.array(membre["os"], float), membre["rayon"]
        distance, axe = np.full(n, np.inf), np.zeros((n, 3))
        for a, b in zip(os, os[1:]):
            q = plus_proche(centres, a, b)
            e = np.linalg.norm(centres - q, axis=1)
            mieux = e < distance
            distance[mieux], axe[mieux] = e[mieux], q[mieux]
        # Côté opposé au corps : sûrement le membre. Loin de ses os : sûrement le corps. Entre les deux, la coupe décide.
        a, b = np.array(membre["parent"], float)
        dehors = axe - (a + ((axe - a) @ (b - a) / ((b - a) @ (b - a)))[:, None] * (b - a))
        dehors /= np.maximum(np.linalg.norm(dehors, axis=1), 1e-9)[:, None]
        haut = (centres - os[0]) @ (os[1] - os[0]) > 0
        source = (distance < 1.3 * rayon) & (((centres - axe) * dehors).sum(axis=1) > 0.25 * rayon) & haut
        puits = distance > 1.9 * rayon
        if not source.any() or not puits.any():
            raise SystemExit(f"Membre {numero} : aucun triangle autour de ses os, vérifiez positions et rayon.")
        s, t = np.flatnonzero(source), np.flatnonzero(puits)
        i = np.r_[voisins[:, 0], voisins[:, 1], np.full(len(s), n), t]
        j = np.r_[voisins[:, 1], voisins[:, 0], s, np.full(len(t), n + 1)]
        capacite = np.r_[cout, cout, np.full(len(s) + len(t), 1e3)]
        entiers = np.clip(capacite * 1e6, 1, 2**30).astype(np.int32)
        graphe = coo_matrix((entiers, (i, j)), shape=(n + 2, n + 2)).tocsr()
        reste = graphe - maximum_flow(graphe, n, n + 1).flow
        reste.data[reste.data < 0] = 0
        reste.eliminate_zeros()
        atteints = breadth_first_order(reste, n, return_predecessors=False)
        atteints = atteints[atteints < n]
        partie[atteints] = numero
        rapport.append(len(atteints))
    np.savez(d["sortie"], centres=centres, partie=partie)
    print(json.dumps({"membres": rapport}))


main()

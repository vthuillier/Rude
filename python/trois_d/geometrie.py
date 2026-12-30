"""Image détourée -> forme 3D fine avec TripoSG. Usage : geometrie.py <demande.json>

Demande : {"image": png transparent, "sortie": .npz, "triposg": dossier du code, "modele": dépôt HF, "revision",
"grille": 512, "pas": 50, "guidage": 7, "graine": 42}. Écrit sommets et faces bruts (repère de TripoSG).

Les trois réseaux passent un par un sur le GPU et sont effacés avant le suivant.
On n'importe que le transformeur, le VAE et l'échantillonneur : le pipeline d'origine sait charger un décodeur
(triposg/flashvdm, diso) dont les licences excluent l'Union européenne ou l'usage commercial. Il n'est pas installé.
"""

import gc
import json
import os
import resource
import sys
import time

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from safetensors import safe_open
from skimage.measure import marching_cubes

LIMITE = 1.005
APPAREIL = "mps" if torch.backends.mps.is_available() else "cpu"
pointe = 0


def dire(message):
    print(f"rude:{message}", file=sys.stderr, flush=True)


def noter():
    global pointe
    if APPAREIL == "mps":
        pointe = max(pointe, torch.mps.driver_allocated_memory())


def vider():
    noter()
    gc.collect()
    if APPAREIL == "mps":
        torch.mps.empty_cache()


def preparer_image(chemin, marge=0.1):
    """Sujet centré dans un carré blanc, marge de 10 % : la préparation d'origine."""
    image = Image.open(chemin).convert("RGBA")
    boite = image.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
    if boite is None:
        raise SystemExit("Image entièrement transparente : aucun sujet.")
    sujet = image.crop(boite)
    cote = round(max(sujet.size) * (1 + 2 * marge))
    toile = Image.new("RGBA", (cote, cote), (255, 255, 255, 0))
    toile.paste(sujet, ((cote - sujet.width) // 2, (cote - sujet.height) // 2))
    rgba = np.asarray(toile, np.float32) / 255
    rgb = rgba[..., :3] * rgba[..., 3:] + 1 - rgba[..., 3:]
    return Image.fromarray((rgb * 255 + 0.5).astype(np.uint8))


def charger(classe, dossier, fichier, precision):
    """Lit les poids un par un, déjà convertis : jamais deux copies en mémoire."""
    with open(os.path.join(dossier, "config.json"), encoding="utf8") as f:
        config = {k: v for k, v in json.load(f).items() if not k.startswith("_")}
    with torch.device("meta"):
        modele = classe(**config)
    poids = {}
    with safe_open(os.path.join(dossier, fichier), framework="pt") as f:
        for cle in f.keys():
            poids[cle] = f.get_tensor(cle).to(APPAREIL, precision)
    modele.load_state_dict(poids, strict=True, assign=True)
    return modele.eval()


def lire_image(depot, image):
    from transformers import BitImageProcessor, Dinov2Model

    encodeur = Dinov2Model.from_pretrained(os.path.join(depot, "image_encoder_dinov2"), torch_dtype=torch.float16).to(APPAREIL).eval()
    preparation = BitImageProcessor.from_pretrained(os.path.join(depot, "feature_extractor_dinov2"))
    pixels = preparation(image, return_tensors="pt").pixel_values.to(APPAREIL, torch.float16)
    return encodeur(pixels).last_hidden_state


def debruiter(depot, condition, pas, guidage, graine):
    from triposg.models.transformers.triposg_transformer import TripoSGDiTModel
    from triposg.schedulers import RectifiedFlowScheduler

    modele = charger(TripoSGDiTModel, os.path.join(depot, "transformer"), "diffusion_pytorch_model.safetensors", torch.float16)
    with open(os.path.join(depot, "scheduler/scheduler_config.json"), encoding="utf8") as f:
        echantillonneur = RectifiedFlowScheduler(**{k: v for k, v in json.load(f).items() if not k.startswith("_")})
    echantillonneur.set_timesteps(pas, device="cpu")
    condition = torch.cat([torch.zeros_like(condition), condition])
    # Bruit tiré sur le processeur : même graine, même forme.
    formes = torch.randn((1, 2048, modele.config.in_channels), generator=torch.Generator().manual_seed(graine)).to(APPAREIL)
    for i, t in enumerate(echantillonneur.timesteps):
        entree = torch.cat([formes] * 2).half()
        vide, guide = modele(entree, t.expand(2).to(APPAREIL), encoder_hidden_states=condition, return_dict=False)[0].float().chunk(2)
        formes = echantillonneur.step(vide + guidage * (guide - vide), t, formes, return_dict=False)[0]
        if i % 10 == 9 or i == pas - 1:
            if not torch.isfinite(formes).all():
                raise SystemExit("Calcul instable : valeurs infinies pendant la génération de la forme.")
            dire(f"forme : étape {i + 1}/{pas}")
            noter()
    return formes


class Champ:
    """Champ de distance décodé par le VAE. Précision simple : en demi-précision, la surface fait des marches."""

    def __init__(self, depot, formes):
        from triposg.models.autoencoders.autoencoder_kl_triposg import TripoSGVAEModel
        from triposg.models.embeddings import FrequencyPositionalEmbedding

        self.vae = charger(TripoSGVAEModel, os.path.join(depot, "vae"), "diffusion_pytorch_model.safetensors", torch.float32)
        c = self.vae.config
        self.vae.embedder = FrequencyPositionalEmbedding(num_freqs=c.embed_frequency, logspace=True, input_dim=c.in_channels, include_pi=c.embed_include_pi).to(APPAREIL)
        self.vae.encoder = None
        z = self.vae.post_quant(formes.float())
        for bloc in self.vae.decoder.blocks[:-1]:
            z = bloc(z)
        self.memoire = z

    def __call__(self, indices, grille, lot=60000):
        """indices : (n, 3) nœuds d'une grille de `grille` cellules."""
        valeurs = torch.empty(len(indices))
        for i in range(0, len(indices), lot):
            p = indices[i:i + lot].to(APPAREIL).float() * (2 * LIMITE / grille) - LIMITE
            v, _ = self.vae.decoder(None, self.vae.embedder(p[None]), self.memoire)
            valeurs[i:i + lot] = v[0, :, 0].float().cpu()
            if i // lot % 20 == 0:
                noter()
        return valeurs


def extraire(champ, grille):
    """Grille grossière complète, puis seulement les cellules traversées par la surface, deux fois plus fines à chaque tour."""
    n = grille
    while n > 128:
        n //= 2
    axe = torch.arange(n + 1)
    volume = champ(torch.stack(torch.meshgrid(axe, axe, axe, indexing="ij"), -1).view(-1, 3), n).view(n + 1, n + 1, n + 1)
    while n < grille:
        dedans = (volume > 0).float()[None, None]
        # Une cellule est utile si ses 8 coins ne sont pas tous du même côté ; on garde aussi ses voisines.
        utile = (F.max_pool3d(dedans, 2, 1) != -F.max_pool3d(-dedans, 2, 1)).float()
        utile = F.max_pool3d(utile, 3, 1, 1)[0, 0].bool()
        utile = utile.repeat_interleave(2, 0).repeat_interleave(2, 1).repeat_interleave(2, 2)
        n *= 2
        volume = F.interpolate(volume[None, None], size=(n + 1,) * 3, mode="trilinear", align_corners=True)[0, 0]
        noeuds = torch.zeros((n + 1,) * 3, dtype=torch.bool)
        for x, y, z in np.ndindex(2, 2, 2):
            noeuds[x:n + x, y:n + y, z:n + z] |= utile
        indices = noeuds.nonzero()
        dire(f"surface : grille {n}, {len(indices) / 1e6:.1f} M points")
        volume[noeuds] = champ(indices, n)
    v = volume.numpy()
    if not v.min() < 0 < v.max():
        raise SystemExit("Aucune surface trouvée : le sujet de l'image n'a pas pu être reconstruit.")
    sommets, faces, _, _ = marching_cubes(v, 0.0)
    a, b, c = (sommets[faces[:, i]].astype(np.float64) for i in range(3))
    if np.einsum("ij,ij->i", a, np.cross(b, c)).sum() < 0:
        faces = faces[:, ::-1]
    return (sommets * (2 * LIMITE / grille) - LIMITE).astype(np.float32), faces.astype(np.int32)


@torch.no_grad()
def main():
    with open(sys.argv[1], encoding="utf8") as f:
        d = json.load(f)
    from huggingface_hub import snapshot_download

    sys.path.insert(0, d["triposg"])
    depot = snapshot_download(d["modele"], revision=d.get("revision"), local_files_only=True)
    temps = {}
    t = time.time()
    dire(f"TripoSG : lecture de l'image ({APPAREIL})")
    condition = lire_image(depot, preparer_image(d["image"]))
    vider()
    temps["image"], t = time.time() - t, time.time()
    formes = debruiter(depot, condition, d.get("pas", 50), d.get("guidage", 7.0), d.get("graine", 42))
    vider()
    temps["forme"], t = time.time() - t, time.time()
    sommets, faces = extraire(Champ(depot, formes), d.get("grille", 512))
    temps["surface"] = time.time() - t
    np.savez(d["sortie"], sommets=sommets, faces=faces)
    print(json.dumps({"sommets": len(sommets), "faces": len(faces), "temps": {k: round(v, 1) for k, v in temps.items()},
                      "pointeGpuGo": round(pointe / 1e9, 2), "pointeRamGo": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e9, 2)}))


if __name__ == "__main__":
    main()

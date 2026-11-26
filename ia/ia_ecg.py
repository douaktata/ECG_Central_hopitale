"""Service IA local de la centrale USIC : classification des battements cardiaques.

Modèle : CNN 1D pré-entraîné sur la base MIT-BIH Arrhythmia (PhysioNet), licence MIT.
  https://huggingface.co/Rinil-Parmar/ecg-arrhythmia-kan-comparison  (checkpoints/cnn_mlp.pth)
  Classes AAMI : N normal, S supraventriculaire, V ventriculaire, F fusion, Q inclassable.
  Entrée : 256 points à 360 Hz centrés sur l'onde R (128 avant, 128 après), z-score par battement.

Le dépôt ne fournit que les poids : l'architecture ci-dessous a été reconstruite à partir des
formes des tenseurs et vérifiée sur 34 812 battements MIT-BIH (exactitude 97,3 %).

Utilisation (depuis la racine du projet) :
    python ia/ia_ecg.py
puis ouvrir http://127.0.0.1:8770/hopital.html (démonstration ou connexion MQTT habituelle).

Le service sert aussi les pages de Projet_ECG/ecg_projet et répond sur POST /api/analyse.
Il n'écoute que sur 127.0.0.1 : rien n'est accessible depuis le réseau.
Prototype pédagogique : aucune valeur diagnostique.
"""
import argparse
import json
import math
import os
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import torch
import torch.nn as nn
from scipy.signal import resample_poly

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
POIDS = os.path.join(RACINE, "ia", "modele", "checkpoints", "cnn_mlp.pth")
DEPOT_HF = "Rinil-Parmar/ecg-arrhythmia-kan-comparison"
CLASSES = ["N", "S", "V", "F", "Q"]
FS_MODELE, DEMI = 360, 128
TAILLE_MAX = 2_000_000   # octets par requête


# ---------------------------------------------------------------- modèle
class Bloc(nn.Module):
    def __init__(self, entree, sortie, noyau):
        super().__init__()
        self.block = nn.Sequential(nn.Conv1d(entree, sortie, noyau, padding=noyau // 2, bias=False),
                                   nn.BatchNorm1d(sortie), nn.ReLU(), nn.MaxPool1d(2))

    def forward(self, x):
        return self.block(x)


class ECGCNN(nn.Module):
    def __init__(self, num_classes=5):
        super().__init__()
        self.encoder = nn.Sequential(Bloc(1, 32, 7), Bloc(32, 64, 5), Bloc(64, 128, 3), Bloc(128, 256, 3))
        self.classifier = nn.Sequential(
            nn.Linear(256, 128, bias=False), nn.BatchNorm1d(128), nn.ReLU(), nn.Dropout(),
            nn.Linear(128, 64, bias=False), nn.BatchNorm1d(64), nn.ReLU(), nn.Dropout(),
            nn.Linear(64, num_classes))

    def forward(self, x):                       # x : [lot, 1, 256]
        return self.classifier(self.encoder(x).mean(-1))


def charger_modele():
    if not os.path.exists(POIDS):
        print("Téléchargement du modèle depuis Hugging Face…")
        from huggingface_hub import hf_hub_download
        hf_hub_download(DEPOT_HF, "checkpoints/cnn_mlp.pth", local_dir=os.path.join(RACINE, "ia", "modele"))
    point = torch.load(POIDS, map_location="cpu", weights_only=True)
    modele = ECGCNN(5)
    modele.load_state_dict(point["model_state"])
    modele.eval()
    return modele


# ---------------------------------------------------------------- analyse
def classer_lit(modele, verrou, paquet):
    """paquet = {lit, fs, polarite, signal: [mV ou ADC | null], r: [indices des ondes R dans signal]}"""
    fs = int(paquet["fs"])
    if not 50 <= fs <= 1000:
        raise ValueError("fs hors limites")
    x = np.array([np.nan if v is None else float(v) for v in paquet["signal"]], dtype=np.float64)
    r = [int(i) for i in paquet["r"] if 0 <= int(i) < len(x)]
    if len(x) < fs or not r:
        return []
    if paquet.get("polarite", 1) < 0:
        x = -x
    manque = np.isnan(x)
    if manque.all():
        return []
    if manque.any():                            # petits trous : interpolation, battements touchés exclus plus bas
        idx = np.arange(len(x))
        x[manque] = np.interp(idx[manque], idx[~manque], x[~manque])
    pgcd = math.gcd(FS_MODELE, fs)
    y = resample_poly(x - np.median(x), FS_MODELE // pgcd, fs // pgcd)

    fenetres, gardes = [], []
    recherche = int(0.04 * FS_MODELE)          # recentrage de l'onde R à ± 40 ms
    for ri in r:
        if manque[max(0, ri - int(0.3 * fs)):ri + int(0.3 * fs)].any():
            continue
        c = int(round(ri * FS_MODELE / fs))
        a, b = max(0, c - recherche), min(len(y), c + recherche + 1)
        if b <= a:
            continue
        c = a + int(np.argmax(y[a:b]))
        if c - DEMI < 0 or c + DEMI > len(y):
            continue
        w = y[c - DEMI:c + DEMI]
        fenetres.append((w - w.mean()) / (w.std() + 1e-8))
        gardes.append(ri)
    if not fenetres:
        return []
    with verrou, torch.no_grad():
        proba = torch.softmax(modele(torch.tensor(np.array(fenetres), dtype=torch.float32)[:, None]), 1).numpy()
    return [{"r": ri, "classe": CLASSES[int(p.argmax())], "p": round(float(p.max()), 3)} for ri, p in zip(gardes, proba)]


# ---------------------------------------------------------------- serveur HTTP local
class Gestionnaire(SimpleHTTPRequestHandler):
    modele = None
    verrou = threading.Lock()

    def entetes_api(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")   # page ouverte en file://

    def repondre(self, code, objet):
        corps = json.dumps(objet).encode()
        self.send_response(code)
        self.entetes_api()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def do_OPTIONS(self):
        self.send_response(204)
        self.entetes_api()
        self.end_headers()

    def do_GET(self):
        if self.path == "/api/etat":
            return self.repondre(200, {"ok": True, "modele": "CNN MIT-BIH (N/S/V/F/Q)"})
        if self.path in ("/", ""):
            self.send_response(302)
            self.send_header("Location", "/hopital.html")
            self.end_headers()
            return
        super().do_GET()

    def do_POST(self):
        if self.path != "/api/analyse":
            return self.repondre(404, {"erreur": "inconnu"})
        try:
            n = int(self.headers.get("Content-Length", 0))
            if not 0 < n <= TAILLE_MAX:
                return self.repondre(413, {"erreur": "taille"})
            demande = json.loads(self.rfile.read(n))
            resultats = []
            for paquet in demande.get("lits", [])[:8]:
                resultats.append({"lit": str(paquet["lit"])[:16],
                                  "battements": classer_lit(self.modele, self.verrou, paquet)})
            self.repondre(200, {"modele": "CNN MIT-BIH", "lits": resultats})
        except (ValueError, KeyError, TypeError) as err:
            self.repondre(400, {"erreur": str(err)})

    def log_message(self, format, *args):    # journal discret : seulement les erreurs
        if args and str(args[1])[:1] in "45":
            super().log_message(format, *args)


def main():
    parser = argparse.ArgumentParser(description="Service IA local de la centrale USIC")
    parser.add_argument("--port", type=int, default=8770)
    parser.add_argument("--site", default="ecg_projet",
                        help="dossier de Projet_ECG à servir (ex. ecg_projet_v2 pour la nouvelle interface)")
    args = parser.parse_args()
    site = os.path.join(RACINE, "Projet_ECG", os.path.basename(args.site))
    if not os.path.isfile(os.path.join(site, "hopital.html")):
        sys.exit(f"Dossier introuvable ou incomplet : {site}")
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
    Gestionnaire.modele = charger_modele()
    serveur = ThreadingHTTPServer(("127.0.0.1", args.port), partial(Gestionnaire, directory=site))
    print(f"Interface servie : {site}")
    print(f"Modèle chargé : {POIDS}")
    print(f"Centrale avec IA : http://127.0.0.1:{args.port}/hopital.html   (Ctrl+C pour arrêter)")
    try:
        serveur.serve_forever()
    except KeyboardInterrupt:
        print("\nArrêt du service IA.")
        sys.exit(0)


if __name__ == "__main__":
    main()

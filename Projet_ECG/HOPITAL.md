# Centrale de surveillance « hôpital » (USIC)

Interface web de type hôpital : quatre lits sont surveillés en même temps.
Un clic sur un lit ouvre le dossier du patient : cœur 3D animé au rythme de l'ECG,
moniteur (FC, SpO₂, rythme), tracé ECG, tendances, journal des alarmes et
**rapport PDF téléchargeable**.

| Lit | Identité affichée | Source | Topic EMQX |
| --- | --- | --- | --- |
| 101 | BENSALAH Youssef | Wokwi, simulé | `<topic>/wokwi/p1` |
| 102 | HADDAD Leïla | Wokwi, simulé | `<topic>/wokwi/p2` |
| 103 | MOREL Henri | Wokwi, simulé | `<topic>/wokwi/p3` |
| 104 | Patient capteur | **Carte ESP32 + AD8232, réel** | `<topic>` (+ `<topic>/spo2`) |

`<topic>` est le topic de la configuration EMQX (`MQTT_TOPIC`), par défaut
`ecg/esp32-test/stream`. Le lit 104 utilise le flux actuel de la carte
(`arduino/EMQX_Hybride`).

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `ecg_projet/hopital.html` | La centrale (à ouvrir dans Chrome, Edge ou Firefox) |
| `ecg_projet/hopital/centrale.js` | Réception EMQX, détection des battements, alarmes, rapport PDF |
| `ecg_projet/hopital/coeur3d.js` | Cœur 3D en WebGL2 (sans bibliothèque) |
| `ecg_projet/hopital/pdf.js` | Générateur de PDF (sans bibliothèque) |
| `ecg_projet/hopital/centrale.css` | Charte graphique |
| `arduino/Wokwi_Hopital_EMQX/` | Firmware Wokwi : 3 patients simulés en une seule simulation |
| `wokwi/hopital/` | `wokwi.toml` + `diagram.json` du montage Wokwi à 3 patients |
| `src/emqx_hopital_wokwi.cpp` | Environnement PlatformIO `esp32_hopital_wokwi` |

La page utilise aussi `ecg_projet/vendor/mqtt.min.js`, déjà présent.

## Hôpital en 3D

La page séparée **`ecg_projet/hopital-3d.html`** représente les quatre chambres
du service, leurs patients, leurs lits, les électrodes ECG, les oxymètres et
les moniteurs. Depuis la racine du projet, dans PowerShell :

```powershell
Start-Process .\Projet_ECG\ecg_projet\hopital-3d.html
```

Le lien **Hôpital 3D** de la centrale ouvre également cette page.

- **Essayer la démonstration** : présente les quatre patients sans connexion réseau.
  Les données de ce mode sont explicitement signalées comme simulées.
- **Connexion MQTT** : ouvre le formulaire de la centrale intégrée. Saisir
  les mêmes identifiants MQTT que dans le firmware ; la maquette s'affiche
  après connexion. Les identifiants restent dans la centrale et ne sont pas
  envoyés à la maquette.
- Cliquer sur un patient, son étiquette ou sa carte pour afficher ses constantes,
  les six dernières secondes d'ECG, son cœur 3D synchronisé avec les ondes R,
  les tendances FC/SpO₂ sur cinq minutes et la qualité des capteurs.
  Le clic sur le modèle du patient déclenche une visite animée de sa chambre :
  la caméra se rapproche et pivote vers son lit, avec mise en évidence du patient.
  Les repères sur les électrodes ECG et l'oxymètre donnent accès au signal et à
  la tendance correspondante. **Vue du service** ou **Échap** ramène à la vue
  d'ensemble. La préférence système de réduction des animations est respectée.
- Glisser pour tourner, utiliser la molette ou **+ / −** pour zoomer.
  Les boutons permettent de recentrer ou de passer en plein écran. Au clavier,
  les touches **1 à 4** sélectionnent les patients ; quand la maquette a le focus,
  les flèches orientent la caméra et **Home** la recentre.
- **Ouvrir le dossier clinique** donne accès aux analyses, au journal,
  aux commandes de démonstration et aux rapports PDF existants. **Revenir à
  l'hôpital 3D** conserve la même connexion et la même session.

La centrale intégrée gère l'unique connexion MQTT et toutes les analyses.
La maquette reçoit des instantanés d'affichage et les événements de battement
par `postMessage`, avec vérification de la fenêtre et de l'origine. Elle
n'invente aucune valeur si un capteur ne transmet pas et signale la perte
du signal. La SpO₂ reste issue de Wokwi, y compris pour le lit 104.

Fichiers ajoutés : `hopital-3d.html`, `hopital/hopital3d.css`,
`hopital/hopital3d.js` et `hopital/scene-hopital3d.js`. La scène et le cœur
utilisent WebGL, sans bibliothèque ni modèle distant. Une accélération
graphique disponible dans le navigateur est nécessaire pour les vues 3D.

Pour réduire la charge graphique, les écrans de la centrale intégrée sont
suspendus lorsqu'elle est masquée ; la réception et l'analyse continuent.
La maquette dessine jusqu'à 30 images/s pendant les mouvements et 10 images/s
au repos, avec une résolution plafonnée et ajustable automatiquement.
Les scènes hors écran ne sont pas redessinées.

Un changement de FC dans Wokwi n'apparaît pas toujours immédiatement : la FC
de la centrale est calculée sur plusieurs intervalles RR, sur environ huit
secondes de signal. Le balayage ECG utilise un tampon d'environ 0,35 s, et les
alarmes physiologiques doivent persister trois secondes pour être confirmées.
Ces délais s'ajoutent au regroupement des échantillons (200 ms par message
Wokwi) et au trajet réseau ; ils ne mesurent pas à eux seuls la latence EMQX.

La vérification d'intégration `scripts/verifier_hopital3d.mjs` utilise un
Chrome de test lancé avec `--remote-debugging-port=9223` et un serveur statique
sur `127.0.0.1:8765`. Elle contrôle la démonstration, les quatre patients,
la navigation clinique, la perte/reprise du signal, les alarmes, le mobile,
la déconnexion et l'ouverture directe du fichier. L'option `--mqtt` vérifie
aussi la connexion réelle avec les identifiants du fichier local de configuration.

## Nouvelle interface (ecg_projet_v2) — à comparer avec l'ancienne

Le dossier `Projet_ECG/ecg_projet_v2/` contient l'interface retravaillée après la critique de
design ; `ecg_projet/` reste inchangé. Pour les ouvrir côte à côte, dans deux terminaux :

```powershell
python ia\ia_ecg.py
```

```powershell
python ia\ia_ecg.py --site ecg_projet_v2 --port 8772
```

Ancienne : http://127.0.0.1:8770/hopital.html · Nouvelle : http://127.0.0.1:8772/hopital.html
(ajouter `?demo` pour la démonstration, `?theme=nuit` pour forcer le mode nuit).

Principales différences :

- **Mode jour / mode nuit** (bouton dans l'en-tête, mémorisé, partagé avec l'hôpital 3D).
  Couleurs et contrastes communs dans `hopital/theme.css` (tous ≥ 4,5:1).
- **Alarmes visibles de loin** : la FC ou la SpO₂ en alarme est remplie en rouge ou en jaune
  sur les tuiles, le rail, les étiquettes et cartes 3D ; double cadre coloré.
- **Compteurs exacts** : rouge, jaune et technique, y compris les lits acquittés (« 1 rouge
  (1 acquittée) ») ; l'alarme non acquittée s'affiche dans le titre de l'onglet.
- **Son** : bandeau « Alarmes sonores désactivées » tant que le son est coupé.
- **Acquitter** directement depuis la tuile ; raccourcis `A` (acquitter) et `U` (lit le plus urgent).
- **Dossier patient** : moniteur et ECG d'abord, cœur 3D en panneau secondaire, simulation
  repliable ; zoom du cœur avec Ctrl + molette (la molette fait défiler la page).
- **Service 3D immersif** (`hopital-3d.html`, écran ≥ 1000 px) : la maquette occupe tout
  l'écran, avec une entrée cinématique de la caméra. Au-dessus de chaque lit flotte un moniteur
  relié au lit, avec son ECG en direct, la FC, la SpO₂ et l'alarme (cadre et en-tête rouges ou
  jaunes). Le service se teinte de rouge tant qu'une alarme rouge n'est pas acquittée. Un clic
  sur un moniteur fait plonger la caméra dans la chambre et glisser le dossier en panneau vitré
  (Échap pour revenir). Le dock du bas garde les quatre lits, le journal et le bouton
  **Interface détaillée**, qui ouvre la centrale complète par une transition animée.
  `?patient=p3` ouvre directement une chambre (pratique pour une présentation).
  Sur téléphone, la scène et les panneaux s'empilent, avec des moniteurs compacts.
- **Accessibilité** : alarmes annoncées aux lecteurs d'écran, boutons libellés (Quitter),
  textes de 11 px minimum, alarmes toujours signalées sans animation.

## Analyse IA des battements

Un réseau de neurones **déjà entraîné** classe chaque battement détecté par la centrale :
**N** normal, **S** supraventriculaire, **V** ventriculaire, **F** fusion, **Q** inclassable
(classes AAMI). Le modèle est le CNN `cnn_mlp.pth` du dépôt Hugging Face
[Rinil-Parmar/ecg-arrhythmia-kan-comparison](https://huggingface.co/Rinil-Parmar/ecg-arrhythmia-kan-comparison)
(licence MIT), entraîné sur la base MIT-BIH Arrhythmia. Le dépôt ne fournit que les poids :
l'architecture a été reconstruite dans `ia/ia_ecg.py` et vérifiée sur 34 812 battements MIT-BIH.

Mesures sur 15 enregistrements MIT-BIH, avec le traitement du service :

| Échantillonnage | Exactitude | Rappel V (ventriculaires) | Rappel S (supraventriculaires) |
| --- | --- | --- | --- |
| 200 Hz (carte ESP32, lit 104) | 97,0 % | 98,1 % | 97,0 % |
| 100 Hz (Wokwi), seuil de confiance 0,9 | 95,5 % | 96,0 % | 93,4 % |

Ces enregistrements ont pu servir à l'entraînement du modèle : les chiffres sont optimistes.

Lancement, depuis la racine du projet, dans PowerShell :

```powershell
pip install -r ia\requirements.txt
python ia\ia_ecg.py
```

Puis ouvrir **http://127.0.0.1:8770/hopital.html** (démonstration ou connexion MQTT comme
d'habitude). Le service télécharge le modèle (2 Mo) au premier lancement dans `ia/modele/`,
sert les pages du dossier `ecg_projet` et n'écoute que sur `127.0.0.1`.

- Chaque tuile affiche **IA ✓** (battements normaux) ou **IA ⚠ 2 V** (battements anormaux sur 10 s).
- Le moniteur du dossier patient détaille le résultat sous le rythme.
- Deux battements S ou V en 10 s (confiance ≥ 90 %) déclenchent une **alarme jaune**
  « IA : 2 ESV / 10 s » : même temporisation de 3 s, clignotement, son, acquittement et
  journal que les autres alarmes jaunes.
- Le rapport PDF contient le bilan de tous les battements classés.
- Sans le service, la centrale fonctionne comme avant et affiche « IA hors ligne ».

Limites : le modèle juge la **forme** de chaque battement. Les extrasystoles simulées par Wokwi
ont la même forme qu'un battement normal (seul le moment change) : elles sont donc rarement
reconnues. Le modèle ne détecte pas la fibrillation auriculaire en tant que telle. Il n'a
aucune valeur diagnostique.

## 1. Essayer sans rien brancher

Ouvrir `Projet_ECG/ecg_projet/hopital.html`, puis cliquer sur **Démonstration sans réseau**
(ou ouvrir `hopital.html?demo`). Les quatre lits sont alors générés dans le navigateur, avec
les mêmes messages JSON que les firmwares. Dans le dossier d'un patient, une barre jaune
permet de changer la FC, la SpO₂ et le rythme, de débrancher les électrodes (lit 104)
ou de couper le flux.

## 2. Lits 101 à 103 : Wokwi

1. Renseigner le serveur et les identifiants MQTT dans `arduino/Wokwi_Hopital_EMQX/emqx_config.h`.
   Pour la simulation, garder `WIFI_SSID = "Wokwi-GUEST"` et `WIFI_PASSWORD = ""`.
2. Compiler : `pio run -e esp32_hopital_wokwi`
3. Dans VS Code : `F1` → **Wokwi: Select Config File** → choisir `wokwi/hopital/wokwi.toml`,
   puis **Wokwi: Start Simulator**. Le moniteur série affiche les trois topics.

Le Wi-Fi virtuel `Wokwi-GUEST` est ouvert et utilise le canal 6
([documentation Wokwi](https://docs.wokwi.com/guides/esp32-wifi)).
Le firmware affiche les étapes `[WiFi]`, `[Heure]`, `[MQTT]` et les éventuelles
erreurs `[TLS]`. Il synchronise l'horloge par NTP avant de vérifier le certificat
du serveur, sans bloquer la génération des signaux pendant cette attente.
Une ligne `MQTT=attente envois=0 echecs=0` signifie que la publication n'a pas
encore commencé : le compteur `echecs` ne compte que les publications tentées.

En cas de blocage après recompilation et redémarrage de la simulation :

- `[WiFi] deconnecte` ou `reseau introuvable` : vérifier le SSID, le mot de passe
  vide et la connexion à la passerelle Wokwi.
- `[Heure] NTP en attente` : le Wi-Fi est connecté mais l'heure n'a pas encore
  été obtenue ; vérifier l'accès Internet de la passerelle et UDP 123.
- `[MQTT] Echec code=-2` : consulter aussi l'erreur `[TLS]` éventuelle ; sinon,
  vérifier DNS, l'accès au serveur et le port 8883 depuis la passerelle.
- `[MQTT] Echec code=4` ou `5` : vérifier l'utilisateur MQTT dans EMQX.

Wokwi pour VS Code inclut sa passerelle Internet
([documentation](https://docs.wokwi.com/vscode/project-config#iot-gateway-esp32-wifi)).
Une connexion réussie depuis la page web ne prouve pas que la passerelle du
simulateur atteint le serveur. Garder l'onglet du simulateur visible pendant
les essais.

Montage (une seule carte virtuelle) :

| Patient | Potentiomètre FC (30–200 bpm) | Potentiomètre SpO₂ (80–100 %) | Bouton rythme | LED alarme |
| --- | --- | --- | --- | --- |
| p1, lit 101 | GPIO34 | GPIO35 | GPIO13 (rouge) | GPIO2 |
| p2, lit 102 | GPIO32 | GPIO36 (VP) | GPIO12 (bleu) | GPIO27 |
| p3, lit 103 | GPIO33 | GPIO39 (VN) | GPIO14 (vert) | GPIO26 |

Chaque appui sur un bouton change le rythme : sinusal → fibrillation auriculaire →
extrasystoles → sinusal. L'ECG est **calculé** (20 points à 100 Hz toutes les 200 ms) :
ce n'est pas une mesure.

Pour Wokwi dans le navigateur (wokwi.com), `python scripts/preparer_sketchs_hybrides.py`
génère aussi `arduino/Wokwi_Hopital_EMQX_Pret/` (un seul fichier .ino, ignoré par Git),
à utiliser avec le schéma `wokwi/hopital/diagram.json`.

## 3. Lit 104 : la vraie carte

Rien à changer : téléverser `EMQX_Hybride_Pret.ino` comme d'habitude
(voir `EMQX_HYBRIDE_REEL_WOKWI.md`). La SpO₂ du lit 104 vient du sketch Wokwi
`Wokwi_SpO2_EMQX`. Si c'est la simulation à 3 patients qui tourne dans Wokwi,
le lit 104 affiche l'ECG et la FC de la carte, mais pas de SpO₂.
Le lit 104 refuse les anciens messages simulés (`simulation: true`) envoyés sur le même topic.

## 4. Se connecter

Dans la page de connexion :

- **Serveur** : `wss://<déploiement>:8084/mqtt` (déjà rempli) ;
- **Identifiant / mot de passe** : l'utilisateur MQTT créé dans EMQX > Access Control ;
- **Paramètres des canaux** : le topic de base, s'il est différent.

Les identifiants restent en mémoire pendant la session seulement. L'adresse et le
topic sont mémorisés dans le navigateur.

Pour le déploiement configuré dans ce projet, l'adresse est
`wss://b90f6686.ala.dedicated.aws.emqxcloud.com:8084/mqtt`.
Le `MQTT_HOST` Arduino doit être
`b90f6686.ala.dedicated.aws.emqxcloud.com`, avec le port **8883** pour MQTT/TLS.
La page web utilise le port **8084** pour MQTT sur WebSocket sécurisé.
Après une modification du fichier Arduino, recompiler et relancer la simulation.
Après une modification de la page, la recharger avec **Ctrl+F5** ; l'ancienne
adresse du déploiement expiré (avec un ou deux `s` au début), si elle était
mémorisée, est remplacée automatiquement par celle du nouveau déploiement.
Pour ce serveur, la page complète aussi le port `:8084` et le chemin `/mqtt`
lorsqu'ils sont absents, à l'ouverture de la page et avant la connexion.

Le certificat CA de `Downloads/emqxcloud-ca.crt` est intégré dans
`arduino/Wokwi_Hopital_EMQX/emqx_config.h` (`CA_CERT`). Avant la première
connexion au nouveau déploiement, créer l'utilisateur MQTT dans
**EMQX > Access Control > Authentication**. Renseigner ses identifiants dans
`MQTT_USERNAME` et `MQTT_PASSWORD` du même fichier, puis utiliser ces identifiants
dans la centrale web. Les anciens identifiants ne sont pas transférés
automatiquement vers le nouveau déploiement.

Si les ACL EMQX sont actives, il faut autoriser :
- *Publish* sur `<topic>/wokwi/p1`, `p2` et `p3` pour l'utilisateur du sketch Wokwi ;
- *Publish* sur `<topic>` pour la carte ESP32 + AD8232 ;
- *Subscribe* sur `<topic>`, `<topic>/spo2` et `<topic>/wokwi/p1`, `p2` et `p3` pour la centrale.

Un canal refusé est signalé dans le journal du lit 101 et dans le bandeau réseau.

## Ce que fait la centrale

- **Vue du service** : 4 moniteurs de chevet. Chaque moniteur affiche le tracé en balayage,
  la FC, la SpO₂ et le message d'alarme. Le cadre clignote en rouge, s'allume en jaune, ou en cyan pour une alarme technique.
- **Dossier patient** :
  - bracelet d'identité avec code-barres Code 39 de l'IPP, bande rouge s'il y a une allergie ;
  - cœur 3D qui bat sur les ondes R détectées. Il souffre en bradycardie (contraction laborieuse,
    teinte violacée) et en tachycardie (contractions faibles et saccadées, congestion), et
    ses oreillettes tremblent en fibrillation ;
  - ECG en papier millimétré : 25 mm/s, et 10 mm/mV avec impulsion d'étalonnage pour Wokwi ;
  - tendances sur 5 min, 15 min ou 1 h ;
  - journal horodaté des alarmes ;
  - le bouton **Modifier** permet de changer l'identité fictive (enregistrée dans le navigateur).
- **Alarmes** : FC < 50 ou > 120 en jaune, < 40 ou > 150 en rouge. SpO₂ < 90 % en jaune,
  < 85 % en rouge. Fibrillation et extrasystoles en jaune. Électrodes et perte de signal
  en alarme technique. Une alarme se déclenche après 3 s et s'arrête après 3 s,
  pour éviter les rafales. **Son** active le bip QRS (plus aigu si la SpO₂ est haute) et
  les alarmes sonores. **Pause alarmes** coupe le son pendant 2 min. **Acquitter** arrête
  le clignotement du lit.
- **Rapport PDF** (2 pages A4) : en-tête de l'hôpital, identité, enregistrement, 12 chiffres
  de synthèse, interprétation automatique, courbe FC/SpO₂, 14 s d'ECG sur papier
  millimétré, image 3D du cœur, paramètres d'alarme, journal des alarmes et cadre de validation.
  Le rapport couvre la surveillance depuis l'ouverture de la centrale.

Raccourcis : touches `1` à `4` pour ouvrir un lit, `Échap` pour revenir à la centrale.

## Limites

- Prototype pédagogique : pas de valeur diagnostique, patients et identités fictifs.
- L'historique n'est gardé que pendant l'ouverture de la page (pas de base de données).
- Pour le lit 104, la FC vient de l'estimateur de la carte (`bpm_valid`). Sinon, la centrale
  l'estime elle-même sur le signal filtré, avec une détection simple (seuil adaptatif,
  polarité automatique, période réfractaire), non validée cliniquement.

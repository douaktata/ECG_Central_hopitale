/* Centrale de surveillance cardiologique (USIC) – prototype pédagogique.

   Flux EMQX (topic de base = celui de la carte ESP32, par défaut ecg/esp32-test/stream) :
     <base>            ECG réel de la carte ESP32 + AD8232 (lit 104)       arduino/EMQX_Hybride
     <base>/spo2       SpO2 simulée du lit 104 (Wokwi)                     arduino/Wokwi_SpO2_EMQX
     <base>/wokwi/p1   patient simulé du lit 101 (ECG, FC, SpO2, rythme)    arduino/Wokwi_Hopital_EMQX
     <base>/wokwi/p2   lit 102
     <base>/wokwi/p3   lit 103
*/
"use strict";
(() => {
/* =====================================================================
   0. Outils
   ===================================================================== */
const $ = (id) => document.getElementById(id);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const p2 = (v) => String(v).padStart(2, "0");
const heureCourte = (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
const heureLongue = (d) => `${heureCourte(d)}:${p2(d.getSeconds())}`;
const dateFr = (d) => `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
const dateIso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const isoVersFr = (iso) => { if (!iso) return "—"; const [a, m, j] = iso.split("-"); return `${j}/${m}/${a}`; };
function duree(s) {
  s = Math.max(0, Math.round(s));
  if (s < 60) return `${s} s`;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h} h ${p2(m)} min` : `${m} min ${p2(r)} s`;
}
function age(iso) {
  if (!iso) return null;
  const n = new Date(iso + "T00:00:00"), a = new Date();
  let ans = a.getFullYear() - n.getFullYear();
  if (a.getMonth() < n.getMonth() || (a.getMonth() === n.getMonth() && a.getDate() < n.getDate())) ans--;
  return ans;
}
const ilYa = (jours) => { const d = new Date(); d.setDate(d.getDate() - jours); return dateIso(d); };
const stockage = {
  lire(cle, defaut) { try { const v = localStorage.getItem(cle); return v ? JSON.parse(v) : defaut; } catch (e) { return defaut; } },
  ecrire(cle, v) { try { localStorage.setItem(cle, JSON.stringify(v)); } catch (e) { /* navigation privée */ } },
};

/* =====================================================================
   1. Lits et dossiers (patients fictifs)
   ===================================================================== */
const DOSSIERS_DEFAUT = {
  p1: { nom: "BENSALAH", prenom: "Youssef", sexe: "M", naissance: "1958-03-12", groupe: "A+", ipp: "26-004817", poids: 82,
        allergie: "Pénicilline", motif: "Surveillance post-infarctus (SCA ST+), J3", medecin: "Dr S. Amrani", admission: ilYa(3) },
  p2: { nom: "HADDAD", prenom: "Leïla", sexe: "F", naissance: "1971-09-07", groupe: "O+", ipp: "26-005102", poids: 64,
        allergie: "", motif: "Palpitations — suspicion de FA paroxystique", medecin: "Dr K. Mansouri", admission: ilYa(1) },
  p3: { nom: "MOREL", prenom: "Henri", sexe: "M", naissance: "1944-01-22", groupe: "B+", ipp: "26-005239", poids: 71,
        allergie: "Produits iodés", motif: "Malaises — bradycardie, bilan de BAV", medecin: "Dr S. Amrani", admission: ilYa(2) },
  esp32: { nom: "PATIENT CAPTEUR", prenom: "Volontaire", sexe: "F", naissance: "2003-05-15", groupe: "Inconnu", ipp: "26-ESP032", poids: 60,
        allergie: "", motif: "Acquisition ECG réelle (AD8232) — validation du prototype", medecin: "Dr K. Mansouri", admission: ilYa(0) },
};
const LITS_DEF = [
  { id: "p1", chambre: "101", lettre: "A", source: "wokwi", canal: "wokwi/p1" },
  { id: "p2", chambre: "102", lettre: "A", source: "wokwi", canal: "wokwi/p2" },
  { id: "p3", chambre: "103", lettre: "A", source: "wokwi", canal: "wokwi/p3" },
  { id: "esp32", chambre: "104", lettre: "A", source: "esp32", canal: "" },
];
let dossiers = stockage.lire("centrale.dossiers", null) || {};
for (const id in DOSSIERS_DEFAUT) dossiers[id] = { ...DOSSIERS_DEFAUT[id], ...(dossiers[id] || {}) };

const SEUILS = { fcHaute: 120, fcTresHaute: 150, fcBasse: 50, fcTresBasse: 40, spo2Basse: 90, spo2TresBasse: 85 };
const PRIO = { urgence: 3, attention: 2, technique: 1 };
const NOM_PRIO = { urgence: "HAUTE", attention: "MOYENNE", technique: "TECHNIQUE", info: "INFO", fin: "FIN" };

/* =====================================================================
   2. Anneau d'affichage (balayage façon moniteur)
   ===================================================================== */
class Anneau {
  constructor(n) { this.n = Math.max(10, Math.round(n)); this.v = new Float32Array(this.n).fill(NaN); this.m = new Uint8Array(this.n); this.pos = 0; }
  pousser(v, m) { this.v[this.pos] = v; this.m[this.pos] = m; this.pos = (this.pos + 1) % this.n; }
}

/* =====================================================================
   3. Un lit : réception du signal, détection des ondes R, rythme, historique, alarmes
   ===================================================================== */
class Lit {
  constructor(def) {
    Object.assign(this, def);
    this.evenements = []; this.historique = []; this.episodes = []; this.actives = new Map();
    this.ui = {}; this.acquitte = false; this.eval = null;
    this.reinitialiser();
  }
  get dossier() { return dossiers[this.id]; }
  get libelle() { return `Chambre ${this.chambre}-${this.lettre}`; }
  get numero() { return `${this.chambre}-${this.lettre}`; }
  reinitialiser() {
    this.fs = 0; this.unite = ""; this.session = null; this.seq = null;
    this.tEcg = 0; this.tSpo2 = 0; this.tDebut = null; this.tBpmDeclare = 0;
    this.bpmDeclare = null; this.spo2 = null; this.rythmeDeclare = null; this.electrodes = false;
    this.paquets = 0; this.perdus = 0; this.nValides = 0; this.nInvalides = 0;
    this.nBattements = 0; this.nPrem = 0;
    this.nTotal = 0; this.file = []; this.debut = 0; this.lecture = 0; this.demarre = false; this.famine = 0;
    this.pics = []; this.ondesP = []; this.dernierRJoue = null;
    this.det = { base: 0, envP: 0, envN: 0, pol: 1, p1: NaN, p2: NaN, n: 0, trou: 0, dernierR: -1e9, ampR: 0 };
    this.rr = []; this.prem = []; this.candidat = false; this.tDernierR = -1e9;
    this.petit = null; this.grand = null; this.archive = null; this.archivePos = 0;
    this.gainPetit = 0; this.gainGrand = 0; this.bip = 0;
    // Analyse IA (service local ia/ia_ecg.py) : signal brut indexé par numéro d'échantillon
    this.iaBuf = null; this.rIA = []; this.iaDernier = -1; this.iaRecents = [];
    this.iaCompte = { N: 0, S: 0, V: 0, F: 0, Q: 0 };
  }

  /* ---- réception ---- */
  _configurer(fs, unite) {
    if (this.fs === fs && this.unite === unite) return;
    this.fs = fs; this.unite = unite;
    this.petit = new Anneau(fs * 5); this.grand = new Anneau(fs * 10);
    this.archive = new Float32Array(fs * 20).fill(NaN); this.archivePos = 0;
    this.nTotal = 0; this.file = []; this.debut = 0; this.lecture = 0; this.demarre = false;
    this.pics = []; this.ondesP = []; this.rr = []; this.det.n = 0;
    this.iaBuf = new Float32Array(fs * 12).fill(NaN); this.rIA = []; this.iaDernier = -1; this.iaRecents = [];
  }
  ajouterEchantillons(vals, fs, unite, invalides) {
    const now = performance.now();
    this._configurer(fs, unite);
    if (!this.tDebut) this.tDebut = new Date();
    this.tEcg = now; this.paquets++;
    for (let k = 0; k < vals.length; k++) {
      const v = vals[k];
      if (Number.isFinite(v)) this.nValides++; else this.nInvalides++;
      this._detecter(v);
      this.file.push(v);
      this.archive[this.archivePos] = v; this.archivePos = (this.archivePos + 1) % this.archive.length;
      this.iaBuf[this.nTotal % this.iaBuf.length] = v;
      this.nTotal++;
    }
    this.electrodes = invalides > vals.length / 2;
    // onglet en arrière-plan ou gros retard : on rattrape le direct
    if (this.nTotal - this.lecture > 2.5 * fs) {
      this.lecture = this.nTotal - 0.4 * fs;
      this.pics = this.pics.filter((p) => p.idx >= this.lecture);
      this.ondesP = this.ondesP.filter((i) => i >= this.lecture);
      this.dernierRJoue = null;
    }
    const garde = Math.floor(this.lecture) - 5;
    if (garde - this.debut > fs * 4) { this.file.splice(0, garde - this.debut); this.debut = garde; }
  }
  trou(nb) {    // paquets perdus ou nouvelle session : on coupe le tracé
    const n = Math.min(nb, this.fs * 2);
    for (let i = 0; i < n; i++) { this._detecter(NaN); this.file.push(NaN); if (this.iaBuf) this.iaBuf[this.nTotal % this.iaBuf.length] = NaN; this.nTotal++; }
    this.det.dernierR = -1e9;
  }
  _detecter(v) {
    const d = this.det, fs = this.fs, idx = this.nTotal;
    if (!Number.isFinite(v)) {
      d.p1 = d.p2 = NaN;
      if (++d.trou > fs * 0.5) { d.n = 0; d.dernierR = -1e9; }
      return;
    }
    d.trou = 0;
    const a = d.n < fs * 0.5 ? 5 / fs : 1 - Math.exp(-1 / (fs * 2.5));
    d.base = d.n === 0 ? v : d.base + a * (v - d.base);
    d.n++;
    const x = v - d.base, dec = Math.exp(-1 / (fs * 3));
    d.envP = Math.max(d.envP * dec, x); d.envN = Math.max(d.envN * dec, -x);
    if (d.pol > 0 && d.envN > 1.4 * d.envP) d.pol = -1; else if (d.pol < 0 && d.envP > 1.4 * d.envN) d.pol = 1;   // polarité de l'onde R
    const y = d.pol * x, env = d.pol > 0 ? d.envP : d.envN;
    d.ampR *= Math.exp(-1 / (fs * 8));
    const seuil = d.ampR > 0.3 * env ? 0.5 * d.ampR : 0.45 * env;
    const med = this._rrMedian();
    const refractaire = Math.round(clamp(med ? 0.45 * med : 0.25, 0.22, 0.5) * fs);
    if (d.n > fs && env > 0 && d.p1 > seuil && d.p1 > d.p2 && d.p1 >= y && idx - 1 - d.dernierR >= refractaire) {
      const iR = idx - 1, rr = d.dernierR > 0 ? (iR - d.dernierR) / fs : null;
      d.dernierR = iR;
      d.ampR = d.ampR ? lerp(d.ampR, d.p1, 0.3) : d.p1;
      const prem = this._ajouterRR(rr, iR / fs);
      this.nBattements++;
      this.pics.push({ idx: iR, prem });
      this.ondesP.push(iR - Math.round(0.14 * fs));
      this.rIA.push(iR); if (this.rIA.length > 80) this.rIA.shift();
    }
    d.p2 = d.p1; d.p1 = y;
  }
  _rrMedian() { const r = this.rr.slice(-5).map((o) => o.rr).sort((a, b) => a - b); return r.length ? r[r.length >> 1] : 0; }
  _ajouterRR(rr, t) {
    if (t - this.tDernierR > 3.5) { this.rr = []; this.candidat = false; }
    this.tDernierR = t;
    if (rr == null || rr < 0.2 || rr > 3) return false;
    const med = this._rrMedian() || rr;
    const irr = this.irregularite();
    if (this.candidat && rr > 1.1 * med && this.rythmeDeclare !== "fa" && !(irr > 0.25)) { this.prem.push(t); this.nPrem++; }   // battement en avance puis pause compensatrice
    const premature = this.rr.length >= 3 && rr < 0.8 * med;
    this.candidat = premature;
    this.rr.push({ rr, t }); if (this.rr.length > 16) this.rr.shift();
    return premature;
  }
  _recents() {
    const der = this.rr.slice(-3).map((o) => o.rr).sort((a, b) => a - b), med = der[der.length >> 1] || 1;
    return this.rr.slice(-clamp(Math.round(8 / med), 3, 16)).map((o) => o.rr);
  }
  bpmMesure() {
    if (this.rr.length < 2 || this.nTotal / this.fs - this.tDernierR > 3.5) return null;
    const r = this._recents(); return 60 / (r.reduce((a, b) => a + b, 0) / r.length);
  }
  rrMoyen() { const r = this._recents(); return r.length >= 2 ? r.reduce((a, b) => a + b, 0) / r.length : null; }
  irregularite() {
    const r = this.rr.slice(-8).map((o) => o.rr); if (r.length < 6) return null;
    const m = r.reduce((a, b) => a + b, 0) / r.length;
    return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / r.length) / m;
  }
  prematures() { const t = this.nTotal / (this.fs || 1); this.prem = this.prem.filter((x) => t - x < 10); return this.prem.length; }

  /* ---- lecture régulière (environ 0,35 s de retard) pour l'affichage et le cœur 3D ---- */
  avancer(dt, surEvenement) {
    if (!this.fs) return;
    const retard = (this.nTotal - this.lecture) / this.fs;
    if (!this.demarre && retard >= 0.3) this.demarre = true;
    if (!this.demarre || retard <= 0) {
      this.famine += dt;
      if (this.famine > 1) {          // plus de données : le balayage continue sur un tracé vide
        this.demarre = false;
        const n = Math.round(dt * this.fs);
        for (let i = 0; i < n; i++) { this.petit.pousser(NaN, 0); this.grand.pousser(NaN, 0); }
      }
      return;
    }
    this.famine = 0;
    const vitesse = clamp(1 + (retard - 0.35) / 1.2, 0.7, 1.4);
    const fin = Math.min(this.nTotal, this.lecture + dt * this.fs * vitesse);
    for (let i = Math.floor(this.lecture); i < Math.floor(fin); i++) {
      while (this.ondesP.length && this.ondesP[0] <= i) { this.ondesP.shift(); surEvenement(this, { type: "P" }); }
      let marque = 0;
      while (this.pics.length && this.pics[0].idx <= i) {
        const p = this.pics.shift();
        const rr = this.dernierRJoue === null ? null : (p.idx - this.dernierRJoue) / this.fs;
        this.dernierRJoue = p.idx; marque = p.prem ? 2 : 1;
        surEvenement(this, { type: "R", rr, prem: p.prem });
      }
      const v = this.file[i - this.debut];
      this.petit.pousser(v ?? NaN, marque); this.grand.pousser(v ?? NaN, marque);
    }
    this.lecture = fin;
  }

  /* ---- évaluation clinique (seuils de pont.py : < 50 et > 120 bpm) ---- */
  evaluer() {
    const now = performance.now();
    const ecgFrais = this.tEcg && now - this.tEcg < 5000;
    const spo2Frais = this.tSpo2 && now - this.tSpo2 < 6000;
    const e = { code: "attente", alarmes: [], bpm: null, bpmSource: "", spo2: spo2Frais ? this.spo2 : null, donnees: false,
                brady: 0, tachy: 0, fa: false, extra: false, irregulier: false, titre: "En attente du flux", texte: "" };
    if (!this.tEcg && !this.tSpo2) {
      e.texte = this.source === "esp32" ? "Allumer la carte ESP32 (AD8232) et attendre « MQTT OK »." : "Lancer la simulation Wokwi de la centrale (3 patients).";
      return e;
    }
    if (this.tEcg && !ecgFrais) e.alarmes.push({ cle: "signal", prio: "technique", texte: "PERTE DU SIGNAL ECG" });
    if (ecgFrais && this.electrodes) e.alarmes.push({ cle: "electrodes", prio: "technique", texte: "ÉLECTRODES DÉCONNECTÉES" });
    if (ecgFrais && !this.electrodes) {
      const mesure = this.bpmMesure();
      const declare = this.bpmDeclare != null && now - this.tBpmDeclare < 5000 ? this.bpmDeclare : null;
      if (this.source === "esp32") { e.bpm = declare ?? mesure; e.bpmSource = declare != null ? "Estimée par l'ESP32 (QRS/RR)" : mesure != null ? "Estimée par la centrale" : "Estimation en cours…"; }
      else { e.bpm = mesure ?? declare; e.bpmSource = mesure != null ? "Mesurée sur l'ECG" : "Consigne Wokwi"; }
      const irr = this.irregularite(), prem = this.prematures();
      e.fa = this.rythmeDeclare === "fa";
      e.extra = !e.fa && (this.rythmeDeclare === "extrasystole" || prem >= 2);
      e.irregulier = !e.fa && !e.extra && irr != null && irr > 0.18;
      e.donnees = e.bpm != null;
    }
    const b = e.bpm != null ? Math.round(e.bpm) : null, s = e.spo2 != null ? Math.round(e.spo2) : null;
    if (b != null) {   // même alarme FC haute / basse, priorité rouge au-delà du seuil extrême
      if (b > SEUILS.fcTresHaute) e.alarmes.push({ cle: "fc_haute", prio: "urgence", texte: `TACHYCARDIE EXTRÊME ${b}` });
      else if (b > SEUILS.fcHaute) e.alarmes.push({ cle: "fc_haute", prio: "attention", texte: `FC HAUTE ${b} > ${SEUILS.fcHaute}` });
      if (b < SEUILS.fcTresBasse) e.alarmes.push({ cle: "fc_basse", prio: "urgence", texte: `BRADYCARDIE EXTRÊME ${b}` });
      else if (b < SEUILS.fcBasse) e.alarmes.push({ cle: "fc_basse", prio: "attention", texte: `FC BASSE ${b} < ${SEUILS.fcBasse}` });
    }
    if (e.fa) e.alarmes.push({ cle: "fa", prio: "attention", texte: "FIBRILLATION AURICULAIRE" });
    if (e.extra) e.alarmes.push({ cle: "esv", prio: "attention", texte: "EXTRASYSTOLES" });
    if (e.irregulier) e.alarmes.push({ cle: "irreg", prio: "attention", texte: "RYTHME IRRÉGULIER" });
    // Alarme jaune IA : au moins 2 battements S ou V (confiance ≥ IA_SEUIL) sur les 10 dernières secondes
    if (ecgFrais && !this.electrodes && ia.etat === "ok" && this.fs) {
      const r = this.iaRecents.filter((b) => b.idx > this.nTotal - 10 * this.fs);
      const nV = r.filter((b) => b.classe === "V").length, nS = r.filter((b) => b.classe === "S").length;
      if (nV + nS >= 2) e.alarmes.push({ cle: "ia", prio: "attention", texte: "IA : " + [nV && nV + " ESV", nS && nS + " ESSV"].filter(Boolean).join(" + ") + " / 10 s" });
    }
    if (s != null && s >= 0) {
      if (s < SEUILS.spo2TresBasse) e.alarmes.push({ cle: "spo2", prio: "urgence", texte: `DÉSATURATION SpO₂ ${s} %` });
      else if (s < SEUILS.spo2Basse) e.alarmes.push({ cle: "spo2", prio: "attention", texte: `SpO₂ BASSE ${s} < ${SEUILS.spo2Basse}` });
    }
    e.brutes = e.alarmes;
    e.alarmes = this._confirmer(e.alarmes);
    e.code = e.alarmes.length ? e.alarmes[0].prio : (e.donnees || s != null) ? "ok" : "attente";
    if (b != null) { e.brady = clamp((60 - b) / 22, 0, 1); e.tachy = clamp((b - 100) / 55, 0, 1); }
    this._textes(e);
    return e;
  }
  _textes(e) {
    const b = e.bpm;
    if (e.alarmes.some((a) => a.cle === "signal")) { e.titre = "Perte du signal"; e.texte = "Plus aucune donnée ECG depuis plus de 5 s : vérifier l'émetteur et le réseau."; return; }
    if (e.alarmes.some((a) => a.cle === "electrodes")) { e.titre = "Électrodes déconnectées"; e.texte = "Le module AD8232 signale des électrodes débranchées (LO+ / LO−)."; return; }
    if (!this.tEcg) { e.titre = "ECG non reçu"; e.texte = "Seule la SpO₂ arrive pour ce lit : allumer la carte ESP32 (AD8232)."; return; }
    if (b == null) { e.titre = "Analyse en cours"; e.texte = "Signal reçu, détection des battements en cours…"; return; }
    if (b < 40) { e.titre = "Bradycardie extrême"; e.texte = "Le cœur bat beaucoup trop lentement : chaque contraction est laborieuse, le débit sanguin chute et les organes manquent d'oxygène."; }
    else if (b < 50) { e.titre = "Bradycardie"; e.texte = "Le cœur bat trop lentement : il se dilate, se contracte lourdement et le débit sanguin diminue."; }
    else if (b < 60) { e.titre = "Fréquence basse"; e.texte = "Rythme un peu lent, à surveiller (normal chez un sportif au repos)."; }
    else if (b <= 100) { e.titre = "Rythme sinusal normal"; e.texte = "Le cœur se remplit puis se vide complètement à chaque battement."; }
    else if (b <= 120) { e.titre = "Fréquence élevée"; e.texte = "Le cœur accélère : il a moins de temps pour se remplir entre deux battements."; }
    else if (b <= 150) { e.titre = "Tachycardie"; e.texte = "Le cœur bat trop vite : il n'a plus le temps de se remplir, ses contractions deviennent faibles et il s'épuise."; }
    else { e.titre = "Tachycardie extrême"; e.texte = "Le cœur s'emballe : contractions très courtes et inefficaces, le muscle cardiaque manque d'oxygène."; }
    if (e.fa) { e.titre = "Fibrillation auriculaire" + (b > 110 ? " rapide" : b < 50 ? " lente" : ""); e.texte = "Les oreillettes tremblent au lieu de se contracter : les ventricules battent de façon irrégulière."; }
    else if (e.extra) { e.titre += " + extrasystoles"; e.texte += " Des battements prématurés apparaissent, suivis d'une pause."; }
    else if (e.irregulier) { e.titre += " — rythme irrégulier"; }
  }

  /* ---- alarmes : une condition doit durer 3 s pour déclencher, et disparaître 3 s pour finir
          (évite les alarmes en rafale quand la FC oscille autour d'un seuil, comme sur un vrai moniteur) ---- */
  _confirmer(brutes) {
    const now = performance.now(), D = 3000;
    this.vues = this.vues || new Map();
    for (const a of brutes) { const v = this.vues.get(a.cle); this.vues.set(a.cle, { a, depuis: v ? v.depuis : now, vu: now }); }
    const out = [];
    for (const [cle, v] of this.vues) {
      if (now - v.vu > D) { this.vues.delete(cle); continue; }
      if (this.actives.has(cle) || now - v.depuis >= (v.a.prio === "technique" ? 1000 : D)) out.push(v.a);
    }
    return out.sort((x, y) => PRIO[y.prio] - PRIO[x.prio]);
  }
  majAlarmes(e) {
    const maintenant = new Date(), vues = new Set();
    for (const a of e.alarmes) {
      vues.add(a.cle);
      const ep = this.actives.get(a.cle);
      if (!ep) {
        const nouv = { ...a, debut: maintenant, fin: null };
        this.actives.set(a.cle, nouv); this.episodes.push(nouv);
        this.journal(a.prio, a.texte);
        annoncer(`Chambre ${this.numero}, ${NOM_PRIO[a.prio].toLowerCase()} : ${a.texte}`);
        if (a.prio !== "technique") this.acquitte = false;
      } else if (PRIO[a.prio] > PRIO[ep.prio]) {      // aggravation : jaune -> rouge
        ep.prio = a.prio; ep.texte = a.texte;
        this.journal(a.prio, "Aggravation : " + a.texte); this.acquitte = false;
        annoncer(`Chambre ${this.numero}, aggravation : ${a.texte}`);
      }
    }
    for (const [cle, ep] of this.actives) if (!vues.has(cle)) {
      ep.fin = maintenant; this.actives.delete(cle);
      this.journal("fin", `Fin : ${ep.texte} (${duree((ep.fin - ep.debut) / 1000)})`);
    }
  }
  journal(prio, texte) {
    this.evenements.unshift({ t: new Date(), prio, texte });
    if (this.evenements.length > 300) this.evenements.pop();
    if (lit === this) dessinerJournal();
  }
  enregistrerSeconde() {
    const e = this.eval; if (!e || (!this.tDebut && !this.tSpo2)) return;
    this.historique.push({ t: Date.now(), bpm: e.bpm, spo2: e.spo2, code: e.code, fa: e.fa, extra: e.extra });
    if (this.historique.length > 4 * 3600) this.historique.shift();
  }
}
const lits = LITS_DEF.map((d) => new Lit(d));
const litParId = Object.fromEntries(lits.map((l) => [l.id, l]));
let lit = null;   // lit affiché dans la vue patient

/* =====================================================================
   4. Réception MQTT (même format que les firmwares) + validation
   ===================================================================== */
let base = "ecg/esp32-test/stream";
let messagesRecus = 0;
const estEntier32 = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;

function recevoir(topic, texte) {
  if (texte.length > 16384) return;
  let f; try { f = JSON.parse(texte); } catch (e) { return; }
  if (!f || typeof f !== "object" || Array.isArray(f)) return;
  messagesRecus++;
  if (topic === base) return recevoirEsp32(f);
  if (topic === base + "/spo2") return recevoirSpo2(f);
  const m = topic.startsWith(base + "/wokwi/") && topic.slice(base.length + 7);
  if (m && litParId[m] && litParId[m].source === "wokwi") recevoirWokwi(litParId[m], f);
}
function sequence(l, f, taille) {
  if (typeof f.session !== "string" || !f.session || f.session.length > 80 || !estEntier32(f.seq)) return false;
  if (l.session === f.session && l.seq !== null) {
    const avance = (f.seq - l.seq) >>> 0;
    if (!avance || avance >= 0x80000000) return false;          // doublon ou paquet ancien
    if (avance > 1) { l.perdus += avance - 1; l.trou((avance - 1) * taille); }
  } else if (l.session !== null) { l.trou(Math.round(l.fs * 0.5)); l.journal("info", "Nouvelle session de l'émetteur"); }
  else l.journal("info", l.source === "esp32" ? "Premières données de la carte ESP32" : "Premières données Wokwi");
  l.session = f.session; l.seq = f.seq;
  return true;
}
function recevoirWokwi(l, f) {
  if (f.kind !== "ecg" || f.source !== "wokwi" || f.simulation !== true || f.patient !== l.id) return;
  if (!Array.isArray(f.ecg) || f.ecg.length < 1 || f.ecg.length > 200 || !f.ecg.every((v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 100)) return;
  if (!Number.isFinite(f.dt_ms) || f.dt_ms < 2 || f.dt_ms > 100 || !Number.isFinite(f.bpm) || f.bpm < 1 || f.bpm > 300) return;
  const fs = Math.round(1000 / f.dt_ms);
  if (l.fs && l.fs !== fs) l.session = null;
  if (!l.fs) l._configurer(fs, "mV");
  if (!sequence(l, f, f.ecg.length)) return;
  l.ajouterEchantillons(f.ecg, fs, "mV", 0);
  l.bpmDeclare = f.bpm; l.tBpmDeclare = performance.now();
  l.rythmeDeclare = ["normal", "fa", "extrasystole"].includes(f.rythme) ? f.rythme : null;
  if (Number.isFinite(f.spo2) && f.spo2 >= 0 && f.spo2 <= 100) { l.spo2 = f.spo2; l.tSpo2 = performance.now(); }
}
function recevoirEsp32(f) {
  const l = litParId.esp32;
  // Le lit 104 n'accepte que l'ECG réel : l'ancienne simulation Wokwi du même topic est ignorée.
  if (f.kind !== "ecg" || f.source !== "AD8232" || f.simulation !== false || !Array.isArray(f.ecg)) return;
  if (f.ecg.length < 1 || f.ecg.length > 200 || !f.ecg.every((v) => v === null || (typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 1e6))) return;
  if (!Number.isFinite(f.dt_ms) || f.dt_ms < 1 || f.dt_ms > 100) return;
  const fs = Math.round(1000 / f.dt_ms);
  if (l.fs && l.fs !== fs) l.session = null;
  if (!l.fs) l._configurer(fs, "adc");
  if (!sequence(l, f, f.ecg.length)) return;
  const flags = Array.isArray(f.flags) && f.flags.length === f.ecg.length ? f.flags : null;
  const electrodes = flags ? flags.filter((x) => x & 1).length : 0;
  l.ajouterEchantillons(f.ecg.map((v) => (v === null ? NaN : v)), fs, "adc", electrodes);
  if (f.bpm_valid === true && Number.isFinite(f.bpm) && f.bpm >= 30 && f.bpm <= 250) { l.bpmDeclare = f.bpm; l.tBpmDeclare = performance.now(); }
  l.rythmeDeclare = null;
}
function recevoirSpo2(f) {
  const l = litParId.esp32;
  if (f.kind !== "spo2" || !Number.isFinite(f.spo2) || f.spo2 < 0 || f.spo2 > 100) return;
  l.spo2 = f.spo2; l.tSpo2 = performance.now();
  if (!l.tDebut) l.tDebut = new Date();
}

/* =====================================================================
   5. Connexion EMQX (MQTT.js sur WebSocket sécurisé)
   ===================================================================== */
let client = null, demo = false, reseauEtat = "attente";
const CONNEXION_DEFAUT = { url: "wss://b90f6686.ala.dedicated.aws.emqxcloud.com:8084/mqtt", topic: "ecg/esp32-test/stream" };
function normaliserAdresseConnexion(valeur) {
  let u; try { u = new URL(valeur.trim()); } catch (e) { return null; }
  if (!/^wss?:$/.test(u.protocol)) return null;
  // Ce déploiement utilise WSS sur 8084, avec le chemin /mqtt.
  const defaut = new URL(CONNEXION_DEFAUT.url);
  if ([defaut.hostname, "s66601c6.ala.dedicated.aws.emqxcloud.com", "ss66601c6.ala.dedicated.aws.emqxcloud.com"].includes(u.hostname)) {
    u.hostname = defaut.hostname;
    if (u.protocol === "wss:" && !u.port) u.port = defaut.port;
    if (u.pathname === "/") u.pathname = defaut.pathname;
  }
  return u.href;
}
function topicsAbonnement() { return [base, base + "/spo2", ...LITS_DEF.filter((d) => d.canal).map((d) => base + "/" + d.canal)]; }

function etatReseau(etat, texte) {
  reseauEtat = etat;
  const r = $("reseau"); r.className = "reseau " + (etat === "ok" ? "ok" : etat === "ko" ? "ko" : "");
  r.querySelector("span").textContent = texte;
}
function messageConnexion(t, erreur) { $("cMessage").textContent = t; $("cMessage").classList.toggle("erreur", !!erreur); }

function connecter(url, user, pass, topic) {
  if (!window.mqtt) { messageConnexion("Bibliothèque MQTT introuvable : garder le dossier vendor/ à côté de hopital.html.", true); return; }
  base = topic;
  const id = "centrale-usic-" + crypto.getRandomValues(new Uint32Array(1))[0].toString(16);
  let ouvert = false;
  $("cOk").disabled = true; messageConnexion("Connexion au serveur de télémétrie…");
  const c = window.mqtt.connect(url, { clientId: id, username: user, password: pass, protocolVersion: 4, clean: true,
    reconnectPeriod: 4000, connectTimeout: 10000, resubscribe: true, queueQoSZero: false });
  client = c;
  const echec = (t) => { if (client === c) client = null; c.end(true); $("cOk").disabled = false; messageConnexion(t, true); };
  c.on("connect", () => {
    if (client !== c) return;
    c.subscribe(topicsAbonnement(), { qos: 0 }, (err, accordes) => {
      if (client !== c) return;
      if (err) { if (!ouvert) echec("Abonnement refusé par le serveur."); return; }
      const refuses = (accordes || []).filter((g) => g.qos === 128).map((g) => g.topic);
      const nbCanaux = topicsAbonnement().length;
      etatReseau("ok", refuses.length ? `EMQX · ${nbCanaux - refuses.length}/${nbCanaux} canaux` : "EMQX · connecté");
      if (refuses.length) lits[0].journal("technique", "Canaux refusés par les ACL EMQX : " + refuses.join(", "));
      if (!ouvert) { ouvert = true; $("cPass").value = ""; ouvrirAppli(); }
      else for (const l of lits) l.journal("info", "Reconnexion au serveur de télémétrie");
    });
  });
  c.on("message", (t, payload, paquet) => { if (client === c && !(paquet && paquet.retain)) recevoir(t, payload.toString()); });
  c.on("reconnect", () => { if (client === c && ouvert) etatReseau("ko", "Reconnexion…"); });
  c.on("offline", () => { if (client === c && ouvert) etatReseau("ko", "Réseau interrompu"); });
  c.on("close", () => {
    if (client !== c) return;
    if (!ouvert) echec(`Connexion impossible à ${url}. Vérifier le nom du serveur, le port WebSocket sécurisé et le chemin /mqtt dans EMQX.`);
    else etatReseau("ko", "Connexion perdue");
  });
  c.on("error", (err) => {
    if (client !== c) return;
    if (err && (err.code === 4 || err.code === 5 || /not authori[sz]ed|bad user/i.test(err.message || ""))) {
      if (ouvert) { quitter(); }
      echec("Identifiants MQTT refusés : utiliser l'utilisateur créé dans EMQX > Access Control.");
    }
  });
}

/* =====================================================================
   6. Démonstration sans réseau : mêmes messages JSON que les firmwares
   ===================================================================== */
class SimPatient {
  constructor(id, bpm, spo2, rythme) {
    Object.assign(this, { id, bpm, spo2, rythme, electrodes: false, coupe: false });
    this.session = Math.random().toString(16).slice(2, 10); this.seq = 0;
    this.sinceR = Math.random() * 0.8; this.rrCur = 60 / bpm; this.rrNext = 60 / bpm; this.pCur = this.pNext = true;
    this.beats = 0; this.fib = 0; this.t = 0;
  }
  static g(t, c, w, a) { const d = (t - c) / w; return a * Math.exp(-0.5 * d * d); }
  static battement(t, rr, p) {
    if (t < -0.35 || t > 0.75) return 0;
    const g = SimPatient.g;
    return g(t, -0.028, 0.008, -0.10) + g(t, 0, 0.010, 1.10) + g(t, 0.026, 0.009, -0.28) + g(t, 0.26 * Math.sqrt(rr), 0.045, 0.32) + (p ? g(t, -0.16, 0.024, 0.14) : 0);
  }
  prochainRR() {
    const b = 60 / this.bpm; this.beats++;
    if (this.rythme === "fa") return b * (0.55 + Math.random() * 0.9);
    if (this.rythme === "extrasystole") { const k = this.beats % 5; if (k === 3) return b * 0.58; if (k === 4) return b * 1.42; }
    return b * (1 + (Math.random() - 0.5) * 0.03);
  }
  echantillon(dt) {
    this.sinceR += dt; this.t += dt;
    if (this.sinceR >= this.rrCur) { this.sinceR -= this.rrCur; this.rrCur = this.rrNext; this.pCur = this.pNext; this.rrNext = this.prochainRR(); this.pNext = this.rythme !== "fa"; }
    let v = SimPatient.battement(this.sinceR, this.rrCur, this.pCur) + SimPatient.battement(this.sinceR - this.rrCur, this.rrNext, this.pNext);
    if (this.rythme === "fa") { this.fib += dt; v += 0.045 * Math.sin(2 * Math.PI * 6.3 * this.fib) + 0.025 * Math.sin(2 * Math.PI * 8.9 * this.fib + 1.3); }
    return v + 0.035 * Math.sin(2 * Math.PI * 0.22 * this.t) + (Math.random() - 0.5) * 0.02;
  }
}
const sim = { patients: {}, timers: [], t0: performance.now() };
function demarrerDemo() {
  demo = true; base = CONNEXION_DEFAUT.topic;
  sim.patients = { p1: new SimPatient("p1", 78, 97, "normal"), p2: new SimPatient("p2", 128, 94, "fa"),
                   p3: new SimPatient("p3", 37, 91, "normal"), esp32: new SimPatient("esp32", 68, 98, "normal") };
  const ms = () => Math.round(performance.now() - sim.t0);
  sim.timers.push(setInterval(() => {     // Wokwi : 20 points à 100 Hz toutes les 200 ms
    for (const id of ["p1", "p2", "p3"]) {
      const s = sim.patients[id]; if (s.coupe) continue;
      const ecg = Array.from({ length: 20 }, () => +s.echantillon(0.01).toFixed(3));
      recevoir(`${base}/wokwi/${id}`, JSON.stringify({ kind: "ecg", source: "wokwi", simulation: true, patient: id, session: s.session, seq: s.seq++,
        t0_ms: ms(), dt_ms: 10, bpm: s.bpm, spo2: s.spo2, rythme: s.rythme, ecg_unit: "mV", ecg }));
    }
  }, 200));
  sim.timers.push(setInterval(() => {     // carte ESP32 : 20 points à 200 Hz toutes les 100 ms, unités ADC
    const s = sim.patients.esp32; if (s.coupe) return;
    const vals = Array.from({ length: 20 }, () => s.echantillon(0.005));
    const ecg = s.electrodes ? vals.map(() => null) : vals.map((v) => +(v * 520 + (Math.random() - 0.5) * 12).toFixed(3));
    const valide = !s.electrodes && s.rythme === "normal";
    recevoir(base, JSON.stringify({ kind: "ecg", source: "AD8232", simulation: false, session: s.session, seq: s.seq++, t0_ms: ms(), dt_ms: 5,
      bpm: valide ? +(s.bpm + (Math.random() - 0.5) * 2).toFixed(1) : null, bpm_valid: valide, bpm_status: valide ? "estimated" : s.electrodes ? "learning" : "unstable",
      bpm_method: "qrs_rr_v1", bpm_intervals: valide ? 3 : 0, bpm_age_ms: 200, ecg_unit: "adc", ecg,
      sample_offsets_ms: ecg.map((_, i) => i * 5), flags: ecg.map((v) => (v === null ? 1 : 0)), dropped_frames: 0 }));
  }, 100));
  sim.timers.push(setInterval(() => {     // SpO2 du lit 104 (sketch Wokwi_SpO2_EMQX)
    const s = sim.patients.esp32; if (s.coupe) return;
    recevoir(base + "/spo2", JSON.stringify({ kind: "spo2", source: "wokwi", simulation: true, session: "spo2demo", seq: s.seq, spo2: s.spo2 }));
  }, 1000));
  etatReseau("ok", "Démonstration locale");
  $("bandeauDemo").hidden = false;
  ouvrirAppli();
}
function majCommandesDemo() {
  const box = $("demoCommandes"); box.hidden = !demo || !lit;
  if (box.hidden) return;
  const s = sim.patients[lit.id];
  $("dFc").value = s.bpm; $("dFcV").textContent = s.bpm + " bpm";
  $("dSpo2").value = s.spo2; $("dSpo2V").textContent = s.spo2 + " %";
  for (const b of $("dRythme").children) b.classList.toggle("actif", b.dataset.r === s.rythme);
  $("dElectrodes").hidden = lit.source !== "esp32";
  $("dElectrodes").textContent = s.electrodes ? "Rebrancher les électrodes" : "Débrancher les électrodes";
  $("dCoupure").textContent = s.coupe ? "Rétablir le flux" : "Couper le flux";
}
$("dFc").addEventListener("input", (e) => { sim.patients[lit.id].bpm = +e.target.value; $("dFcV").textContent = e.target.value + " bpm"; });
$("dSpo2").addEventListener("input", (e) => { sim.patients[lit.id].spo2 = +e.target.value; $("dSpo2V").textContent = e.target.value + " %"; });
$("dRythme").addEventListener("click", (e) => { const r = e.target.dataset.r; if (r) { sim.patients[lit.id].rythme = r; majCommandesDemo(); } });
$("dElectrodes").addEventListener("click", () => { const s = sim.patients[lit.id]; s.electrodes = !s.electrodes; majCommandesDemo(); });
$("dCoupure").addEventListener("click", () => { const s = sim.patients[lit.id]; s.coupe = !s.coupe; majCommandesDemo(); });

/* =====================================================================
   7. Son : bip QRS (hauteur selon la SpO2, comme les moniteurs) et alarmes
   ===================================================================== */
const son = { ctx: null, actif: false, pauseJusqua: 0, dernierRouge: 0, dernierJaune: 0 };
function bip(freq, debut, longueur, volume = 0.12) {
  const c = son.ctx; if (!c) return;
  const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + debut;
  o.type = "sine"; o.frequency.value = freq;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(volume, t + 0.01); g.gain.setValueAtTime(volume, t + longueur - 0.02); g.gain.linearRampToValueAtTime(0, t + longueur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + longueur + 0.02);
}
function bipQRS(spo2) { if (son.actif) bip(spo2 ? 520 + (clamp(spo2, 80, 100) - 80) * 18 : 700, 0, 0.07, 0.06); }
function sonAlarmes() {
  if (!son.actif || performance.now() < son.pauseJusqua) return;
  const non = lits.filter((l) => l.eval && !l.acquitte);
  const now = performance.now();
  if (non.some((l) => l.eval.code === "urgence") && now - son.dernierRouge > 5000) {
    son.dernierRouge = now;     // priorité haute : 3 + 2 impulsions rapides
    [0, 0.16, 0.32, 0.7, 0.86].forEach((d, i) => bip(i % 2 ? 988 : 880, d, 0.12, 0.16));
  } else if (non.some((l) => l.eval.code === "attention") && now - son.dernierJaune > 10000) {
    son.dernierJaune = now;     // priorité moyenne : 3 impulsions plus lentes
    [0, 0.3, 0.6].forEach((d) => bip(660, d, 0.18, 0.12));
  }
}
$("btnSon").addEventListener("click", () => {
  if (!son.ctx) { try { son.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; } }
  son.ctx.resume(); son.actif = !son.actif;
  $("btnSon").setAttribute("aria-pressed", son.actif);
  $("btnSon").title = son.actif ? "Couper le son (alarmes et bip QRS)" : "Activer le son (alarmes et bip QRS)";
  majEtatSon();
  if (son.actif) bip(880, 0, 0.08);
});
function majEtatSon() {
  $("bandeauSon").hidden = son.actif;
  $("btnAlarmes").disabled = !son.actif;
  $("btnAlarmes").title = son.actif ? "Mettre les alarmes sonores en pause 2 minutes" : "Le son est coupé : activer d'abord le son";
}
$("bandeauSon").addEventListener("click", () => $("btnSon").click());
$("btnAlarmes").addEventListener("click", () => {
  son.pauseJusqua = performance.now() < son.pauseJusqua ? 0 : performance.now() + 120000;
  for (const l of lits) if (l.eval && l.eval.alarmes.length) l.journal("info", son.pauseJusqua ? "Alarmes sonores en pause (2 min)" : "Fin de la pause des alarmes");
});

/* =====================================================================
   8. Interface : tuiles des lits, rail, vue patient
   ===================================================================== */
function construireTuiles() {
  const box = $("lits"), rail = $("rail");
  box.textContent = ""; rail.textContent = "";
  lits.forEach((l, i) => {
    const t = el("article", "lit n-attente");
    const ouvrir = el("button", "lit-ouvrir"); ouvrir.type = "button";
    const tete = el("div", "lit-tete");
    const num = el("div", "lit-numero"); num.append(el("b", "", l.numero));
    const pat = el("div", "lit-patient"); const nom = el("div", "lit-nom"); const det = el("div", "lit-detail");
    pat.append(nom, det);
    const src = el("span", "source " + l.source, l.source === "esp32" ? "CAPTEUR RÉEL" : "SIMULÉ");
    src.title = l.source === "esp32" ? "ECG réel : carte ESP32 + capteur AD8232" : "Patient simulé par Wokwi";
    tete.append(num, pat, src);
    const ecran = el("div", "lit-ecran");
    const statut = el("div", "lit-statut"); const msg = el("span", "msg", "EN ATTENTE DU FLUX");
    const acq = el("button", "lit-acq", "Acquitter"); acq.type = "button"; acq.hidden = true;
    const lettre = el("span", "derivation", "DÉRIV. II"); lettre.title = "Dérivation ECG affichée";
    statut.append(msg, acq, lettre);
    acq.addEventListener("click", (ev) => { ev.stopPropagation(); acquitter(l); });
    const trace = el("canvas", "lit-trace");
    const vals = el("div", "lit-valeurs");
    const fcT = el("div", "lit-fc-tete"); fcT.append(el("span", "", "FC"), el("span", "lit-bip", "♥"));
    const fc = el("div", "lit-fc", "--");
    const spT = el("div", "lit-spo2-tete"); spT.append(el("span", "", "SpO₂"), el("span", "", "%"));
    const sp = el("div", "lit-spo2", "--");
    vals.append(fcT, fc, spT, sp);
    ecran.append(statut, trace, vals);
    const pied = el("div", "lit-pied"); const motif = el("span", "motif"); const iaB = el("span", "ia-badge"); const age = el("span", "age mono", "—");
    pied.append(motif, iaB, age);
    t.append(ouvrir, tete, ecran, pied);
    ouvrir.addEventListener("click", () => ouvrirLit(l));
    box.appendChild(t);

    const r = el("button", "rail-lit n-attente"); r.type = "button";
    const rn = el("span", "num", l.numero), rnom = el("span", "nom"), rfc = el("span", "fc", "--");
    r.append(rn, rnom, rfc); r.title = `Touche ${i + 1}`;
    r.addEventListener("click", () => ouvrirLit(l));
    rail.appendChild(r);
    l.ui = { tuile: t, ouvrir, acq, nom, det, msg, trace, fc, sp, motif, iaB, age, bipEl: fcT.lastChild, rail: r, rnom, rfc };
  });
  majIdentites();
}
function majIdentites() {
  for (const l of lits) {
    const d = l.dossier, a = age(d.naissance);
    l.ui.nom.textContent = ""; l.ui.nom.append(d.nom + " ", el("span", "", d.prenom || ""));
    l.ui.det.textContent = `${d.sexe === "F" ? "F" : "M"} · ${a != null ? a + " ans" : "âge ?"} · IPP ${d.ipp}`;
    l.ui.motif.textContent = d.motif; l.ui.motif.title = d.motif;
    l.ui.rnom.textContent = d.nom;
  }
  if (lit) majDossier();
}
function majDossier() {
  const d = lit.dossier, a = age(d.naissance);
  $("pNom").textContent = d.nom; $("pPrenom").textContent = d.prenom || "";
  $("pSexeAge").textContent = `${d.sexe === "F" ? "Femme" : "Homme"}, ${a != null ? a + " ans" : "âge inconnu"}`;
  $("pNaissance").textContent = isoVersFr(d.naissance); $("pIpp").textContent = d.ipp || "—";
  $("pGroupe").textContent = d.groupe || "—"; $("pPoids").textContent = d.poids ? d.poids + " kg" : "—";
  $("pChambre").textContent = `${lit.chambre}-${lit.lettre}`;
  const allergie = (d.allergie || "").trim();
  $("pAllergie").textContent = allergie ? "⚠ Allergie : " + allergie : "Aucune allergie connue";
  $("pAllergie").classList.toggle("oui", !!allergie);
  $("bracelet").classList.toggle("allergique", !!allergie);
  $("pMotif").textContent = d.motif || "—"; $("pMotif").title = d.motif || "";
  $("pMedecin").textContent = d.medecin || "—"; $("pAdmission").textContent = isoVersFr(d.admission);
  $("pSource").textContent = lit.source === "esp32" ? "ESP32 + AD8232 (réel)" : "Wokwi (simulation)";
  $("arianeLit").textContent = `${lit.libelle} — ${d.nom} ${d.prenom || ""}`;
  dessinerCodeBarre($("pCodeBarre"), (d.ipp || "000").toUpperCase());
}
// Code 39 (lisible par une douchette) à partir de l'IPP
const CODE39 = { "0": "000110100", "1": "100100001", "2": "001100001", "3": "101100000", "4": "000110001", "5": "100110000", "6": "001110000",
  "7": "000100101", "8": "100100100", "9": "001100100", A: "100001001", B: "001001001", C: "101001000", D: "000011001", E: "100011000",
  F: "001011000", G: "000001101", H: "100001100", I: "001001100", J: "000011100", K: "100000011", L: "001000011", M: "101000010",
  N: "000010011", O: "100010010", P: "001010010", Q: "000000111", R: "100000110", S: "001000110", T: "000010110", U: "110000001",
  V: "011000001", W: "111000000", X: "010010001", Y: "110010000", Z: "011010000", "-": "010000101", ".": "110000100", " ": "011000100", "*": "010010100" };
function dessinerCodeBarre(svg, texte) {
  const mots = ("*" + texte.replace(/[^0-9A-Z.\- ]/g, "-") + "*").split("");
  const barres = []; let x = 0;
  for (const c of mots) {
    const motif = CODE39[c];
    for (let i = 0; i < 9; i++) { const w = motif[i] === "1" ? 2.5 : 1; if (i % 2 === 0) barres.push([x, w]); x += w; }
    x += 1;
  }
  svg.setAttribute("viewBox", `0 0 ${x} 34`);
  svg.innerHTML = barres.map(([bx, w]) => `<rect x="${bx}" y="0" width="${w}" height="34" fill="#12222e"/>`).join("");
}

function ouvrirLit(l) {
  lit = l;
  $("vueCentrale").hidden = true; $("vuePatient").hidden = false; $("arianeLit").hidden = false;
  for (const x of lits) x.ui.rail.classList.toggle("actif", x === l);
  majDossier(); dessinerJournal(); majCommandesDemo();
  $("rMessage").textContent = ""; $("rObservation").value = l.observation || "";
  if (coeur3d) coeur3d.reinitialiser(l.eval);
  window.scrollTo({ top: 0 });
}
function ouvrirCentrale() {
  if (lit) lit.observation = $("rObservation").value;
  lit = null;
  $("vueCentrale").hidden = false; $("vuePatient").hidden = true; $("arianeLit").hidden = true;
}
$("arianeCentrale").addEventListener("click", (e) => { e.preventDefault(); ouvrirCentrale(); });
document.addEventListener("keydown", (e) => {
  if ($("appli").hidden || e.target.closest("input, textarea, select, dialog")) return;
  if (e.key === "Escape") ouvrirCentrale();
  const k = e.key.toLowerCase();
  if (k === "a" && !e.ctrlKey && !e.metaKey) acquitter(lit || litLePlusUrgent());
  if (k === "u" && !e.ctrlKey && !e.metaKey) { const l = litLePlusUrgent(); if (l) ouvrirLit(l); }
  const n = parseInt(e.key, 10); if (n >= 1 && n <= lits.length) ouvrirLit(lits[n - 1]);
});
function acquitter(l, origine = "") {
  if (!l || l.acquitte || !l.eval || !l.eval.alarmes.some((a) => a.prio !== "technique")) return;
  l.acquitte = true; l.journal("info", "Alarme acquittée" + origine);
  annoncer(`Chambre ${l.numero} : alarme acquittée`);
}
function litLePlusUrgent() {
  const rang = { urgence: 3, attention: 2, technique: 1 };
  return lits.filter((l) => l.eval && rang[l.eval.code]).sort((a, b) => (a.acquitte - b.acquitte) || rang[b.eval.code] - rang[a.eval.code])[0] || null;
}
function annoncer(texte) { const a = $("annonceAlarmes"); a.textContent = ""; requestAnimationFrame(() => { a.textContent = texte; }); }
$("btnAcquitter").addEventListener("click", () => acquitter(lit));

// Dossier administratif
$("btnModifier").addEventListener("click", () => {
  const d = lit.dossier;
  $("dChambre").textContent = lit.libelle;
  for (const [k, id] of [["nom", "fNom"], ["prenom", "fPrenom"], ["sexe", "fSexe"], ["naissance", "fNaissance"], ["groupe", "fGroupe"], ["ipp", "fIpp"],
                         ["poids", "fPoids"], ["allergie", "fAllergie"], ["motif", "fMotif"], ["medecin", "fMedecin"], ["admission", "fAdmission"]]) $(id).value = d[k] ?? "";
  $("dlgDossier").showModal();
});
$("dlgDossier").addEventListener("close", () => {
  if ($("dlgDossier").returnValue !== "ok" || !lit) return;
  const d = lit.dossier;
  for (const [k, id] of [["nom", "fNom"], ["prenom", "fPrenom"], ["sexe", "fSexe"], ["naissance", "fNaissance"], ["groupe", "fGroupe"], ["ipp", "fIpp"],
                         ["allergie", "fAllergie"], ["motif", "fMotif"], ["medecin", "fMedecin"], ["admission", "fAdmission"]]) d[k] = $(id).value.trim();
  d.nom = d.nom.toUpperCase(); d.poids = +$("fPoids").value || null;
  stockage.ecrire("centrale.dossiers", dossiers);
  lit.journal("info", "Dossier administratif modifié");
  majIdentites();
});

/* ---------- Mise à jour périodique des valeurs ---------- */
const TXT_CODE = { attente: "EN ATTENTE DU FLUX", ok: "", technique: "", attention: "", urgence: "" };
function majValeurs() {
  const now = performance.now();
  let nbFlux = 0, nbRouge = 0, nbJaune = 0, nbTech = 0, acqRouge = 0, acqJaune = 0;
  for (const l of lits) {
    const e = l.evaluer(); l.eval = e; l.majAlarmes(e);
    const u = l.ui, code = e.code;
    if (l.tEcg && now - l.tEcg < 5000) nbFlux++;
    if (code === "urgence") { nbRouge++; if (l.acquitte) acqRouge++; }
    if (code === "attention") { nbJaune++; if (l.acquitte) acqJaune++; }
    if (code === "technique") nbTech++;
    const alFc = e.alarmes.find((a) => a.cle === "fc_haute" || a.cle === "fc_basse"), alSp = e.alarmes.find((a) => a.cle === "spo2");
    u.fc.className = "lit-fc" + (alFc ? (alFc.prio === "urgence" ? " alarme" : " alerte") : "");
    u.sp.className = "lit-spo2" + (alSp ? (alSp.prio === "urgence" ? " alarme" : " alerte") : "");
    u.acq.hidden = l.acquitte || !e.alarmes.some((a) => a.prio !== "technique");
    u.ouvrir.setAttribute("aria-label", `Ouvrir le dossier, chambre ${l.numero}, ${l.dossier.nom} ${l.dossier.prenom || ""}` + (e.alarmes.length ? `, alarme : ${e.alarmes.map((a) => a.texte).join(", ")}` : ""));
    const cls = "n-" + code + (l.acquitte ? " acquitte" : "");
    u.tuile.className = "lit " + cls; u.rail.className = "rail-lit " + cls + (l === lit ? " actif" : "");
    u.msg.textContent = e.alarmes.length ? e.alarmes.map((a) => a.texte).join(" · ") : code === "ok" ? (e.titre || "STABLE").toUpperCase() : TXT_CODE[code] || "";
    u.fc.textContent = e.bpm != null ? Math.round(e.bpm) : "--";
    u.sp.textContent = e.spo2 != null && e.spo2 >= 0 ? Math.round(e.spo2) : "--";
    u.rfc.textContent = e.bpm != null ? Math.round(e.bpm) : "--";
    const ri = resumeIA(l);
    u.iaB.textContent = ri.court; u.iaB.className = "ia-badge " + ri.code; u.iaB.title = ri.texte;
    const der = Math.max(l.tEcg, l.tSpo2);
    u.age.textContent = der ? (now - der < 2000 ? "● en direct" : "dernière donnée il y a " + duree((now - der) / 1000)) : "aucune donnée";
  }
  $("nbSurveilles").textContent = nbFlux; $("nbUrgence").textContent = nbRouge; $("nbAttention").textContent = nbJaune; $("nbTechnique").textContent = nbTech;
  $("nbUrgenceTxt").textContent = "rouge" + (nbRouge > 1 ? "s" : "") + (acqRouge ? ` (${acqRouge} acquittée${acqRouge > 1 ? "s" : ""})` : "");
  $("nbAttentionTxt").textContent = "jaune" + (nbJaune > 1 ? "s" : "") + (acqJaune ? ` (${acqJaune} acquittée${acqJaune > 1 ? "s" : ""})` : "");
  document.querySelector(".c-urgence").classList.toggle("actif", nbRouge > 0);
  document.querySelector(".c-attention").classList.toggle("actif", nbJaune > 0);
  document.querySelector(".c-technique").classList.toggle("actif", nbTech > 0);
  const titre = "Centrale de surveillance – USIC · Hôpital Universitaire";
  document.title = nbRouge - acqRouge > 0 ? `● ${nbRouge - acqRouge} ALARME ROUGE · ${titre}` : nbJaune - acqJaune > 0 ? `● ${nbJaune - acqJaune} alarme jaune · ${titre}` : titre;
  const pause = son.pauseJusqua - now;
  $("btnAlarmes").classList.toggle("actif", pause > 0);
  $("btnAlarmesTxt").textContent = pause > 0 ? `Pause ${Math.floor(pause / 60000)}:${p2(Math.floor((pause % 60000) / 1000))}` : "Pause alarmes";
  if (lit) majMoniteur();
  sonAlarmes();
}
function majMoniteur() {
  const e = lit.eval, now = performance.now();
  const ba = $("bandeauAlarme");
  if (e.alarmes.length) {
    ba.hidden = false; ba.className = "bandeau-alarme " + e.alarmes[0].prio + (lit.acquitte ? " acquitte" : "");
    $("bandeauAlarmeTxt").textContent = e.alarmes.map((a) => a.texte).join(" · ");
    $("btnAcquitter").hidden = lit.acquitte || e.code === "technique";
  } else ba.hidden = true;
  $("fcValeur").textContent = e.bpm != null ? Math.round(e.bpm) : "--";
  $("spo2Valeur").textContent = e.spo2 != null && e.spo2 >= 0 ? Math.round(e.spo2) : "--";
  const alFc = e.alarmes.find((a) => a.cle === "fc_haute" || a.cle === "fc_basse");
  const alSp = e.alarmes.find((a) => a.cle === "spo2");
  $("moniteur").querySelector(".param-fc").className = "param param-fc" + (alFc ? (alFc.prio === "urgence" ? " alarme" : " alerte") : "");
  $("moniteur").querySelector(".param-spo2").className = "param param-spo2" + (alSp ? (alSp.prio === "urgence" ? " alarme" : " alerte") : "");
  $("fcSource").textContent = e.bpmSource || (lit.tEcg ? "—" : "Pas de signal ECG");
  $("spo2Source").textContent = e.spo2 == null ? (lit.source === "esp32" ? "Non reçue (sketch Wokwi SpO₂)" : "—") : lit.source === "esp32" ? "Simulée (Wokwi)" : "Simulée (potentiomètre Wokwi)";
  $("rythmeValeur").textContent = e.bpm == null ? (e.alarmes[0]?.texte ? "—" : "—") : e.fa ? "Fibrillation auriculaire" : e.extra ? "Sinusal + extrasystoles" : e.irregulier ? "Irrégulier" : e.bpm > 100 ? "Tachycardie sinusale" : e.bpm < 60 ? "Bradycardie sinusale" : "Sinusal";
  const rr = lit.rrMoyen(), irr = lit.irregularite();
  $("rrMoy").textContent = rr ? Math.round(rr * 1000) + " ms" : "—";
  $("irreg").textContent = irr != null ? Math.round(irr * 100) + " %" : "—";
  $("nbPrem").textContent = lit.fs ? lit.prematures() : "—";
  const ri = resumeIA(lit);
  $("iaValeur").textContent = ri.texte; $("iaValeur").className = "ia-ligne " + ri.code;
  $("moniteurPaquets").textContent = lit.paquets ? `Réception ${lit.fs} Hz · ${lit.perdus} paquet${lit.perdus > 1 ? "s" : ""} perdu${lit.perdus > 1 ? "s" : ""} sur ${lit.paquets}` : "Aucune donnée reçue";
  const der = Math.max(lit.tEcg, lit.tSpo2);
  $("moniteurAge").textContent = der ? "Dernière donnée : " + (now - der < 1500 ? "en direct" : duree((now - der) / 1000)) : "—";
  $("pDuree").textContent = lit.tDebut ? duree((Date.now() - lit.tDebut) / 1000) : "—";
  $("etatTitre").textContent = e.titre; $("etatTexte").textContent = e.texte;
  const couleur = e.code === "urgence" ? "#ff5a6e" : e.code === "attention" ? "#ffc533" : e.code === "technique" ? "#3fd0f0" : e.code === "ok" ? "#5fd38d" : "#8fa3b3";
  $("etatTitre").style.color = couleur;
  $("coeurInfo").textContent = e.bpm != null ? `FC ${Math.round(e.bpm)} bpm · ${lit.libelle}` : lit.libelle;
  $("ecgUnite").textContent = lit.unite === "mV" ? "25 mm/s · 10 mm/mV" : lit.unite === "adc" ? "25 mm/s · unités ADC, gain auto" : "25 mm/s";
}
function dessinerJournal() {
  if (!lit) return;
  const ol = $("journal"); ol.textContent = "";
  $("journalNb").textContent = lit.evenements.length;
  if (!lit.evenements.length) { ol.appendChild(el("li", "vide", "Aucun événement pour ce lit.")); return; }
  for (const ev of lit.evenements.slice(0, 120)) {
    const li = el("li"); const t = el("time", "", heureLongue(ev.t)); t.dateTime = ev.t.toISOString();
    li.append(t, el("span", "", ev.texte), el("span", "prio " + ev.prio, NOM_PRIO[ev.prio]));
    ol.appendChild(li);
  }
}

/* ---------- Tracés ECG ---------- */
function preparerCanvas(cv) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(cv.clientWidth * dpr)), h = Math.max(1, Math.round(cv.clientHeight * dpr));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  return { ctx: cv.getContext("2d"), w, h, dpr };
}
function enveloppe(a) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < a.n; i++) { const v = a.v[i]; if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  return hi > lo ? [lo, hi] : null;
}
// Balayage : le curseur avance de gauche à droite, un espace efface l'ancien tracé
function dessinerBalayage(ctx, w, h, a, o) {
  const N = a.n, trou = Math.round(N * 0.025);
  ctx.strokeStyle = o.couleur; ctx.lineWidth = o.epaisseur; ctx.lineJoin = "round";
  ctx.beginPath();
  let leve = true;
  for (let i = 0; i < N; i++) {
    const devant = (i - a.pos + N) % N;      // échantillons les plus anciens, juste devant le curseur
    const v = a.v[i];
    if (devant < trou || !Number.isFinite(v)) { leve = true; continue; }
    const x = (i / N) * w, y = o.Y(v);
    if (leve) { ctx.moveTo(x, y); leve = false; } else ctx.lineTo(x, y);
  }
  ctx.stroke();
  if (o.marques) for (let i = 0; i < N; i++) if (a.m[i]) {
    ctx.fillStyle = a.m[i] === 2 ? "#ffb02e" : "rgba(255,255,255,.45)";
    ctx.beginPath(); ctx.arc((i / N) * w, o.marques, 2.2 * (o.dpr || 1), 0, 6.283); ctx.fill();
  }
}
function dessinerTuile(l) {
  const { ctx, w, h, dpr } = preparerCanvas(l.ui.trace);
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(60,242,122,.06)"; ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 20 * dpr) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  if (!l.petit) return;
  const env = enveloppe(l.petit);
  if (env) l.gainPetit = l.gainPetit ? lerp(l.gainPetit, env[1] - env[0], 0.05) : env[1] - env[0];
  const g = l.gainPetit || 1, milieu = env ? (env[0] + env[1]) / 2 : 0;
  l.milieuPetit = l.milieuPetit == null ? milieu : lerp(l.milieuPetit, milieu, 0.05);
  const code = l.eval?.code;
  const couleur = code === "technique" || code === "attente" ? "#3f5566" : "#3cf27a";
  dessinerBalayage(ctx, w, h, l.petit, { couleur, epaisseur: 1.6 * dpr, Y: (v) => h * 0.55 - ((v - l.milieuPetit) / g) * h * 0.78 });
}
function dessinerEcgGrand() {
  const cv = $("ecgGrand"), { ctx, w, h, dpr } = preparerCanvas(cv);
  ctx.clearRect(0, 0, w, h);
  const mm = w / 250;                       // 10 s à 25 mm/s sur la largeur
  for (let i = 0, x = 0; x <= w; i++, x = i * mm) {
    ctx.strokeStyle = i % 5 ? "rgba(255,90,110,.07)" : "rgba(255,90,110,.18)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let i = 0, y = h; y >= 0; i++, y = h - i * mm) {
    ctx.strokeStyle = i % 5 ? "rgba(255,90,110,.07)" : "rgba(255,90,110,.18)";
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  if (!lit || !lit.grand) return;
  let Y;
  const base0 = h * 0.62;
  if (lit.unite === "mV") {
    const d = lit.det; lit.ligneGrand = lit.ligneGrand == null ? d.base : lerp(lit.ligneGrand, d.base, 0.02);
    Y = (v) => base0 - (v - lit.ligneGrand) * 10 * mm;      // vrai étalonnage 10 mm/mV
    ctx.strokeStyle = "#3cf27a"; ctx.lineWidth = 1.5 * dpr;       // impulsion d'étalonnage 1 mV
    ctx.beginPath(); ctx.moveTo(2 * mm, base0); ctx.lineTo(3 * mm, base0); ctx.lineTo(3 * mm, base0 - 10 * mm); ctx.lineTo(8 * mm, base0 - 10 * mm); ctx.lineTo(8 * mm, base0); ctx.lineTo(9 * mm, base0); ctx.stroke();
  } else {
    const env = enveloppe(lit.grand);
    if (env) lit.gainGrand = lit.gainGrand ? lerp(lit.gainGrand, env[1] - env[0], 0.03) : env[1] - env[0];
    const milieu = env ? (env[0] + env[1]) / 2 : 0;
    lit.milieuGrand = lit.milieuGrand == null ? milieu : lerp(lit.milieuGrand, milieu, 0.03);
    Y = (v) => h * 0.55 - ((v - lit.milieuGrand) / (lit.gainGrand || 1)) * h * 0.75;
  }
  ctx.shadowColor = "#3cf27a"; ctx.shadowBlur = 4 * dpr;
  dessinerBalayage(ctx, w, h, lit.grand, { couleur: lit.eval?.code === "technique" ? "#3f5566" : "#3cf27a", epaisseur: 1.8 * dpr, Y, marques: 10 * dpr, dpr });
  ctx.shadowBlur = 0;
}

/* ---------- Tendances ---------- */
let tendanceMin = 5;
$("tendanceDuree").addEventListener("click", (e) => {
  const m = +e.target.dataset.min; if (!m) return; tendanceMin = m;
  for (const b of $("tendanceDuree").children) b.classList.toggle("actif", b === e.target);
  dessinerTendance();
});
function dessinerTendance() {
  if (!lit) return;
  const { ctx, w, h, dpr } = preparerCanvas($("tendance"));
  ctx.clearRect(0, 0, w, h);
  const g = 34 * dpr, d = 34 * dpr, hautM = 8 * dpr, basM = 20 * dpr;
  const L = w - g - d, H = h - hautM - basM, fin = Date.now(), debut = fin - tendanceMin * 60000;
  const X = (t) => g + ((t - debut) / (fin - debut)) * L;
  const Yfc = (v) => hautM + H - ((v - 20) / 200) * H, Ysp = (v) => hautM + H - ((v - 70) / 30) * H;
  const css = getComputedStyle(document.documentElement), c = (n) => css.getPropertyValue(n).trim();
  ctx.fillStyle = c("--t-zone");
  ctx.fillRect(g, Yfc(220), L, Yfc(SEUILS.fcHaute) - Yfc(220)); ctx.fillRect(g, Yfc(SEUILS.fcBasse), L, Yfc(20) - Yfc(SEUILS.fcBasse));
  ctx.font = `${10 * dpr}px Segoe UI, Arial`; ctx.lineWidth = 1;
  for (let v = 40; v <= 200; v += 40) {
    ctx.strokeStyle = c("--t-grille"); ctx.beginPath(); ctx.moveTo(g, Yfc(v)); ctx.lineTo(g + L, Yfc(v)); ctx.stroke();
    ctx.fillStyle = c("--t-fc"); ctx.textAlign = "right"; ctx.fillText(v, g - 5 * dpr, Yfc(v) + 3 * dpr);
  }
  ctx.fillStyle = c("--t-spo2"); ctx.textAlign = "left";
  for (const v of [70, 80, 90, 100]) ctx.fillText(v, g + L + 5 * dpr, Ysp(v) + 3 * dpr);
  ctx.fillStyle = c("--t-texte"); ctx.textAlign = "center";
  const pas = tendanceMin <= 5 ? 60000 : tendanceMin <= 15 ? 180000 : 600000;
  for (let t = Math.ceil(debut / pas) * pas; t <= fin; t += pas) {
    ctx.fillText(heureCourte(new Date(t)), X(t), h - 5 * dpr);
    ctx.strokeStyle = c("--t-grille-2"); ctx.beginPath(); ctx.moveTo(X(t), hautM); ctx.lineTo(X(t), hautM + H); ctx.stroke();
  }
  ctx.strokeStyle = c("--t-cadre"); ctx.strokeRect(g, hautM, L, H);
  const tracer = (cle, Y, couleur) => {
    ctx.strokeStyle = couleur; ctx.lineWidth = 2 * dpr; ctx.lineJoin = "round"; ctx.beginPath();
    let leve = true, prec = 0;
    for (const p of lit.historique) {
      if (p.t < debut) continue;
      const v = p[cle];
      if (v == null || v < 0 || p.t - prec > 3000) leve = true;
      prec = p.t;
      if (v == null || v < 0) continue;
      if (leve) { ctx.moveTo(X(p.t), Y(v)); leve = false; } else ctx.lineTo(X(p.t), Y(v));
    }
    ctx.stroke();
  };
  tracer("spo2", Ysp, c("--t-spo2")); tracer("bpm", Yfc, c("--t-fc"));
  if (!lit.historique.length) { ctx.fillStyle = c("--t-texte"); ctx.fillText("Pas encore de données enregistrées", g + L / 2, hautM + H / 2); }
}

/* =====================================================================
   9. Rapport PDF
   ===================================================================== */
function statistiques(l) {
  const H = l.historique, fc = H.filter((p) => p.bpm != null).map((p) => p.bpm), sp = H.filter((p) => p.spo2 != null && p.spo2 >= 0).map((p) => p.spo2);
  const moy = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const compter = (f) => H.filter(f).length;
  return {
    duree: H.length, fcMoy: moy(fc), fcMin: fc.length ? Math.min(...fc) : null, fcMax: fc.length ? Math.max(...fc) : null,
    spMoy: moy(sp), spMin: sp.length ? Math.min(...sp) : null,
    tTachy: compter((p) => p.bpm > SEUILS.fcHaute), tBrady: compter((p) => p.bpm != null && p.bpm < SEUILS.fcBasse),
    tNormal: compter((p) => p.bpm != null && p.bpm >= SEUILS.fcBasse && p.bpm <= SEUILS.fcHaute), tFa: compter((p) => p.fa),
    tDesat: compter((p) => p.spo2 != null && p.spo2 >= 0 && p.spo2 < SEUILS.spo2Basse), tSans: compter((p) => p.bpm == null),
    rouges: l.episodes.filter((e) => e.prio === "urgence").length, jaunes: l.episodes.filter((e) => e.prio === "attention").length,
    techniques: l.episodes.filter((e) => e.prio === "technique").length,
    qualite: l.nValides + l.nInvalides ? (100 * l.nValides) / (l.nValides + l.nInvalides) : null,
  };
}
function interpretation(l, s) {
  const r = [], pc = (t) => (s.duree ? Math.round((100 * t) / s.duree) : 0);
  if (s.fcMoy == null) return "Aucune fréquence cardiaque exploitable sur la période : interprétation impossible.";
  r.push(`Fréquence cardiaque moyenne de ${Math.round(s.fcMoy)} bpm (minimum ${Math.round(s.fcMin)}, maximum ${Math.round(s.fcMax)} bpm) sur ${duree(s.duree)} d'enregistrement.`);
  if (s.tFa) r.push(`Rythme irrégulier compatible avec une fibrillation auriculaire pendant ${duree(s.tFa)} (${pc(s.tFa)} %).`);
  if (s.tTachy) r.push(`Tachycardie (> ${SEUILS.fcHaute} bpm) pendant ${duree(s.tTachy)} (${pc(s.tTachy)} % du temps).`);
  if (s.tBrady) r.push(`Bradycardie (< ${SEUILS.fcBasse} bpm) pendant ${duree(s.tBrady)} (${pc(s.tBrady)} % du temps).`);
  if (!s.tTachy && !s.tBrady && !s.tFa) r.push("Pas d'épisode de tachycardie ni de bradycardie détecté sur la période.");
  if (l.nPrem) r.push(`${l.nPrem} extrasystole(s) détectée(s) (battement prématuré suivi d'une pause compensatrice).`);
  if (s.spMoy != null) r.push(`SpO2 moyenne ${Math.round(s.spMoy)} % (minimum ${Math.round(s.spMin)} %)` + (s.tDesat ? `, sous ${SEUILS.spo2Basse} % pendant ${duree(s.tDesat)}.` : ", sans désaturation."));
  if (s.qualite != null) r.push(`Qualité du signal : ${s.qualite.toFixed(1).replace(".", ",")} % d'échantillons exploitables.`);
  const c = l.iaCompte, nIA = c.N + c.S + c.V + c.F + c.Q;
  if (nIA) r.push(`Analyse IA (réseau de neurones pré-entraîné sur MIT-BIH, indicative) : ${nIA} battements classés, ${Math.round((100 * c.N) / nIA)} % normaux` +
    (c.V || c.S || c.F ? `, ${c.V} ventriculaire(s) (V), ${c.S} supraventriculaire(s) (S), ${c.F} de fusion (F).` : ", aucun battement anormal retenu."));
  if (l.source === "wokwi") r.push("Données issues d'une simulation (Wokwi) : enregistrement à visée pédagogique.");
  return r.join(" ");
}
function genererRapport(l) {
  const P = new PdfDoc({ titre: `Compte rendu de surveillance — ${l.dossier.nom} ${l.dossier.prenom || ""}`, auteur: "Centrale de surveillance USIC", sujet: "Surveillance cardiaque continue" });
  const d = l.dossier, s = statistiques(l), maintenant = new Date(), M = 40, LARG = 515, BLEU = "#0a5a8c", GRIS = "#5a6b79";
  const ref = `CR-USIC-${(d.ipp || "X").replace(/[^0-9A-Z]/gi, "")}-${dateIso(maintenant).replace(/-/g, "")}${p2(maintenant.getHours())}${p2(maintenant.getMinutes())}`;
  const val = (v, u, dec = 0) => (v == null ? "—" : (dec ? v.toFixed(dec).replace(".", ",") : Math.round(v)) + (u ? " " + u : ""));

  const logo = (x, y, t) => {
    P.rect(x, y, t, t, { fill: BLEU, rayon: t * 0.22 });
    const c = t / 48;
    P.polyligne([[18, 7], [30, 7], [30, 18], [41, 18], [41, 30], [30, 30], [30, 41], [18, 41], [18, 30], [7, 30], [7, 18], [18, 18]].map(([a, b]) => [x + a * c, y + b * c]), { fill: "#ffffff", fermer: true });
    P.polyligne([[9, 24], [16, 24], [19, 18], [23, 30], [26, 24], [39, 24]].map(([a, b]) => [x + a * c, y + b * c]), { stroke: "#d61f3a", lw: 2.6 * c });
  };
  const titreSection = (t, y) => { P.rect(M, y - 9, 3, 12, { fill: BLEU }); P.texte(t, M + 8, y, { taille: 9, gras: true, couleur: BLEU, espacement: 0.4 }); };
  const piedDePage = (n, total) => {
    P.ligne(M, 806, M + LARG, 806, { stroke: "#c9d4dd", lw: 0.6 });
    P.texte("Document généré automatiquement par la Centrale de surveillance USIC — prototype pédagogique, sans valeur diagnostique.", M, 818, { taille: 7, couleur: GRIS });
    P.texte(`Édité le ${dateFr(maintenant)} à ${heureCourte(maintenant)} · ${ref}`, M, 828, { taille: 7, couleur: GRIS });
    P.texte(`Page ${n}/${total}`, M + LARG, 818, { taille: 7.5, gras: true, couleur: GRIS, align: "right" });
  };
  const entete = (complet) => {
    logo(M, 28, complet ? 36 : 26);
    const xt = M + (complet ? 46 : 34);
    P.texte("HÔPITAL UNIVERSITAIRE", xt, complet ? 42 : 38, { taille: complet ? 13 : 10.5, gras: true, couleur: "#073b5c" });
    P.texte("Pôle Cœur-Vaisseaux — Unité de Soins Intensifs Cardiologiques (USIC)", xt, complet ? 55 : 49, { taille: 8, couleur: GRIS });
    P.texte("COMPTE RENDU DE SURVEILLANCE", M + LARG, 40, { taille: complet ? 11 : 9, gras: true, couleur: BLEU, align: "right" });
    P.texte("CARDIAQUE CONTINUE (TÉLÉMÉTRIE)", M + LARG, complet ? 52 : 50, { taille: 8, gras: true, couleur: BLEU, align: "right" });
    if (!complet) P.texte(`${d.nom} ${d.prenom || ""} · IPP ${d.ipp} · Ch. ${l.chambre}-${l.lettre}`, M + LARG, 61, { taille: 7.5, couleur: GRIS, align: "right" });
    P.ligne(M, complet ? 72 : 68, M + LARG, complet ? 72 : 68, { stroke: BLEU, lw: 1.2 });
  };

  /* ---------------- Page 1 ---------------- */
  P.page(); entete(true);
  // Identité
  let y = 82;
  P.rect(M, y, LARG, 76, { fill: "#f1f6fa", stroke: "#cfdbe5", lw: 0.6, rayon: 5 });
  P.rect(M, y, 6, 76, { fill: (d.allergie || "").trim() ? "#d61f3a" : BLEU });
  P.texte(`${d.nom} ${d.prenom || ""}`, M + 16, y + 20, { taille: 14, gras: true, couleur: "#073b5c", maxL: 270 });
  const a = age(d.naissance);
  P.texte(`Né(e) le ${isoVersFr(d.naissance)} (${a != null ? a + " ans" : "âge inconnu"}) · ${d.sexe === "F" ? "Femme" : "Homme"}`, M + 16, y + 36, { taille: 8.5 });
  P.texte(`IPP : ${d.ipp || "—"} · Groupe sanguin : ${d.groupe || "—"} · Poids : ${d.poids ? d.poids + " kg" : "—"}`, M + 16, y + 49, { taille: 8.5 });
  P.texte(`Chambre ${l.chambre}, lit ${l.lettre} · Admis(e) le ${isoVersFr(d.admission)}`, M + 16, y + 62, { taille: 8.5 });
  const xd = M + 300;
  P.texte("Motif d'admission", xd, y + 16, { taille: 7, couleur: GRIS });
  P.paragraphe(d.motif || "—", xd, y + 27, 205, { taille: 8.5, gras: true, interligne: 10.5 });
  P.texte(`Médecin référent : ${d.medecin || "—"}`, xd, y + 52, { taille: 8.5 });
  const allergie = (d.allergie || "").trim();
  P.texte(allergie ? `ALLERGIE : ${allergie.toUpperCase()}` : "Aucune allergie connue", xd, y + 65, { taille: 8.5, gras: !!allergie, couleur: allergie ? "#d61f3a" : "#1d6b3a" });

  // Enregistrement
  y = 176; titreSection("ENREGISTREMENT", y);
  const debut = l.historique.length ? new Date(l.historique[0].t) : l.tDebut;
  const champs = [
    ["Début", debut ? `${dateFr(debut)} ${heureLongue(debut)}` : "—"], ["Fin (édition)", `${dateFr(maintenant)} ${heureLongue(maintenant)}`],
    ["Durée analysée", duree(s.duree)], ["Source du signal", l.source === "esp32" ? "ESP32 + AD8232 (ECG réel)" : "Wokwi (patient simulé)"],
    ["Échantillonnage", l.fs ? `${l.fs} Hz · ${l.unite === "mV" ? "mV" : "unités ADC"}` : "—"], ["Signal exploitable", s.qualite != null ? val(s.qualite, "%", 1) : "—"],
    ["Paquets reçus / perdus", `${l.paquets} / ${l.perdus}`], ["Battements détectés", String(l.nBattements)],
  ];
  champs.forEach(([k, v], i) => {
    const cx = M + (i % 4) * 129, cy = y + 16 + Math.floor(i / 4) * 24;
    P.texte(k, cx, cy, { taille: 7, couleur: GRIS }); P.texte(v, cx, cy + 11, { taille: 8.5, gras: true, maxL: 124 });
  });

  // Synthèse chiffrée
  y = 244; titreSection("SYNTHÈSE", y);
  const tuiles = [
    ["FC moyenne", val(s.fcMoy, "bpm"), "#16a34a"], ["FC minimale", val(s.fcMin, "bpm"), s.fcMin != null && s.fcMin < SEUILS.fcBasse ? "#d61f3a" : "#16a34a"],
    ["FC maximale", val(s.fcMax, "bpm"), s.fcMax != null && s.fcMax > SEUILS.fcHaute ? "#d61f3a" : "#16a34a"], ["SpO2 moyenne", val(s.spMoy, "%"), "#0891b2"],
    ["SpO2 minimale", val(s.spMin, "%"), s.spMin != null && s.spMin < SEUILS.spo2Basse ? "#d61f3a" : "#0891b2"], ["Extrasystoles", String(l.nPrem), l.nPrem ? "#b77900" : "#12222e"],
    [`Tachycardie > ${SEUILS.fcHaute}`, duree(s.tTachy), s.tTachy ? "#d61f3a" : "#12222e"], [`Bradycardie < ${SEUILS.fcBasse}`, duree(s.tBrady), s.tBrady ? "#d61f3a" : "#12222e"],
    ["FC dans les limites", duree(s.tNormal), "#12222e"], ["Fibrillation (FA)", duree(s.tFa), s.tFa ? "#b77900" : "#12222e"],
    ["Alarmes rouges", String(s.rouges), s.rouges ? "#d61f3a" : "#12222e"], ["Alarmes jaunes", String(s.jaunes), s.jaunes ? "#b77900" : "#12222e"],
  ];
  const tw = (LARG - 5 * 6) / 6;
  tuiles.forEach(([k, v, c], i) => {
    const tx = M + (i % 6) * (tw + 6), ty = y + 8 + Math.floor(i / 6) * 44;
    P.rect(tx, ty, tw, 38, { fill: "#ffffff", stroke: "#d3dde6", lw: 0.6, rayon: 4 });
    P.texte(k, tx + 6, ty + 12, { taille: 6.8, couleur: GRIS, maxL: tw - 10 });
    P.texte(v, tx + 6, ty + 29, { taille: 11.5, gras: true, couleur: c, maxL: tw - 10 });
  });

  // Interprétation
  y = 352; titreSection("INTERPRÉTATION AUTOMATIQUE", y);
  P.texte("(indicative, à valider par un médecin)", M + 14 + P.largeur("INTERPRÉTATION AUTOMATIQUE", 9, true) + 6, y, { taille: 7.5, couleur: GRIS });
  let yy = P.paragraphe(interpretation(l, s), M, y + 15, LARG, { taille: 8.6, interligne: 11.5 });
  const obs = $("rObservation").value.trim();
  if (obs) { P.texte("Observation clinique :", M, yy + 4, { taille: 8.6, gras: true }); yy = P.paragraphe(obs, M + 98, yy + 4, LARG - 98, { taille: 8.6, interligne: 11.5 }); }

  // Tendances
  y = Math.max(yy + 14, 440); titreSection("TENDANCES — FRÉQUENCE CARDIAQUE ET SpO2", y);
  const gx = M + 26, gy = y + 10, gw = LARG - 52, gh = 104;
  const H = l.historique, t0 = H.length ? H[0].t : Date.now() - 60000, t1 = Math.max(H.length ? H[H.length - 1].t : Date.now(), t0 + 60000);
  const TX = (t) => gx + ((t - t0) / (t1 - t0)) * gw, FY = (v) => gy + gh - ((clamp(v, 20, 220) - 20) / 200) * gh, SY = (v) => gy + gh - ((clamp(v, 70, 100) - 70) / 30) * gh;
  P.rect(gx, FY(220), gw, FY(SEUILS.fcHaute) - FY(220), { fill: "#fdeef0" }); P.rect(gx, FY(SEUILS.fcBasse), gw, FY(20) - FY(SEUILS.fcBasse), { fill: "#fdeef0" });
  for (let v = 40; v <= 200; v += 40) { P.ligne(gx, FY(v), gx + gw, FY(v), { stroke: "#e3e9ee", lw: 0.4 }); P.texte(String(v), gx - 4, FY(v) + 2.5, { taille: 6.5, couleur: "#16a34a", align: "right" }); }
  for (const v of [70, 80, 90, 100]) P.texte(String(v), gx + gw + 4, SY(v) + 2.5, { taille: 6.5, couleur: "#0891b2" });
  for (let i = 0; i <= 6; i++) { const t = t0 + ((t1 - t0) * i) / 6; P.texte(heureCourte(new Date(t)), TX(t), gy + gh + 10, { taille: 6.5, couleur: GRIS, align: "center" }); }
  P.rect(gx, gy, gw, gh, { stroke: "#b9c7d3", lw: 0.6 });
  const serie = (cle, Y) => { const pts = []; let prec = 0; for (const p of H) { const v = p[cle]; if (v == null || v < 0 || p.t - prec > 3000) pts.push(null); prec = p.t; if (v != null && v >= 0) pts.push([TX(p.t), Y(v)]); } return pts; };
  P.polyligne(serie("spo2", SY), { stroke: "#0891b2", lw: 1 }); P.polyligne(serie("bpm", FY), { stroke: "#16a34a", lw: 1.2 });
  P.texte("FC (bpm)", gx, gy + gh + 21, { taille: 7, gras: true, couleur: "#16a34a" });
  P.texte("SpO2 (%)", gx + 50, gy + gh + 21, { taille: 7, gras: true, couleur: "#0891b2" });
  P.texte(`Zone rosée : FC hors limites (< ${SEUILS.fcBasse} ou > ${SEUILS.fcHaute} bpm)`, gx + 100, gy + gh + 21, { taille: 7, couleur: GRIS });

  // Extrait ECG sur papier millimétré
  y = gy + gh + 40; titreSection("EXTRAIT ECG — DÉRIVATION II — 25 mm/s — " + (l.unite === "mV" ? "10 mm/mV" : "GAIN AUTOMATIQUE"), y);
  const mm = PdfDoc.MM, ligneS = 7, bandeH = 24 * mm, bx = M + (LARG - 175 * mm) / 2;
  const fs = l.fs || 100, n = Math.min(Math.round(ligneS * 2 * fs), l.archive ? l.archive.length : 0);
  const ech = [];
  for (let i = 0; i < n; i++) ech.push(l.archive[(l.archivePos - n + i + l.archive.length) % l.archive.length]);
  let gain = 10, centre = 0;
  if (l.unite !== "mV") {
    const ok = ech.filter(Number.isFinite).sort((p, q) => p - q);
    if (ok.length) { const lo = ok[Math.floor(ok.length * 0.01)], hi = ok[Math.floor(ok.length * 0.99)]; gain = hi > lo ? 16 / (hi - lo) : 1; centre = (hi + lo) / 2; }
  } else { const ok = ech.filter(Number.isFinite).sort((p, q) => p - q); centre = ok.length ? ok[ok.length >> 1] : 0; }
  for (let r = 0; r < 2; r++) {
    const by = y + 8 + r * (bandeH + 6);
    P.rect(bx, by, 175 * mm, bandeH, { fill: "#fff7f8" });
    for (let i = 0; i <= 175; i++) P.ligne(bx + i * mm, by, bx + i * mm, by + bandeH, { stroke: i % 5 ? "#f7d3d9" : "#eda0ad", lw: i % 5 ? 0.15 : 0.45 });
    for (let i = 0; i <= 24; i++) P.ligne(bx, by + i * mm, bx + 175 * mm, by + i * mm, { stroke: i % 5 ? "#f7d3d9" : "#eda0ad", lw: i % 5 ? 0.15 : 0.45 });
    const ligne0 = by + bandeH * 0.62;
    if (l.unite === "mV") P.polyligne([[bx + 1 * mm, ligne0], [bx + 2 * mm, ligne0], [bx + 2 * mm, ligne0 - 10 * mm], [bx + 7 * mm, ligne0 - 10 * mm], [bx + 7 * mm, ligne0], [bx + 8 * mm, ligne0]], { stroke: "#111", lw: 0.7 });
    const pts = [], debutR = Math.round(r * ligneS * fs), x0 = bx + (l.unite === "mV" ? 10 : 2) * mm, largeurMm = 175 - (l.unite === "mV" ? 10 : 2);
    for (let i = 0; i < ligneS * fs && debutR + i < ech.length; i++) {
      const xmm = (i / fs) * 25; if (xmm > largeurMm) break;
      const v = ech[debutR + i];
      pts.push(Number.isFinite(v) ? [x0 + xmm * mm, clamp(ligne0 - (v - centre) * gain * mm, by + 1, by + bandeH - 1)] : null);
    }
    P.polyligne(pts, { stroke: "#111111", lw: 0.75 });
    P.texte("II", bx + 2, by + 8, { taille: 7, gras: true });
    P.texte(r === 0 ? `-${ligneS * 2} s` : `-${ligneS} s`, bx + 175 * mm - 2, by + 8, { taille: 6.5, couleur: GRIS, align: "right" });
  }
  if (!n) P.texte("Aucun signal ECG enregistré.", M + LARG / 2, y + 40, { taille: 9, couleur: GRIS, align: "center" });

  /* ---------------- Page 2 ---------------- */
  P.page(); entete(false);
  y = 88; titreSection("ÉTAT AU MOMENT DE L'ÉDITION", y);
  const image = coeur3d && coeur3d.disponible ? coeur3d.capture(640, 640, "#f4f7fa") : null;
  if (image) { P.rect(M, y + 8, 170, 170, { fill: "#f4f7fa", stroke: "#d3dde6", lw: 0.6, rayon: 4 }); P.image(image, M + 1, y + 9, 168, 168, 640, 640); P.texte("Modélisation 3D du cœur", M + 85, y + 190, { taille: 7, couleur: GRIS, align: "center" }); }
  const e = l.eval || l.evaluer(), xe = image ? M + 186 : M;
  const lignes = [
    ["État", e.titre], ["Fréquence cardiaque", e.bpm != null ? `${Math.round(e.bpm)} bpm (${e.bpmSource.charAt(0).toLowerCase() + e.bpmSource.slice(1)})` : "—"],
    ["SpO2", e.spo2 != null && e.spo2 >= 0 ? `${Math.round(e.spo2)} %` : "—"],
    ["Rythme", e.fa ? "Fibrillation auriculaire" : e.extra ? "Sinusal avec extrasystoles" : e.irregulier ? "Irrégulier" : e.bpm != null ? "Sinusal" : "—"],
    ["RR moyen", l.rrMoyen() ? Math.round(l.rrMoyen() * 1000) + " ms" : "—"],
    ["Alarmes actives", e.alarmes.length ? e.alarmes.map((x) => x.texte).join(", ") : "Aucune"],
  ];
  let ly = y + 22;
  for (const [k, v] of lignes) { P.texte(k, xe, ly, { taille: 7.5, couleur: GRIS }); ly = P.paragraphe(v, xe + 100, ly, LARG - (xe - M) - 100, { taille: 9, gras: true, interligne: 11 }) + 6; }
  P.paragraphe(e.texte || "", xe, ly + 2, LARG - (xe - M), { taille: 8.5, couleur: "#33424e", interligne: 11 });

  // Paramètres de surveillance
  y = Math.max(y + 212, ly + 30); titreSection("PARAMÈTRES DE SURVEILLANCE", y);
  const params = [
    ["Limites FC", `${SEUILS.fcBasse} – ${SEUILS.fcHaute} bpm (alarme jaune)`], ["FC extrêmes", `< ${SEUILS.fcTresBasse} ou > ${SEUILS.fcTresHaute} bpm (alarme rouge)`],
    ["Limite SpO2", `< ${SEUILS.spo2Basse} % jaune, < ${SEUILS.spo2TresBasse} % rouge`], ["Temporisation", "3 s avant déclenchement et avant fin d'alarme"],
    ["Détection QRS", l.source === "esp32" ? "Estimation ESP32 (qrs_rr_v1), sinon centrale" : "Centrale : seuil adaptatif + période réfractaire"],
    ["Perte de signal", "Alarme technique après 5 s sans donnée ECG"],
    ["Analyse IA", l.iaCompte.N + l.iaCompte.S + l.iaCompte.V + l.iaCompte.F + l.iaCompte.Q ? `CNN MIT-BIH (N/S/V/F/Q), confiance ≥ ${Math.round(IA_SEUIL * 100)} %` : "Service IA non utilisé"],
  ];
  params.forEach(([k, v], i) => {
    const cx = M + (i % 2) * 258, cy = y + 16 + Math.floor(i / 2) * 14;
    P.texte(k, cx, cy, { taille: 7.5, couleur: GRIS }); P.texte(v, cx + 72, cy, { taille: 8, maxL: 180 });
  });

  // Journal des alarmes (épisodes)
  y += 70; titreSection("JOURNAL DES ALARMES", y);
  const col = [M, M + 92, M + 152, M + 420];
  P.rect(M, y + 8, LARG, 16, { fill: "#e3eef6" });
  ["Début", "Priorité", "Alarme", "Durée"].forEach((t, i) => P.texte(t, col[i] + 4, y + 19, { taille: 7.5, gras: true, couleur: "#073b5c" }));
  const eps = l.episodes.slice().reverse(), max = Math.floor((770 - (y + 30)) / 14);
  let ry = y + 36;
  if (!eps.length) P.texte("Aucune alarme pendant la période de surveillance.", M + 4, ry, { taille: 8.5, couleur: GRIS });
  eps.slice(0, max).forEach((ep, i) => {
    if (i % 2) P.rect(M, ry - 10, LARG, 14, { fill: "#f7f9fb" });
    P.texte(`${dateFr(ep.debut).slice(0, 5)} ${heureLongue(ep.debut)}`, col[0] + 4, ry, { taille: 8 });
    const c = ep.prio === "urgence" ? "#d61f3a" : ep.prio === "attention" ? "#f5b301" : "#18b4d8";
    P.rect(col[1] + 4, ry - 8, 48, 10, { fill: c, rayon: 2 });
    P.texte(NOM_PRIO[ep.prio], col[1] + 28, ry - 0.5, { taille: 6.5, gras: true, couleur: ep.prio === "attention" ? "#2a1d00" : "#ffffff", align: "center" });
    P.texte(ep.texte, col[2] + 4, ry, { taille: 8, maxL: 262 });
    P.texte(ep.fin ? duree((ep.fin - ep.debut) / 1000) : "en cours", col[3] + 4, ry, { taille: 8, gras: !ep.fin, couleur: ep.fin ? "#12222e" : "#d61f3a" });
    ry += 14;
  });
  if (eps.length > max) P.texte(`… ${eps.length - max} alarme(s) plus ancienne(s) non affichée(s).`, M + 4, ry, { taille: 7.5, couleur: GRIS });

  // Validation
  const vy = 742;
  P.rect(M, vy, LARG, 54, { stroke: "#b9c7d3", lw: 0.6, rayon: 4 });
  P.ligne(M + LARG / 2, vy, M + LARG / 2, vy + 54, { stroke: "#b9c7d3", lw: 0.6 });
  P.texte("Rédigé par", M + 8, vy + 12, { taille: 7.5, couleur: GRIS });
  P.texte($("rAuteur").value.trim() || "Centrale de surveillance (automatique)", M + 8, vy + 25, { taille: 9, gras: true, maxL: LARG / 2 - 16 });
  P.texte(`Le ${dateFr(maintenant)} à ${heureCourte(maintenant)}`, M + 8, vy + 38, { taille: 8 });
  P.texte("Validé par (médecin) — nom et signature", M + LARG / 2 + 8, vy + 12, { taille: 7.5, couleur: GRIS });
  P.texte(d.medecin || "", M + LARG / 2 + 8, vy + 25, { taille: 9, gras: true });

  P.pages.forEach((_, i) => { P.cour = P.pages[i]; piedDePage(i + 1, P.pages.length); });
  const nomFichier = `CR_USIC_${l.chambre}_${(d.nom || "patient").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-")}_${dateIso(maintenant)}_${p2(maintenant.getHours())}h${p2(maintenant.getMinutes())}.pdf`;
  return { blob: P.blob(), nomFichier };
}
$("btnRapport").addEventListener("click", () => {
  if (!lit) return;
  const btn = $("btnRapport"); btn.disabled = true;
  try {
    const { blob, nomFichier } = genererRapport(lit);
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = nomFichier; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $("rMessage").textContent = `Rapport téléchargé : ${nomFichier}`;
    lit.journal("info", "Compte rendu PDF édité");
  } catch (err) {
    console.error(err); $("rMessage").textContent = "Erreur lors de la génération du rapport : " + err.message;
  } finally { btn.disabled = false; }
});

/* =====================================================================
   10. Cœur 3D, horloge, boucle principale
   ===================================================================== */
let coeur3d = null;
function initCoeur() {
  if (!window.Coeur3D) return;
  coeur3d = Coeur3D.creer($("coeur"));
  if (!coeur3d.disponible) { $("coeurIndispo").hidden = false; }
}
function horloge() {
  const d = new Date();
  $("heure").textContent = heureLongue(d);
  const jour = d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  $("date").textContent = jour.charAt(0).toUpperCase() + jour.slice(1);
  $("equipe").textContent = d.getHours() >= 7 && d.getHours() < 19 ? "Équipe de jour (7 h – 19 h)" : "Équipe de nuit (19 h – 7 h)";
}

let dernier = performance.now(), tTendance = 0, renduCentraleSuspendu = false;
function surEvenement(l, ev) {
  if (pont3dActif) envoyerVue3d({ type: "hopital3d:battement", id: l.id, evenement: ev });
  if (ev.type === "R") {
    l.bip = performance.now();
    if (l === lit) { if (coeur3d) coeur3d.battement(ev.rr, ev.prem); bipQRS(l.eval?.spo2); }
  } else if (l === lit && coeur3d) coeur3d.ondeP();
}
function boucle(maintenant) {
  const dtReel = Math.min(0.5, (maintenant - dernier) / 1000), dt = Math.min(0.05, dtReel);
  dernier = maintenant;
  for (const l of lits) l.avancer(dtReel, surEvenement);
  const t = maintenant / 1000;
  if (!renduCentraleSuspendu && !$("vueCentrale").hidden) {
    for (const l of lits) { dessinerTuile(l); l.ui.bipEl.classList.toggle("on", maintenant - l.bip < 150); }
  } else if (!renduCentraleSuspendu && lit) {
    dessinerEcgGrand();
    $("fcCoeur").classList.toggle("on", maintenant - lit.bip < 150);
    if (maintenant - tTendance > 1000) { tTendance = maintenant; dessinerTendance(); }
    if (coeur3d && coeur3d.disponible) {
      const e = lit.eval || { brady: 0, tachy: 0, fa: false, donnees: false };
      coeur3d.etat({ brady: e.brady, tachy: e.tachy, fa: e.fa, donnees: e.donnees }, dt);
      const s = coeur3d.dessiner(t), sev = coeur3d.severite();
      const box = document.querySelector(".ecran-coeur"), brady = sev.brady > sev.tachy && sev.brady > 0.3;
      box.style.setProperty("--halo", (0.1 + 0.3 * Math.max(0, s.V)).toFixed(3));
      box.style.setProperty("--haloc", brady ? "90,100,220" : "210,30,55");
      box.style.setProperty("--vig", (e.code === "urgence" || e.code === "attention" ? 0.25 + 0.4 * Math.max(0, s.V) : 0).toFixed(3));
      box.classList.toggle("n-urgence", !brady && (e.code === "urgence" || e.code === "attention"));
      box.classList.toggle("n-brady", brady && (e.code === "urgence" || e.code === "attention"));
    }
  }
  requestAnimationFrame(boucle);
}

/* =====================================================================
   11. Analyse IA des battements (service local : python ia/ia_ecg.py)
       Modèle CNN pré-entraîné sur MIT-BIH : classes AAMI N, S, V, F, Q.
       Chaque onde R détectée par la centrale est envoyée une fois, avec le signal qui l'entoure.
   ===================================================================== */
const IA_CLASSES = { N: "normal", S: "supraventriculaire", V: "ventriculaire", F: "fusion", Q: "inclassable" };
const IA_SEUIL = 0.9;   // confiance minimale pour retenir un battement anormal (95,5 % d'exactitude à 100 Hz sur MIT-BIH)
const IA_URL = location.protocol.startsWith("http") ? "/api/analyse" : "http://127.0.0.1:8770/api/analyse";
const ia = { etat: "inconnu", enCours: false, modele: "", echecs: 0, prochainEssai: 0 };
function paquetIA(l) {
  if (!l.fs || !l.iaBuf || !l.tEcg || performance.now() - l.tEcg > 3000 || l.electrodes) return null;
  const marge = Math.round(0.45 * l.fs), debut = Math.max(0, l.nTotal - Math.round(8 * l.fs), l.nTotal - l.iaBuf.length + 1);
  const r = l.rIA.filter((i) => i > l.iaDernier && i - marge >= debut && i + marge < l.nTotal);
  if (!r.length) return null;
  const signal = [];
  for (let i = debut; i < l.nTotal; i++) { const v = l.iaBuf[i % l.iaBuf.length]; signal.push(Number.isFinite(v) ? +v.toFixed(4) : null); }
  return { lit: l.id, fs: l.fs, polarite: l.det.pol, debut, signal, r: r.map((i) => i - debut) };
}
async function analyseIA() {
  if (ia.enCours || performance.now() < ia.prochainEssai) return;
  const paquets = lits.map(paquetIA).filter(Boolean);
  if (!paquets.length) return;
  ia.enCours = true;
  try {
    const rep = await fetch(IA_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lits: paquets }) });
    if (!rep.ok) throw new Error("HTTP " + rep.status);
    const res = await rep.json();
    ia.etat = "ok"; ia.echecs = 0; ia.modele = res.modele || "";
    for (const p of res.lits || []) {
      const l = litParId[p.lit], envoye = paquets.find((x) => x.lit === p.lit);
      if (!l || !envoye || l.fs !== envoye.fs) continue;
      for (const b of p.battements || []) {
        const idx = envoye.debut + b.r;
        if (idx <= l.iaDernier || !IA_CLASSES[b.classe]) continue;
        // Battement anormal peu sûr : compté normal (évite les fausses alertes, surtout à 100 Hz)
        const classe = b.classe === "N" || b.classe === "Q" || b.p >= IA_SEUIL ? b.classe : "N";
        l.iaRecents.push({ idx, classe, p: b.p });
        l.iaCompte[classe]++;
      }
      l.iaDernier = Math.max(l.iaDernier, envoye.debut + Math.max(...envoye.r));
      l.iaRecents = l.iaRecents.filter((b) => b.idx > l.nTotal - 10 * l.fs);   // l'alarme jaune est évaluée dans Lit.evaluer()
    }
  } catch (err) {
    ia.etat = "absent"; ia.echecs++;
    ia.prochainEssai = performance.now() + Math.min(30000, 3000 * ia.echecs);   // service non lancé : on réessaie plus tard
  } finally { ia.enCours = false; }
}
function resumeIA(l) {
  if (ia.etat === "absent") return { court: "", texte: "IA hors ligne : lancer python ia/ia_ecg.py", code: "absent" };
  if (ia.etat !== "ok" || !l.fs) return { court: "", texte: "IA : en attente…", code: "attente" };
  const r = l.iaRecents.filter((b) => b.idx > l.nTotal - 10 * l.fs);
  if (!r.length) return { court: "", texte: "IA : en attente de battements…", code: "attente" };
  const n = {}; for (const b of r) n[b.classe] = (n[b.classe] || 0) + 1;
  const anormal = ["V", "S", "F"].filter((c) => n[c]);
  if (!anormal.length) return { court: "IA ✓ normal", texte: `IA : ${r.length} battements normaux / 10 s`, code: "ok" };
  const NOMS = { V: "ESV", S: "ESSV", F: "fusion" };
  const detail = anormal.map((c) => `${n[c]} ${NOMS[c]}`).join(" · ");
  return { court: "IA ⚠ " + detail, texte: `IA : ${detail} sur ${r.length} battements (10 s)`, code: "alerte" };
}

/* ---------- Navigation générale ---------- */
let demarre = false;
function ouvrirAppli() {
  $("ecranConnexion").hidden = true; $("appli").hidden = false;
  if (!demarre) {
    demarre = true;
    construireTuiles(); initCoeur(); horloge();
    setInterval(horloge, 1000);
    setInterval(majValeurs, 250);
    setInterval(() => { for (const l of lits) l.enregistrerSeconde(); }, 1000);
    setInterval(analyseIA, 1500);
    requestAnimationFrame(boucle);
  }
  for (const l of lits) l.journal("info", demo ? "Début de la démonstration" : "Ouverture de la centrale");
  const q = new URLSearchParams(location.search).get("lit");
  if (q && litParId[q]) ouvrirLit(litParId[q]);
}
function quitter() {
  if (client) { const c = client; client = null; c.end(true); }
  for (const t of sim.timers) clearInterval(t); sim.timers = [];
  demo = false; $("bandeauDemo").hidden = true;
  for (const l of lits) { l.reinitialiser(); l.actives.clear(); l.vues = null; l.acquitte = false; }
  ouvrirCentrale();
  $("appli").hidden = true; $("ecranConnexion").hidden = false; $("cOk").disabled = false;
  messageConnexion("Session fermée.");
}
$("btnQuitter").addEventListener("click", quitter);

/* ---------- Thème jour / nuit (choisi par l'utilisateur, partagé avec l'hôpital 3D) ---------- */
function appliquerTheme(t, enregistrer) {
  const nuit = t === "nuit";
  document.documentElement.dataset.theme = nuit ? "nuit" : "jour";
  $("btnThemeTxt").textContent = nuit ? "Mode jour" : "Mode nuit";
  $("btnTheme").setAttribute("aria-pressed", String(nuit));
  document.querySelector('meta[name="theme-color"]').content = nuit ? "#04121d" : "#073b5c";
  if (enregistrer) try { localStorage.setItem("centrale.theme", nuit ? "nuit" : "jour"); } catch (e) { /* navigation privée */ }
  if (lit) dessinerTendance();
}
$("btnTheme").addEventListener("click", () => appliquerTheme(document.documentElement.dataset.theme === "nuit" ? "jour" : "nuit", true));
window.addEventListener("storage", (e) => { if (e.key === "centrale.theme") appliquerTheme(e.newValue); });
appliquerTheme(document.documentElement.dataset.theme);

const memo = { ...CONNEXION_DEFAUT, ...stockage.lire("centrale.connexion", {}) };
// Corriger aussi les adresses incomplètes déjà mémorisées par le navigateur.
const adresseMemo = normaliserAdresseConnexion(memo.url);
if (adresseMemo && adresseMemo !== memo.url) {
  memo.url = adresseMemo;
  stockage.ecrire("centrale.connexion", { url: memo.url, topic: memo.topic });
}
$("cUrl").value = memo.url; $("cTopic").value = memo.topic;
const majAide = () => document.querySelectorAll(".tb").forEach((s) => (s.textContent = $("cTopic").value.trim() || "…"));
$("cTopic").addEventListener("input", majAide); majAide();
$("formConnexion").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const url = normaliserAdresseConnexion($("cUrl").value), topic = $("cTopic").value.trim();
  if (!url) return messageConnexion(`Adresse invalide : utiliser ${CONNEXION_DEFAUT.url}.`, true);
  if (!topic || /[+#]/.test(topic) || topic.length > 128) return messageConnexion("Topic de base invalide (sans + ni #).", true);
  $("cUrl").value = url;
  stockage.ecrire("centrale.connexion", { url, topic });
  connecter(url, $("cUser").value.trim(), $("cPass").value, topic);
});
$("cDemo").addEventListener("click", demarrerDemo);
majEtatSon();
if (new URLSearchParams(location.search).has("demo")) demarrerDemo();

// Accès pour les tests automatisés
window.centrale = { lits, litParId, recevoir, sim, genererRapport, statistiques, get lit() { return lit; }, get renduSuspendu() { return renduCentraleSuspendu; }, ouvrirLit, ouvrirCentrale };

/* Vue 3D : la centrale conserve la connexion, les signaux et les analyses.
   Le parent reçoit uniquement des données d'affichage, jamais les identifiants. */
const pont3dActif = window.parent !== window && new URLSearchParams(location.search).has("vue3d");
function envoyerVue3d(message) {
  window.parent.postMessage(message, location.protocol === "file:" || location.origin === "null" ? "*" : location.origin);
}
function instantaneVue3d() {
  const now = performance.now(), actif = !$("appli").hidden;
  return {
    type: "hopital3d:etat", actif, demo, reseau: reseauEtat,
    reseauTexte: $("reseau").textContent.trim(), son: son.actif,
    patients: lits.map((l) => {
      const e = actif ? (l.eval || l.evaluer()) : null;
      const signal = [], nb = l.archive ? Math.min(l.nTotal, l.archive.length, l.fs * 6) : 0;
      const pas = Math.max(1, Math.ceil(nb / 600));
      for (let i = 0; i < nb; i += pas) {
        const v = l.archive[(l.archivePos - nb + i + l.archive.length) % l.archive.length];
        signal.push(Number.isFinite(v) ? v : null);
      }
      const ageEcg = l.tEcg ? now - l.tEcg : null, ageSpo2 = l.tSpo2 ? now - l.tSpo2 : null;
      return {
        id: l.id, chambre: l.chambre, numero: l.numero, dossier: { ...l.dossier }, source: l.source,
        evaluation: e, ecg: signal, fs: l.fs / pas, acquisitionFs: l.fs, unite: l.unite,
        ecgFrais: actif && ageEcg !== null && ageEcg < 5000 && !l.electrodes,
        spo2Frais: actif && ageSpo2 !== null && ageSpo2 < 6000,
        ageEcg, ageSpo2, electrodes: l.electrodes, paquets: l.paquets, perdus: l.perdus,
        historique: actif ? l.historique.slice(-300).map((h) => ({ ...h })) : [],
        statistiques: actif ? statistiques(l) : null,
        evenements: actif ? l.evenements.slice(0, 8).map((v) => ({ ...v, t: v.t.toISOString() })) : [],
        acquitte: l.acquitte,
      };
    }),
  };
}
if (pont3dActif) {
  // Les signaux continuent d'être analysés ; les écrans masqués ne dessinent pas.
  renduCentraleSuspendu = true;
  // Une seule barre en haut : celle du service 3D. On garde ici la ligne du fil d'Ariane,
  // à laquelle on rattache les commandes propres aux alarmes (pause et son).
  const commandes = el("div", "commandes-integrees");
  commandes.append($("btnAlarmes"), $("btnSon"));
  document.querySelector(".sous-barre").append(commandes);
  document.documentElement.classList.add("dans-vue3d");
  window.addEventListener("message", (event) => {
    const origineAttendue = location.protocol === "file:" ? "null" : location.origin;
    if (event.source !== window.parent || event.origin !== origineAttendue || event.data?.type !== "hopital3d:commande") return;
    const { action, id } = event.data;
    if (action === "visibilite") renduCentraleSuspendu = event.data.visible !== true;
    if (action === "demo" && $("appli").hidden) demarrerDemo();
    if (action === "deconnexion" && !$("appli").hidden) quitter();
    if (action === "patient" && !$("appli").hidden && litParId[id]) ouvrirLit(litParId[id]);
    if (action === "centrale" && !$("appli").hidden) ouvrirCentrale();
    if (action === "acquitter" && !$("appli").hidden && litParId[id]) acquitter(litParId[id], " depuis la vue 3D");
    if (action === "theme") appliquerTheme(event.data.theme);
    if (action === "son" && !$("appli").hidden) $("btnSon").click();
    envoyerVue3d(instantaneVue3d());
  });
  setInterval(() => envoyerVue3d(instantaneVue3d()), 200);
  envoyerVue3d(instantaneVue3d());
}
})();

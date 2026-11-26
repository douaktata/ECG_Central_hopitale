/* Petit générateur de PDF (A4, vectoriel), sans bibliothèque externe.
   Polices standard Helvetica / Helvetica-Bold (encodage WinAnsi : accents français pris en charge),
   rectangles, traits, courbes, texte, images JPEG. Origine en haut à gauche, unités en points (1 mm = 2,835 pt).
*/
"use strict";
window.PdfDoc = (() => {
  const MM = 72 / 25.4;
  const WIN = { "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89, "Š": 0x8A,
    "‹": 0x8B, "Œ": 0x8C, "Ž": 0x8E, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "˜": 0x98,
    "™": 0x99, "š": 0x9A, "›": 0x9B, "œ": 0x9C, "ž": 0x9E, "Ÿ": 0x9F };
  const REMPLACE = { "₂": "2", "≥": ">=", "≤": "<=", "→": "->", "←": "<-", "×": "x", " ": " ", " ": " ", " ": " ", "✓": "OK", "♥": "" };

  // Texte unicode -> chaîne d'octets WinAnsi
  function versWinAnsi(texte) {
    let out = "";
    for (const ch of String(texte)) {
      const r = REMPLACE[ch];
      if (r !== undefined) { out += r; continue; }
      const c = ch.codePointAt(0);
      if (WIN[ch]) out += String.fromCharCode(WIN[ch]);
      else if (c < 0x80 || (c >= 0xA0 && c <= 0xFF)) out += String.fromCharCode(c);
      else out += "?";
    }
    return out;
  }
  const echapper = (b) => b.replace(/[\\()]/g, (m) => "\\" + m).replace(/\r/g, "").replace(/\n/g, " ");
  const n = (v) => (Math.round(v * 100) / 100).toString();
  function rgb(c) {
    if (Array.isArray(c)) return c;
    const h = c.replace("#", "");
    const v = h.length === 3 ? h.split("").map((x) => parseInt(x + x, 16)) : [0, 2, 4].map((i) => parseInt(h.substr(i, 2), 16));
    return v.map((x) => x / 255);
  }

  // Mesure du texte : Arial a les mêmes chasses que Helvetica
  const mesure = document.createElement("canvas").getContext("2d");
  function largeur(texte, taille, gras) {
    mesure.font = (gras ? "bold " : "") + "100px Helvetica, Arial, sans-serif";
    return (mesure.measureText(String(texte)).width / 100) * taille;
  }

  class PdfDoc {
    constructor(options = {}) {
      this.L = 595.28; this.H = 841.89;
      this.pages = []; this.images = []; this.cour = null;
      this.titre = options.titre || "Document"; this.auteur = options.auteur || ""; this.sujet = options.sujet || "";
    }
    page() { this.cour = []; this.pages.push(this.cour); return this; }
    _op(s) { this.cour.push(s); }
    _y(y) { return this.H - y; }
    _fill(c) { const [r, g, b] = rgb(c); this._op(`${n(r)} ${n(g)} ${n(b)} rg`); }
    _stroke(c) { const [r, g, b] = rgb(c); this._op(`${n(r)} ${n(g)} ${n(b)} RG`); }
    _style(o) {
      if (o.fill) this._fill(o.fill);
      if (o.stroke) { this._stroke(o.stroke); this._op(`${n(o.lw || 0.6)} w`); }
      this._op(o.dash ? `[${o.dash.map(n).join(" ")}] 0 d` : "[] 0 d");
      this._op(o.cap === "round" ? "1 J 1 j" : "0 J 0 j");
    }
    _peindre(o) { this._op(o.fill && o.stroke ? "B" : o.fill ? "f" : "S"); }

    rect(x, y, w, h, o = {}) {
      this._op("q"); this._style(o);
      const r = o.rayon || 0;
      if (!r) this._op(`${n(x)} ${n(this._y(y + h))} ${n(w)} ${n(h)} re`);
      else {
        const k = 0.5523 * r, X = x, Y = y, R = x + w, B = y + h, Yp = (v) => n(this._y(v));
        this._op(`${n(X + r)} ${Yp(Y)} m ${n(R - r)} ${Yp(Y)} l ${n(R - r + k)} ${Yp(Y)} ${n(R)} ${Yp(Y + r - k)} ${n(R)} ${Yp(Y + r)} c`);
        this._op(`${n(R)} ${Yp(B - r)} l ${n(R)} ${Yp(B - r + k)} ${n(R - r + k)} ${Yp(B)} ${n(R - r)} ${Yp(B)} c`);
        this._op(`${n(X + r)} ${Yp(B)} l ${n(X + r - k)} ${Yp(B)} ${n(X)} ${Yp(B - r + k)} ${n(X)} ${Yp(B - r)} c`);
        this._op(`${n(X)} ${Yp(Y + r)} l ${n(X)} ${Yp(Y + r - k)} ${n(X + r - k)} ${Yp(Y)} ${n(X + r)} ${Yp(Y)} c h`);
      }
      this._peindre(o); this._op("Q"); return this;
    }
    cercle(cx, cy, r, o = {}) {
      this._op("q"); this._style(o);
      const k = 0.5523 * r, Y = (v) => n(this._y(v));
      this._op(`${n(cx + r)} ${Y(cy)} m ${n(cx + r)} ${Y(cy + k)} ${n(cx + k)} ${Y(cy + r)} ${n(cx)} ${Y(cy + r)} c`);
      this._op(`${n(cx - k)} ${Y(cy + r)} ${n(cx - r)} ${Y(cy + k)} ${n(cx - r)} ${Y(cy)} c`);
      this._op(`${n(cx - r)} ${Y(cy - k)} ${n(cx - k)} ${Y(cy - r)} ${n(cx)} ${Y(cy - r)} c`);
      this._op(`${n(cx + k)} ${Y(cy - r)} ${n(cx + r)} ${Y(cy - k)} ${n(cx + r)} ${Y(cy)} c h`);
      this._peindre(o); this._op("Q"); return this;
    }
    ligne(x1, y1, x2, y2, o = {}) {
      this._op("q"); this._style({ stroke: "#000", ...o });
      this._op(`${n(x1)} ${n(this._y(y1))} m ${n(x2)} ${n(this._y(y2))} l S Q`); return this;
    }
    // points : [[x, y], ...] ; null pour couper le tracé
    polyligne(points, o = {}) {
      this._op("q"); this._style({ stroke: "#000", cap: "round", ...o });
      let dedans = false, segs = [];
      for (const p of points) {
        if (!p) { dedans = false; continue; }
        segs.push(`${n(p[0])} ${n(this._y(p[1]))} ${dedans ? "l" : "m"}`); dedans = true;
      }
      if (o.fermer) segs.push("h");
      if (segs.length) this._op(segs.join(" ") + (o.fill ? (o.stroke ? " B" : " f") : " S"));
      this._op("Q"); return this;
    }
    texte(t, x, y, o = {}) {
      const taille = o.taille || 9, gras = !!o.gras;
      let s = String(t ?? "");
      if (o.maxL) while (s.length > 1 && largeur(s, taille, gras) > o.maxL) s = s.slice(0, -2) + "…";
      const w = largeur(s, taille, gras);
      const X = o.align === "right" ? x - w : o.align === "center" ? x - w / 2 : x;
      this._op("q"); this._fill(o.couleur || "#111");
      this._op(`BT /${gras ? "F2" : "F1"} ${n(taille)} Tf ${o.espacement ? n(o.espacement) + " Tc " : ""}${n(X)} ${n(this._y(y))} Td (${echapper(versWinAnsi(s))}) Tj ET Q`);
      return w;
    }
    // Texte justifié à gauche sur plusieurs lignes ; renvoie la position y suivante
    paragraphe(t, x, y, w, o = {}) {
      const taille = o.taille || 9, inter = o.interligne || taille * 1.35;
      for (const bloc of String(t).split("\n")) {
        let ligne = "";
        for (const mot of bloc.split(/\s+/)) {
          const essai = ligne ? ligne + " " + mot : mot;
          if (largeur(essai, taille, o.gras) > w && ligne) { this.texte(ligne, x, y, o); y += inter; ligne = mot; }
          else ligne = essai;
        }
        if (ligne) { this.texte(ligne, x, y, o); y += inter; }
      }
      return y;
    }
    largeur(t, taille, gras) { return largeur(t, taille, gras); }
    image(dataUrl, x, y, w, h, pxL, pxH) {
      if (!dataUrl || !dataUrl.startsWith("data:image/jpeg")) return this;
      const octets = atob(dataUrl.split(",")[1]);
      const id = this.images.length + 1;
      this.images.push({ octets, pxL, pxH });
      this._op(`q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(this._y(y + h))} cm /Im${id} Do Q`);
      return this;
    }

    // Assemblage du fichier PDF
    octets() {
      const objets = []; // chaînes d'octets
      const ajouter = (s) => { objets.push(s); return objets.length; };
      const catalogue = ajouter(null), racinePages = ajouter(null);
      const f1 = ajouter("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
      const f2 = ajouter("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
      const imgs = this.images.map((im) => ajouter({ flux: im.octets,
        dict: `/Type /XObject /Subtype /Image /Width ${im.pxL} /Height ${im.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode` }));
      const ressources = `<< /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> /XObject << ${imgs.map((o, i) => `/Im${i + 1} ${o} 0 R`).join(" ")} >> >>`;
      const kids = [];
      for (const ops of this.pages) {
        const contenu = ajouter({ flux: ops.join("\n"), dict: "" });
        kids.push(ajouter(`<< /Type /Page /Parent ${racinePages} 0 R /MediaBox [0 0 ${n(this.L)} ${n(this.H)}] /Resources ${ressources} /Contents ${contenu} 0 R >>`));
      }
      objets[catalogue - 1] = `<< /Type /Catalog /Pages ${racinePages} 0 R /PageLayout /OneColumn >>`;
      objets[racinePages - 1] = `<< /Type /Pages /Kids [${kids.map((k) => k + " 0 R").join(" ")}] /Count ${kids.length} >>`;
      const d = new Date(), p2 = (v) => String(v).padStart(2, "0");
      const date = `D:${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
      const chaine = (t) => "(" + echapper(versWinAnsi(t)) + ")";
      const info = ajouter(`<< /Title ${chaine(this.titre)} /Author ${chaine(this.auteur)} /Subject ${chaine(this.sujet)} /Producer (Centrale de surveillance ECG) /CreationDate (${date}) >>`);

      let sortie = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
      const positions = [];
      objets.forEach((o, i) => {
        positions.push(sortie.length);
        if (typeof o === "string") sortie += `${i + 1} 0 obj\n${o}\nendobj\n`;
        else sortie += `${i + 1} 0 obj\n<< ${o.dict} /Length ${o.flux.length} >>\nstream\n${o.flux}\nendstream\nendobj\n`;
      });
      const xref = sortie.length;
      sortie += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n` + positions.map((p) => String(p).padStart(10, "0") + " 00000 n \n").join("");
      sortie += `trailer\n<< /Size ${objets.length + 1} /Root ${catalogue} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      const b = new Uint8Array(sortie.length);
      for (let i = 0; i < sortie.length; i++) b[i] = sortie.charCodeAt(i) & 255;
      return b;
    }
    blob() { return new Blob([this.octets()], { type: "application/pdf" }); }
  }
  PdfDoc.MM = MM;
  return PdfDoc;
})();

/* Cœur 3D procédural (WebGL2), sans bibliothèque externe.
   Utilisé par la centrale de surveillance (hopital.html).

   API :  const c = Coeur3D.creer(canvas)
          c.battement(rr, premature)   -> onde R (contraction ventriculaire)
          c.ondeP()                    -> contraction auriculaire
          c.etat({ brady, tachy, fa, donnees }, dt)
          c.dessiner(t)                -> une image
          c.capture(largeur, hauteur, fond) -> image JPEG (dataURL) pour le rapport PDF
          c.reinitialiser()
*/
"use strict";
window.Coeur3D = (() => {
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/* ---------- Géométrie ---------- */
const V3 = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
const bosses = (x, y, z) => Math.sin(x * 1.7 + Math.sin(y * 2.3)) * Math.sin(y * 1.9 + Math.sin(z * 1.3)) * Math.sin(z * 2.1 + Math.sin(x * 1.1));

// Ventricules : sphère déformée -> cône arrondi, pointe (apex) vers le bas et la gauche du patient (+x), sillons
function formeVentricules(x, y, z) {
  const phi = Math.atan2(x, z), a = Math.max(0, -y), t = sstep(0.35, -1, y);
  const g1 = 0.30 + 0.30 * a, g2 = Math.PI - 0.15 - 0.2 * a;
  const haut = 1 - sstep(0.7, 0.95, y);
  const w1 = Math.exp(-((angDiff(phi, g1) / 0.10) ** 2)) * haut;            // sillon interventriculaire antérieur
  const w2 = Math.exp(-((angDiff(phi, g2) / 0.12) ** 2)) * haut;            // sillon postérieur
  const vd = 0.07 * Math.exp(-((angDiff(phi, -0.55) / 0.7) ** 2)) * (1 - t) * sstep(-0.9, 0.2, y); // ventricule droit
  const k = 1 - 0.05 * (w1 + w2) + vd + 0.012 * bosses(x * 3, y * 3, z * 3);
  let X = x * k * (1 - 0.30 * t), Z = z * 0.82 * k * (1 - 0.30 * t);
  const Y = 1.25 * y * (1 - 0.26 * sstep(0.3, 1, y)) - 0.22 * a * a * a;
  X += 0.33 * a * a; Z += 0.12 * a * a;
  const sillonCoro = Math.exp(-(((y - 0.66) / 0.07) ** 2));
  return { p: [X, Y, Z], attr: clamp(Math.max(w1, w2) * 0.9 + sillonCoro * 0.75, 0, 1) };
}
function surfaceVentricules(phi, y, off) {
  const s = Math.sqrt(Math.max(0, 1 - y * y));
  const p = formeVentricules(s * Math.sin(phi), y, s * Math.cos(phi)).p;
  const a = Math.max(0, -p[1] / 1.3);
  const n = V3.norm([p[0] - 0.33 * a * a, (p[1] + 0.3) * 0.35, p[2] - 0.12 * a * a]);
  return V3.add(p, V3.mul(n, off));
}
function lobe(c, r, amp, freq, graine) {
  return (x, y, z) => {
    const k = 1 + amp * bosses(x * freq + graine, y * freq, z * freq - graine);
    return { p: [c[0] + x * r[0] * k, c[1] + y * r[1] * k, c[2] + z * r[2] * k], attr: 0.15 };
  };
}
function maillageSphere(nLat, nLon, f) {
  const pos = [], uv = [], att = [];
  const add = (x, y, z, u, v) => { const r = f(x, y, z); pos.push(...r.p); att.push(r.attr); uv.push(u, v); };
  add(0, 1, 0, 0, 0);
  for (let i = 1; i < nLat; i++) {
    const th = Math.PI * i / nLat, y = Math.cos(th), s = Math.sin(th);
    for (let j = 0; j < nLon; j++) { const ph = 2 * Math.PI * j / nLon; add(s * Math.sin(ph), y, s * Math.cos(ph), j / nLon, i / nLat); }
  }
  add(0, -1, 0, 0, 1);
  const idx = [], dernier = pos.length / 3 - 1, ligne = (i) => 1 + (i - 1) * nLon;
  for (let j = 0; j < nLon; j++) idx.push(0, ligne(1) + j, ligne(1) + (j + 1) % nLon);
  for (let i = 1; i < nLat - 1; i++) for (let j = 0; j < nLon; j++) {
    const a = ligne(i) + j, b = ligne(i) + (j + 1) % nLon, c = ligne(i + 1) + j, d = ligne(i + 1) + (j + 1) % nLon;
    idx.push(a, c, b, b, c, d);
  }
  const r = ligne(nLat - 1);
  for (let j = 0; j < nLon; j++) idx.push(r + j, dernier, r + (j + 1) % nLon);
  return { pos, uv, att, idx, nor: normalesLisses(pos, idx) };
}
function normalesLisses(pos, idx) {
  const n = new Float32Array(pos.length);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
    const e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
    const f = V3.cross(e1, e2);
    for (const k of [a, b, c]) { n[k] += f[0]; n[k + 1] += f[1]; n[k + 2] += f[2]; }
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  return Array.from(n);
}
function catmull(pts, n) {
  const P = [V3.sub(V3.mul(pts[0], 2), pts[1]), ...pts, V3.sub(V3.mul(pts[pts.length - 1], 2), pts[pts.length - 2])];
  const out = [];
  for (let s = 0; s < pts.length - 1; s++) {
    const [p0, p1, p2, p3] = [P[s], P[s + 1], P[s + 2], P[s + 3]];
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      out.push([0, 1, 2].map((i) => 0.5 * (2 * p1[i] + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
function maillageTube(pts, r0, r1, nSeg = 10, nRad = 16) {
  const C = catmull(pts, nSeg), N = C.length;
  const T = C.map((_, i) => V3.norm(V3.sub(C[Math.min(N - 1, i + 1)], C[Math.max(0, i - 1)])));
  const Ns = [V3.norm(V3.cross(T[0], Math.abs(T[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]))];
  for (let i = 1; i < N; i++) { let n = Ns[i - 1]; n = V3.sub(n, V3.mul(T[i], V3.dot(n, T[i]))); Ns.push(V3.norm(n)); }
  const pos = [], nor = [], uv = [], att = [], idx = [];
  for (let i = 0; i < N; i++) {
    const B = V3.cross(T[i], Ns[i]), s = i / (N - 1), r = lerp(r0, r1, s);
    for (let j = 0; j < nRad; j++) {
      const a = 2 * Math.PI * j / nRad, d = V3.add(V3.mul(Ns[i], Math.cos(a)), V3.mul(B, Math.sin(a)));
      pos.push(...V3.add(C[i], V3.mul(d, r))); nor.push(...d); uv.push(s, j / nRad); att.push(0);
    }
  }
  for (let i = 0; i < N - 1; i++) for (let j = 0; j < nRad; j++) {
    const a = i * nRad + j, b = i * nRad + (j + 1) % nRad, c = (i + 1) * nRad + j, d = (i + 1) * nRad + (j + 1) % nRad;
    idx.push(a, b, c, b, d, c);
  }
  return { pos, nor, uv, att, idx };
}
function coronaire(chemin, r0, r1) { return maillageTube(chemin.map(([phi, y]) => surfaceVentricules(phi, y, 0.012)), r0, r1, 8, 10); }

// Couleurs (linéaires)
const C_MUSCLE = [0.42, 0.05, 0.06], C_OREILLETTE = [0.40, 0.045, 0.06], C_AORTE = [0.55, 0.08, 0.08],
      C_PULM = [0.20, 0.16, 0.45], C_VEINE = [0.16, 0.17, 0.48], C_VP = [0.50, 0.08, 0.09],
      C_CORO = [0.65, 0.05, 0.04], C_VCORO = [0.22, 0.18, 0.50];
// kind : 0 ventricules, 1 oreillette, 2 vaisseau, 3 coronaire (suit la contraction des ventricules)
function construireCoeur() {
  const m = [];
  const ajoute = (geo, o) => m.push({ geo, kind: 0, color: C_MUSCLE, center: [0, 0, 0], gloss: 1, fat: 0, onde: 0, glow: 0, ...o });
  ajoute(maillageSphere(140, 160, formeVentricules), { kind: 0, fat: 1 });
  // oreillettes et auricules
  ajoute(maillageSphere(48, 64, lobe([-0.72, 1.02, -0.08], [0.50, 0.44, 0.52], 0.05, 2.2, 1)), { kind: 1, color: C_OREILLETTE, center: [-0.72, 1.02, -0.08] });
  ajoute(maillageSphere(40, 56, lobe([-0.58, 1.08, 0.46], [0.30, 0.15, 0.24], 0.09, 3.2, 3)), { kind: 1, color: C_OREILLETTE, center: [-0.58, 1.08, 0.46] });
  ajoute(maillageSphere(48, 64, lobe([0.25, 1.04, -0.62], [0.56, 0.38, 0.44], 0.05, 2.2, 5)), { kind: 1, color: C_OREILLETTE, center: [0.25, 1.04, -0.62] });
  ajoute(maillageSphere(40, 56, lobe([0.80, 1.02, 0.30], [0.27, 0.14, 0.22], 0.09, 3.2, 7)), { kind: 1, color: C_OREILLETTE, center: [0.80, 1.02, 0.30] });
  // aorte (crosse) et ses branches
  ajoute(maillageTube([[-0.05, 0.75, 0.10], [-0.12, 1.4, 0.15], [-0.10, 1.95, 0.05], [0.15, 2.3, -0.2], [0.5, 2.25, -0.55], [0.66, 1.8, -0.78], [0.66, 0.9, -0.88], [0.6, 0.1, -0.88]], 0.25, 0.19, 12, 28), { kind: 2, color: C_AORTE, onde: 1 });
  ajoute(maillageTube([[-0.06, 2.1, 0.0], [-0.18, 2.6, 0.04], [-0.24, 3.0, 0.05]], 0.085, 0.07, 8, 14), { kind: 2, color: C_AORTE, onde: 1 });
  ajoute(maillageTube([[0.17, 2.28, -0.2], [0.17, 2.7, -0.18], [0.16, 3.02, -0.17]], 0.07, 0.06, 8, 14), { kind: 2, color: C_AORTE, onde: 1 });
  ajoute(maillageTube([[0.40, 2.25, -0.42], [0.5, 2.62, -0.45], [0.56, 2.95, -0.47]], 0.07, 0.06, 8, 14), { kind: 2, color: C_AORTE, onde: 1 });
  // tronc pulmonaire et artères pulmonaires
  ajoute(maillageTube([[0.22, 0.72, 0.38], [0.32, 1.25, 0.50], [0.36, 1.62, 0.25], [0.30, 1.75, 0.0]], 0.21, 0.19, 10, 24), { kind: 2, color: C_PULM, onde: 1 });
  ajoute(maillageTube([[0.30, 1.72, 0.05], [0.7, 1.86, -0.05], [1.05, 1.8, -0.32]], 0.14, 0.12, 10, 16), { kind: 2, color: C_PULM, onde: 1 });
  ajoute(maillageTube([[0.30, 1.72, 0.05], [0.05, 1.74, -0.32], [-0.45, 1.70, -0.42], [-0.92, 1.66, -0.45]], 0.14, 0.12, 10, 16), { kind: 2, color: C_PULM, onde: 1 });
  // veines caves
  ajoute(maillageTube([[-0.74, 1.25, -0.12], [-0.72, 1.9, -0.06], [-0.70, 2.55, 0.0]], 0.17, 0.165, 8, 20), { kind: 2, color: C_VEINE });
  ajoute(maillageTube([[-0.70, 0.75, -0.35], [-0.70, 0.3, -0.45], [-0.68, -0.1, -0.5]], 0.17, 0.17, 6, 20), { kind: 2, color: C_VEINE });
  // veines pulmonaires
  for (const [a, b] of [[[0.65, 1.12, -0.78], [1.15, 1.2, -0.95]], [[0.6, 0.9, -0.78], [1.1, 0.84, -0.98]], [[-0.15, 1.1, -0.92], [-0.6, 1.16, -1.18]], [[-0.1, 0.88, -0.92], [-0.55, 0.84, -1.18]]])
    ajoute(maillageTube([a, V3.mul(V3.add(a, b), 0.5), b], 0.085, 0.08, 6, 12), { kind: 2, color: C_VP });
  // artères coronaires (rouges) et veines cardiaques (bleues) à la surface
  ajoute(coronaire([[0.32, 0.70], [0.30, 0.4], [0.33, 0.0], [0.39, -0.4], [0.45, -0.7], [0.5, -0.92]], 0.032, 0.012), { kind: 3, color: C_CORO, glow: 1 });
  ajoute(coronaire([[0.31, 0.32], [0.55, 0.05], [0.80, -0.3], [0.95, -0.55]], 0.02, 0.009), { kind: 3, color: C_CORO, glow: 1 });
  ajoute(coronaire([[0.35, -0.05], [0.6, -0.35], [0.8, -0.65]], 0.017, 0.008), { kind: 3, color: C_CORO, glow: 1 });
  ajoute(coronaire([[0.30, 0.68], [0.8, 0.67], [1.4, 0.64], [2.0, 0.6], [2.6, 0.58]], 0.03, 0.016), { kind: 3, color: C_CORO, glow: 1 });
  ajoute(coronaire([[1.2, 0.65], [1.35, 0.2], [1.45, -0.3], [1.55, -0.6]], 0.018, 0.008), { kind: 3, color: C_CORO, glow: 1 });
  ajoute(coronaire([[-0.15, 0.70], [-0.7, 0.66], [-1.4, 0.62], [-2.1, 0.58], [-2.8, 0.56], [2.95, 0.4], [2.92, -0.1], [2.85, -0.6]], 0.03, 0.013), { kind: 3, color: C_CORO, glow: 1 });
  ajoute(coronaire([[-0.9, 0.64], [-0.95, 0.2], [-0.9, -0.25], [-0.8, -0.55]], 0.017, 0.008), { kind: 3, color: C_CORO, glow: 1 });
  ajoute(coronaire([[0.46, 0.62], [0.42, 0.3], [0.45, -0.1], [0.5, -0.5]], 0.022, 0.01), { kind: 3, color: C_VCORO });
  return m;
}

/* ---------- Shaders ---------- */
const VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec2 aUv; layout(location=3) in float aAttr;
uniform mat4 uProj, uView, uModel; uniform int uKind;
uniform float uV, uA, uTime, uTremV, uTremA, uOnde, uOndeAmp, uOndeOn, uRouge;
uniform vec3 uCenter;
out vec3 vPos; out vec3 vNor; out vec2 vUv; out float vAttr; out vec3 vLocal;
vec3 contracter(vec3 p, float c){
  const float HAUT = 0.95, BAS = -1.5;
  float h = clamp((HAUT - p.y) / (HAUT - BAS), 0., 1.);
  float a = max(0., -p.y / 1.3);
  vec2 axe = vec2(0.33 * a * a, 0.12 * a * a);
  vec2 q = p.xz - axe;
  q *= 1. - 0.16 * c * (0.35 + 0.65 * smoothstep(0., 0.6, h));     // compression radiale
  float an = 0.25 * c * h; float cs = cos(an), sn = sin(an);         // torsion (le cœur "essore")
  q = vec2(cs * q.x - sn * q.y, sn * q.x + cs * q.y);
  p.xz = q + axe;
  p.y = HAUT - (HAUT - p.y) * (1. - 0.09 * c);                       // l'apex remonte vers la base
  return p;
}
void main(){
  vec3 p = aPos, n = aNor; float tr = 0.;
  if (uKind == 0 || uKind == 3) { p = contracter(p, uV); tr = uTremV; if (uKind == 3) p += n * 0.012 * uRouge; }   // coronaires gonflées en tachycardie
  else if (uKind == 1) { p = uCenter + (p - uCenter) * (1. - 0.13 * uA); tr = uTremA; }
  else { float b = uOndeAmp * uOndeOn * exp(-pow((aUv.x - uOnde) / 0.12, 2.)); p += n * b * 0.045; tr = uTremV * 0.3; }
  if (tr > 0.) {
    float w = sin(uTime * 47. + p.y * 13. + p.x * 7.) * sin(uTime * 31. + p.z * 11. - p.y * 5.) + 0.5 * sin(uTime * 71. + p.x * 17.);
    p += n * w * 0.016 * tr;
  }
  vec4 wp = uModel * vec4(p, 1.);
  vPos = wp.xyz; vNor = mat3(uModel) * n; vUv = aUv; vAttr = aAttr; vLocal = aPos;
  gl_Position = uProj * uView * wp;
}`;
const FSH = `#version 300 es
precision highp float;
precision highp int;
in vec3 vPos; in vec3 vNor; in vec2 vUv; in float vAttr; in vec3 vLocal;
uniform vec3 uColor, uEmis, uCam; uniform float uGloss, uFat, uCyan, uRouge, uGlow, uV; uniform int uKind;
out vec4 frag;
float hash(vec3 p){ p = fract(p * 0.3183099 + .1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float bruit(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z); }
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0., 1.); }
void main(){
  vec3 N = normalize(vNor);
  if (!gl_FrontFacing) N = -N;
  // relief : fibres musculaires + irrégularités (bump mapping procédural)
  float h, amp;
  if (uKind == 2) { h = bruit(vec3(vUv.x * 30., vUv.y * 5., 0.)); amp = 0.0015; }
  else { float ang = atan(vLocal.x, vLocal.z);
    h = 0.5 * sin((vLocal.y * 2.2 + ang * 0.9) * 14. + bruit(vLocal * 3.) * 5.) + 0.6 * bruit(vLocal * 7.) + 0.3 * bruit(vLocal * 19.);
    amp = uKind == 3 ? 0.002 : 0.006; }
  vec3 dpx = dFdx(vPos), dpy = dFdy(vPos);
  vec3 r1 = cross(dpy, N), r2 = cross(N, dpx); float det = dot(dpx, r1);
  if (abs(det) > 1e-10) N = normalize(abs(det) * N - sign(det) * (dFdx(h) * amp * r1 + dFdy(h) * amp * r2));
  vec3 base = uColor;
  if (uKind <= 1) {
    base *= 0.8 + 0.3 * bruit(vLocal * 5.);
    base = mix(base, vec3(0.48, 0.30, 0.12), clamp(vAttr * uFat, 0., 1.) * (0.35 + 0.35 * bruit(vLocal * 11.)));   // graisse dans les sillons
  }
  float teinte = uKind == 2 ? 0.45 : 1.;
  base = mix(base, vec3(0.11, 0.06, 0.19) * (0.85 + 0.3 * bruit(vLocal * 4.)), uCyan * 0.9 * teinte);   // cyanose : violacé, terne (bradycardie)
  base = mix(base, vec3(0.13, 0.0, 0.012), uRouge * 0.8 * teinte);                                      // congestion rouge sombre (tachycardie)
  vec3 V = normalize(uCam - vPos);
  vec3 L1 = normalize(vec3(0.55, 0.75, 0.9)), L2 = normalize(vec3(-0.8, 0.15, 0.45)), L3 = normalize(vec3(-0.2, 0.5, -1.));
  float n1 = dot(N, L1);
  vec3 diff = vec3(max(0., (n1 + 0.45) / 1.45), max(0., (n1 + 0.12) / 1.12), max(0., (n1 + 0.12) / 1.12)) * vec3(1.2, 1.1, 1.05)
            + max(0., dot(N, L2)) * vec3(0.32, 0.38, 0.6) + max(0., dot(N, L3)) * vec3(0.5, 0.22, 0.28);
  vec3 amb = mix(vec3(0.06, 0.025, 0.03), vec3(0.17, 0.15, 0.2), 0.5 + 0.5 * N.y);
  vec3 col = base * (diff + amb);
  float nv = max(dot(N, V), 0.), F = 0.04 + 0.96 * pow(1. - nv, 5.);
  vec3 H1 = normalize(L1 + V), H2 = normalize(L2 + V);
  float sp = pow(max(dot(N, H1), 0.), 90.) * 1.4 + pow(max(dot(N, H1), 0.), 18.) * 0.12 + pow(max(dot(N, H2), 0.), 60.) * 0.35;
  col += sp * uGloss * (1. + 0.8 * uRouge) * (0.25 + F) * vec3(1., .95, .92);                                     // aspect humide
  vec3 R = reflect(-V, N);
  col += mix(vec3(0.05, 0.03, 0.04), vec3(0.6, 0.55, 0.6), smoothstep(-0.2, 0.8, R.y)) * F * uGloss * 0.6;
  col += pow(1. - nv, 2.5) * mix(vec3(0.55, 0.06, 0.05), vec3(0.18, 0.1, 0.3), uCyan) * 0.45 * (1. - 0.6 * uRouge);   // bord translucide
  if (!gl_FrontFacing) col *= 0.18;                                                         // intérieur des vaisseaux
  col += uEmis * (uKind == 2 ? 0.25 : 1.);
  if (uKind == 3) col += vec3(0.5, 0.02, 0.02) * uGlow * uV;
  frag = vec4(pow(aces(col * 0.95), vec3(1. / 2.2)), 1.);
}`;

const M4 = {
  mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
  persp(f, asp, n, fa) { const t = 1 / Math.tan(f / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (fa + n) / (n - fa); o[11] = -1; o[14] = 2 * fa * n / (n - fa); return o; },
  lookAt(e, c, u) {
    const z = V3.norm(V3.sub(e, c)), x = V3.norm(V3.cross(u, z)), y = V3.cross(z, x);
    return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -V3.dot(x, e), -V3.dot(y, e), -V3.dot(z, e), 1]);
  },
  rx(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); },
  rz(a) { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); },
  tr(x, y, z) { return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); },
  sc(s) { return new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1]); },
};


/* ---------- Mécanique : battements + état -> paramètres d'animation ---------- */
function creerMecanique() {
  const coeur = {
  tV: 9, tA: 9, tPrem: 9, ampV: 1, rr: 0.85, choc: 0, chocDir: [0, 0],
  sb: 0, st: 0, sfa: 0, actif: 0,
  onR(rr, prem) {
    this.tV = 0; if (rr) this.rr = clamp(rr, 0.25, 3);
    this.ampV = prem ? 0.6 : 1; if (prem) this.tPrem = 0;
    this.choc = 1; const a = Math.random() * 6.283; this.chocDir = [Math.cos(a), Math.sin(a)];
  },
  onP() { this.tA = 0; },
  maj(dt, e) {
    const k = 1 - Math.exp(-dt * 1.6);
    this.sb = lerp(this.sb, e.brady, k); this.st = lerp(this.st, e.tachy, k);
    this.sfa = lerp(this.sfa, e.fa ? 1 : 0, k); this.actif = lerp(this.actif, e.donnees ? 1 : 0, k);
    this.tV += dt; this.tA += dt; this.tPrem += dt; this.choc *= Math.exp(-dt * 7);
  },
  valeurs(t) {
    const sb = this.sb, st = this.st;
    // durée de la systole : raccourcit quand le cœur accélère, s'allonge (laborieuse) quand il ralentit
    const Ts = clamp(0.34 * Math.sqrt(this.rr), 0.16, 0.5) * (1 + 0.45 * sb);
    const u = this.tV / Ts;
    let c = 0;
    if (u < 1) {
      const normal = u < 0.35 ? 1 - (1 - u / 0.35) ** 3 : 1 - sstep(0.35, 1, u);
      // bradycardie : contraction en deux temps (le muscle "force"), puis relâchement lent
      const labeur = u < 0.62 ? 0.5 * sstep(0, 0.16, u) + 0.5 * sstep(0.36, 0.62, u) : 1 - sstep(0.62, 1, u);
      c = lerp(normal, labeur, sb);
    }
    // tachycardie : contractions faibles et saccadées, relâchement incomplet
    let V = c * this.ampV * (1 - 0.45 * st) * (1 - 0.12 * sb);
    if (c > 0.02) V += st * 0.09 * Math.sin(this.tV * 58);
    V = (V + 0.12 * st) * this.actif;
    const A = (this.tA < 0.13 ? Math.sin(Math.PI * this.tA / 0.13) * 0.85 : 0) * (1 - this.sfa) * this.actif;
    const tremV = (0.55 * st + 0.4 * sstep(0.55, 1, sb) * (0.5 + 0.5 * Math.sin(t * 1.7))) * this.actif;
    const tremA = (1.25 * this.sfa + 0.45 * st) * this.actif;
    const flash = Math.exp(-this.tPrem * 6);
    const emis = [0.2 * st * Math.max(0, V) + 0.5 * flash, 0.2 * flash, 0.01 * st];
    const emisA = [emis[0] + 0.18 * this.sfa * (0.6 + 0.4 * Math.sin(t * 23)), emis[1], emis[2] + 0.22 * this.sfa * (0.6 + 0.4 * Math.sin(t * 23))];
    return {
      V, A, tremV, tremA, emis, emisA,
      gonfle: 1 + 0.05 * st + 0.06 * sb,
      affaisse: sb * (0.13 + 0.02 * Math.sin(t * 0.9)),
      cyan: sb, rouge: st,
      onde: this.tV * 1.7, ondeAmp: this.ampV * (1 - 0.4 * st) * this.actif,
      secousse: (this.choc * 0.05 * (0.25 + st) + 0.008 * st * Math.sin(t * 61)) * this.actif,
    };
  },
};

  return coeur;
}

function creer(canvas) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false });
  const coeur = creerMecanique();
  let prog, U = {}, maillages = [], dernierS = null;
function initGL() {
  if (!gl) return false;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FSH)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  for (const n of ["uProj", "uView", "uModel", "uKind", "uV", "uA", "uTime", "uTremV", "uTremA", "uOnde", "uOndeAmp", "uOndeOn", "uCenter",
                   "uColor", "uEmis", "uCam", "uGloss", "uFat", "uCyan", "uRouge", "uGlow"]) U[n] = gl.getUniformLocation(prog, n);
  for (const m of construireCoeur()) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const tampon = (data, loc, taille) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, taille, gl.FLOAT, false, 0, 0); };
    tampon(m.geo.pos, 0, 3); tampon(m.geo.nor, 1, 3); tampon(m.geo.uv, 2, 2); tampon(m.geo.att, 3, 1);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(m.geo.idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    maillages.push({ ...m, vao, n: m.geo.idx.length, geo: null });
  }
  gl.enable(gl.DEPTH_TEST);
  return true;
}

// Caméra orbitale (glisser = tourner, molette = zoom, balancement automatique au repos)
const cam = { lacet: -0.35, tangage: 0.1, dist: 8.6, tTouche: -1e9 };
{
  let glisse = null;
  canvas.addEventListener("pointerdown", (e) => { glisse = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => {
    if (!glisse) return;
    cam.lacet -= (e.clientX - glisse.x) * 0.008; cam.tangage = clamp(cam.tangage + (e.clientY - glisse.y) * 0.006, -0.9, 0.9);
    glisse = { x: e.clientX, y: e.clientY }; cam.tTouche = performance.now();
  });
  canvas.addEventListener("pointerup", () => { glisse = null; });
  canvas.addEventListener("dblclick", () => { cam.lacet = -0.35; cam.tangage = 0.1; cam.dist = 8.6; });
  canvas.addEventListener("wheel", (e) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); cam.dist = clamp(cam.dist * (1 + e.deltaY * 0.001), 6, 18); }, { passive: false });
}

function rendre(t, s, w, h) {
  if (!w) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(1, Math.round(canvas.clientWidth * dpr)); h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }
  gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const asp = w / h;
  const auRepos = performance.now() - cam.tTouche > 4000;
  const lacet = cam.lacet + (auRepos ? 0.35 * Math.sin(t * 0.22) : 0);
  const dist = cam.dist * Math.max(1, 0.8 / asp);
  const cible = [0.05, 0.6, 0];
  const oeil = [cible[0] + dist * Math.sin(lacet) * Math.cos(cam.tangage), cible[1] + dist * Math.sin(cam.tangage), cible[2] + dist * Math.cos(lacet) * Math.cos(cam.tangage)];
  const proj = M4.persp(0.56, asp, 0.1, 100), vue = M4.lookAt(oeil, cible, [0, 1, 0]);
  // modèle : inclinaison anatomique + affaissement (brady) + gonflement + secousse (tachy)
  const sx = s.secousse * coeur.chocDir[0], sy = s.secousse * coeur.chocDir[1];
  let modele = M4.mul(M4.tr(sx, sy - s.affaisse * 0.9, 0), M4.rz(0.28));
  modele = M4.mul(modele, M4.rx(s.affaisse));
  modele = M4.mul(modele, M4.sc(s.gonfle));
  gl.useProgram(prog);
  gl.uniformMatrix4fv(U.uProj, false, proj); gl.uniformMatrix4fv(U.uView, false, vue); gl.uniformMatrix4fv(U.uModel, false, modele);
  gl.uniform1f(U.uV, s.V); gl.uniform1f(U.uA, s.A); gl.uniform1f(U.uTime, t);
  gl.uniform1f(U.uTremV, s.tremV); gl.uniform1f(U.uTremA, s.tremA);
  gl.uniform1f(U.uOnde, s.onde); gl.uniform1f(U.uOndeAmp, s.ondeAmp);
  gl.uniform3fv(U.uCam, oeil); gl.uniform1f(U.uCyan, s.cyan); gl.uniform1f(U.uRouge, s.rouge);
  for (const m of maillages) {
    gl.uniform1i(U.uKind, m.kind); gl.uniform3fv(U.uColor, m.color); gl.uniform3fv(U.uCenter, m.center);
    gl.uniform1f(U.uGloss, m.gloss); gl.uniform1f(U.uFat, m.fat); gl.uniform1f(U.uOndeOn, m.onde); gl.uniform1f(U.uGlow, m.glow);
    gl.uniform3fv(U.uEmis, m.kind === 1 ? s.emisA : s.emis);
    gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0);
  }
  gl.bindVertexArray(null);
}

  let pret = false;
  try { pret = initGL(); } catch (err) { console.error(err); pret = false; }

  return {
    disponible: pret,
    battement(rr, premature) { coeur.onR(rr, premature); },
    ondeP() { coeur.onP(); },
    etat(e, dt) { coeur.maj(dt, e); },
    reinitialiser(e) {
      coeur.sb = e ? e.brady : 0; coeur.st = e ? e.tachy : 0; coeur.sfa = e && e.fa ? 1 : 0;
      coeur.actif = e && e.donnees ? 1 : 0; coeur.tV = coeur.tA = coeur.tPrem = 9;
    },
    severite() { return { brady: coeur.sb, tachy: coeur.st, fa: coeur.sfa }; },
    dessiner(t) {
      if (!pret) return null;
      dernierS = coeur.valeurs(t);
      rendre(t, dernierS);
      return dernierS;
    },
    // Image fixe du cœur (fond opaque) pour le rapport PDF
    capture(largeur, hauteur, fond) {
      if (!pret) return null;
      const ancien = [canvas.width, canvas.height];
      canvas.width = largeur; canvas.height = hauteur;
      const t = performance.now() / 1000;
      const s = { ...coeur.valeurs(t), V: 0.15, A: 0, tremV: 0, tremA: 0, secousse: 0, emis: [0, 0, 0], emisA: [0, 0, 0] };
      const sauve = { ...cam }; cam.tTouche = performance.now();
      rendre(t, s, largeur, hauteur);
      const c2 = document.createElement("canvas"); c2.width = largeur; c2.height = hauteur;
      const ctx = c2.getContext("2d"); ctx.fillStyle = fond || "#ffffff"; ctx.fillRect(0, 0, largeur, hauteur);
      ctx.drawImage(canvas, 0, 0);
      Object.assign(cam, sauve);
      canvas.width = ancien[0]; canvas.height = ancien[1];
      return c2.toDataURL("image/jpeg", 0.9);
    },
  };
}

return { creer };
})();

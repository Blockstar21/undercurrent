// Shaped, jointed people: rounded torsos, two-part limbs with knees and elbows, gloved hands,
// boots, faces and gear, with a walk / run / crouch / idle animation driven by speed.
import * as THREE from 'three';
import { patchSkin, patchRim } from './fx.js';

const geoCache = {};
const G = (key, make) => geoCache[key] || (geoCache[key] = make());
const capsule = (r, len, rs = 12) => G(`cap${r}-${len}-${rs}`, () => new THREE.CapsuleGeometry(r, len, 6, rs));
const sphere = (r, w = 16, h = 12) => G(`sph${r}-${w}`, () => new THREE.SphereGeometry(r, w, h));
function lathe(key, pts, seg = 20) {
  return G(key, () => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg));
}
const std = (color, rough = 0.85, metal = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });

function mesh(geo, mat, parent, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); m.castShadow = true; return m; }
function joint(parent, x, y, z) { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; }

// limb segment hanging down from its joint: a tapered capsule
function segment(parent, r1, r2, len, mat) {
  const m = mesh(capsule((r1 + r2) / 2, len), mat, parent, 0, -len / 2, 0);
  m.scale.set(1, 1, 1);
  const top = mesh(sphere(r1, 12, 8), mat, parent, 0, 0, 0); top.scale.set(1, 0.9, 1);
  return m;
}


// Where the short haircut grows, on the head's unit sphere (front is -z): a hairline across the brow,
// a notch round each ear with sideburns in front of it, and down to a faded nape at the back.
const HAIR_LINE = [[0, 0.5], [0.6, 0.47], [1.05, 0.24], [1.25, -0.12], [1.42, -0.14], [1.58, 0.16], [1.95, 0.14], [2.35, -0.38], [Math.PI, -0.46]];
const hairMask = (nx, ny, nz, variant = 0) => {
  const az = Math.abs(Math.atan2(nx, -nz)); let t = HAIR_LINE[HAIR_LINE.length - 1][1];
  for (let k = 0; k < HAIR_LINE.length - 1; k++) { const [a0, t0] = HAIR_LINE[k], [a1, t1] = HAIR_LINE[k + 1]; if (az >= a0 && az <= a1) { const u = (az - a0) / (a1 - a0); t = t0 + (t1 - t0) * u * u * (3 - 2 * u); break; } }
  t += [0, 0.05, -0.02, 0.03][variant] * (az < 1 ? 1 : 0);                                    // hairlines differ a little
  const soft = 0.035 + (az > 2.2 ? 0.05 : 0);                                                  // the nape fades out
  const u = Math.max(0, Math.min(1, (ny - t + soft) / (soft * 2))); return u * u * (3 - 2 * u);
};
// A sculpted head: a dense sphere pushed into a skull with a brow ridge, eye sockets, cheekbones,
// a nose, lips and a tapering jaw and chin. Front of the face is -z.
const headGeo = (variant) => G('head' + variant, () => {
  const geo = new THREE.SphereGeometry(0.115, 64, 44), p = geo.attributes.position, v = new THREE.Vector3();
  const e = (a, b) => Math.exp(-(a * a + b * b));
  const jawW = [1, 1.1, 0.94, 1.06][variant], noseL = [1, 1.15, 0.9, 1.05][variant];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); const nx = v.x / 0.115, ny = v.y / 0.115, nz = v.z / 0.115, front = Math.max(0, -nz);
    let x = v.x * 0.86, y = v.y * 1.13, z = v.z * 1.02;
    if (ny < 0.05) { const k = Math.min(1, (0.05 - ny) / 1.05); x *= 1 - k * 0.34 / jawW; z *= 1 - k * 0.18 * (nz > 0 ? 1.6 : 0.4); } // jaw narrows, back of the neck tucks in
    if (ny < -0.55 && nz < 0) z -= 0.012 * front * Math.min(1, (-0.55 - ny) * 3); // chin
    z -= 0.022 * noseL * e(nx / 0.12, (ny + 0.1) / 0.26) * front;                  // nose
    z -= 0.007 * e(nx / 0.15, (ny + 0.3) / 0.07) * front;                            // nose tip and nostrils
    z += 0.012 * (e((nx - 0.34) / 0.16, (ny - 0.17) / 0.13) + e((nx + 0.34) / 0.16, (ny - 0.17) / 0.13)) * front; // eye sockets
    z -= 0.010 * e(nx / 0.7, (ny - 0.33) / 0.09) * front;                            // brow ridge
    x += Math.sign(nx) * 0.006 * e((Math.abs(nx) - 0.62) / 0.2, (ny + 0.02) / 0.2) * front; // cheekbones
    z -= 0.007 * e(nx / 0.32, (ny + 0.47) / 0.05) * front;                            // upper lip
    z -= 0.006 * e(nx / 0.28, (ny + 0.58) / 0.05) * front;                            // lower lip
    z += 0.003 * e(nx / 0.32, (ny + 0.525) / 0.025) * front;                          // mouth line
    z -= 0.009 * noseL * e(nx / 0.065, (ny - 0.06) / 0.2) * front;                   // narrow nose bridge running down from the brow
    z -= 0.0045 * (e((nx - 0.1) / 0.055, (ny + 0.31) / 0.06) + e((nx + 0.1) / 0.055, (ny + 0.31) / 0.06)) * front; // nostril wings
    { const ax = Math.abs(nx), fy = -ny; if (fy > 0.24 && fy < 0.6) { const lx = 0.17 + (fy - 0.24) * 0.45; z += 0.0032 * Math.exp(-(((ax - lx) / 0.03) ** 2)) * Math.sin((fy - 0.24) / 0.36 * Math.PI) * front; } } // smile lines
    z += 0.0018 * e(nx / 0.03, (ny + 0.43) / 0.045) * front;                         // philtrum groove
    z -= 0.0035 * (e((nx - 0.3) / 0.18, (ny - 0.0) / 0.07) + e((nx + 0.3) / 0.18, (ny - 0.0) / 0.07)) * front; // soft cheek under each eye
    z -= 0.006 * (e((nx - 0.36) / 0.2, (ny + 0.3) / 0.16) + e((nx + 0.36) / 0.2, (ny + 0.3) / 0.16)) * front; // cheek pads
    x -= Math.sign(nx) * 0.004 * e((Math.abs(nx) - 0.82) / 0.12, (ny - 0.28) / 0.16);  // temples
    x += Math.sign(nx) * 0.005 * jawW * e((Math.abs(nx) - 0.7) / 0.16, (ny + 0.5) / 0.12); // angle of the jaw
    z += 0.0025 * e(nx / 0.2, (ny + 0.68) / 0.03) * front;                           // crease above the chin
    z -= 0.004 * e(nx / 0.18, (ny + 0.8) / 0.08) * front;                            // chin pad
    { const hm = hairMask(nx, ny, nz, variant), l = Math.hypot(x, y, z), k = 1 + hm * 0.003 * [1, 0.6, 1, 1][variant] / l; x *= k; y *= k; z *= k; } // hair a few mm proud of the scalp
    p.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals(); return geo;
});


// Paint the face onto the head's sphere UVs: skin tone with blush, darker sockets, brows, lips,
// shading under the nose and jaw, and stubble or beard shadow. Same landmarks as the sculpt.
const faceTex = (variant, skin, hair, beard) => G('facetex' + variant + skin + '-' + hair, () => {
  const Wt = 256, Ht = 128, data = new Uint8Array(Wt * Ht * 4);
  // the texture is read as sRGB, so paint in sRGB values; the base tone is the same 0.78 shade (in linear light)
  // as the neck, ears and lids, so the face no longer reads as a darker, redder mask on a paler neck
  const srgb = (c) => { const o = { r: 0, g: 0, b: 0 }; c.getRGB(o, THREE.SRGBColorSpace); return o; };
  const sk = srgb(new THREE.Color(skin).multiplyScalar(0.78)), hc = srgb(new THREE.Color(hair));
  const e = (a, b) => Math.exp(-(a * a + b * b)), lerp = (a, b, t) => a + (b - a) * t;
  let s = 7 + variant * 13; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let j = 0; j < Ht; j++) for (let i = 0; i < Wt; i++) {
    const phi = (i + 0.5) / Wt * Math.PI * 2, th = (1 - (j + 0.5) / Ht) * Math.PI; // three's sphere UVs
    const nx = -Math.cos(phi) * Math.sin(th), ny = Math.cos(th), nz = Math.sin(phi) * Math.sin(th), front = Math.max(0, -nz);
    let r = sk.r, g = sk.g, b = sk.b;
    const n = (rnd() - 0.5) * 0.035; r += n; g += n; b += n;                        // pores
    const blush = 0.55 * (e((nx - 0.45) / 0.22, (ny + 0.12) / 0.2) + e((nx + 0.45) / 0.22, (ny + 0.12) / 0.2)) * front + 0.4 * e(nx / 0.1, (ny + 0.27) / 0.08) * front;
    r = lerp(r, r * 1.12 + 0.03, blush); g = lerp(g, g * 0.93, blush); b = lerp(b, b * 0.92, blush);
    const sock = (e((nx - 0.34) / 0.2, (ny - 0.17) / 0.15) + e((nx + 0.34) / 0.2, (ny - 0.17) / 0.15)) * front; // eye sockets a touch darker and cooler
    r *= 1 - sock * 0.28; g *= 1 - sock * 0.3; b *= 1 - sock * 0.22;
    const lip = e(nx / 0.27, (ny + 0.53) / 0.065) * front;
    r = lerp(r, sk.r * 0.78 + 0.08, lip * 0.85); g = lerp(g, sk.g * 0.6, lip * 0.85); b = lerp(b, sk.b * 0.62, lip * 0.85);
    const mouth = e(nx / 0.24, (ny + 0.525) / 0.012) * front; r *= 1 - mouth * 0.6; g *= 1 - mouth * 0.6; b *= 1 - mouth * 0.6;
    const nost = (e((nx - 0.058) / 0.024, (ny + 0.365) / 0.016) + e((nx + 0.058) / 0.024, (ny + 0.365) / 0.016)) * front; r *= 1 - nost * 0.5; g *= 1 - nost * 0.52; b *= 1 - nost * 0.5;
    const under = Math.max(0, Math.min(1, (-ny - 0.72) * 4)) * 0.45 + e(nx / 0.16, (ny + 0.41) / 0.035) * front * 0.1; r *= 1 - under; g *= 1 - under; b *= 1 - under;
    const brow = (e((nx - 0.33) / 0.17, (ny - 0.33) / 0.04) + e((nx + 0.33) / 0.17, (ny - 0.33) / 0.04)) * front;
    r = lerp(r, hc.r, brow * 0.9); g = lerp(g, hc.g, brow * 0.9); b = lerp(b, hc.b, brow * 0.9);
    const jawArea = Math.max(0, Math.min(1, (-ny - 0.25) * 3)) * (1 - lip) * Math.min(1, front * 2 + Math.max(0, Math.abs(nx) - 0.5));
    const lipTop = 1 - 0.75 * e(nx / 0.18, (ny + 0.43) / 0.06) * front; // stubble thins on the upper lip so it doesn't read as a painted moustache
    const sb = beard === 'beard' ? jawArea * 0.92 * (0.75 + rnd() * 0.25) : beard === 'stubble' ? jawArea * lipTop * 0.3 * (0.6 + rnd() * 0.4) : 0;
    r = lerp(r, hc.r, sb); g = lerp(g, hc.g, sb); b = lerp(b, hc.b, sb);
    { const hm = hairMask(nx, ny, nz, variant); if (hm > 0) {                              // short hair: strands running back, scalp showing through at the edges
      const col = Math.sin(i * 12.9898 + variant * 7.1) * 43758.5453, cv = col - Math.floor(col), strand = 0.6 + 0.55 * cv + (rnd() - 0.5) * 0.25; // a fixed shade per strand column, a little grain along it
      const cover = hm * (0.55 + 0.45 * hm) * (0.85 + rnd() * 0.15);
      r = lerp(r, hc.r * strand, cover); g = lerp(g, hc.g * strand, cover); b = lerp(b, hc.b * strand, cover); } }
    const k = (j * Wt + i) * 4; data[k] = Math.max(0, Math.min(255, r * 255)); data[k + 1] = Math.max(0, Math.min(255, g * 255)); data[k + 2] = Math.max(0, Math.min(255, b * 255)); data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, Wt, Ht, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
});


// Skin relief for the face, as a normal map on the same sphere UVs: pores, forehead lines, crow's feet,
// fine lines under the eyes and on the lips. Height field first, then slopes into normals.
const skinNormal = (variant) => G('skinnrm' + variant, () => {
  const Wt = 512, Ht = 256, H = new Float32Array(Wt * Ht), data = new Uint8Array(Wt * Ht * 4);
  const e = (a, b) => Math.exp(-(a * a + b * b));
  let s = 11 + variant * 29; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const age = [0.8, 0.5, 0.35, 1][variant];
  for (let j = 0; j < Ht; j++) for (let i = 0; i < Wt; i++) {
    const phi = (i + 0.5) / Wt * Math.PI * 2, th = (1 - (j + 0.5) / Ht) * Math.PI;
    const nx = -Math.cos(phi) * Math.sin(th), ny = Math.cos(th), nz = Math.sin(phi) * Math.sin(th), front = Math.max(0, -nz), ax = Math.abs(nx);
    let h = (rnd() - 0.5) * 0.16 * (0.5 + 0.5 * e((ax - 0.35) / 0.3, (ny + 0.2) / 0.25)); // pores, coarser on the cheeks and nose
    h -= age * 0.9 * Math.max(0, Math.sin(ny * 62)) ** 6 * e(nx / 0.5, (ny - 0.56) / 0.1) * front; // forehead lines
    const cx = ax - 0.62, cy = ny - 0.17, ca = Math.atan2(cy, cx), cr = Math.hypot(cx, cy);
    h -= age * 0.8 * Math.max(0, Math.sin(ca * 9)) ** 8 * e(cr / 0.11, 0) * (cx > -0.04 ? 1 : 0); // crow's feet
    h -= age * 0.5 * Math.max(0, Math.sin((ny - 0.05 + ax * 0.15) * 90)) ** 6 * e((ax - 0.33) / 0.12, (ny - 0.06) / 0.035) * front; // under the eyes
    h -= 0.6 * Math.max(0, Math.sin(nx * 140)) ** 4 * e(nx / 0.25, (ny + 0.53) / 0.06) * front; // lip lines
    h -= 0.5 * e(nx / 0.06, (ny - 0.4) / 0.05) * front * age;                       // frown line between the brows
    { const hm = hairMask(nx, ny, nz, variant); if (hm > 0) { const c = Math.sin(i * 78.233 + variant * 3.3) * 43758.5453; h += hm * ((c - Math.floor(c) - 0.5) * 0.45 + (rnd() - 0.5) * 0.12 + Math.sin(phi * 24 + th * 9) * 0.08); } } // hair strands: ridges per column, soft waves
    H[j * Wt + i] = h;
  }
  const k = 1.8;
  for (let j = 0; j < Ht; j++) for (let i = 0; i < Wt; i++) {
    const hl = H[j * Wt + (i + Wt - 1) % Wt], hr = H[j * Wt + (i + 1) % Wt], hd = H[Math.max(0, j - 1) * Wt + i], hu = H[Math.min(Ht - 1, j + 1) * Wt + i];
    let x = -(hr - hl) * k, y = -(hu - hd) * k, z = 1; const l = Math.hypot(x, y, z); x /= l; y /= l; z /= l;
    const o = (j * Wt + i) * 4; data[o] = (x * 0.5 + 0.5) * 255; data[o + 1] = (y * 0.5 + 0.5) * 255; data[o + 2] = (z * 0.5 + 0.5) * 255; data[o + 3] = 255;
  }
  const t = new THREE.DataTexture(data, Wt, Ht, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
});
// Outer ear: a flat shell with a rolled rim along the top and back, and a lobe.
const earGeo = () => G('earshell', () => {
  const sh = new THREE.Shape();
  sh.moveTo(0.012, 0.018); sh.bezierCurveTo(0.008, 0.036, -0.018, 0.04, -0.02, 0.016); sh.bezierCurveTo(-0.022, -0.004, -0.012, -0.02, -0.006, -0.03);
  sh.bezierCurveTo(-0.002, -0.04, 0.01, -0.04, 0.01, -0.028); sh.bezierCurveTo(0.012, -0.012, 0.016, 0.004, 0.012, 0.018);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.006, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.0035, bevelSegments: 3, curveSegments: 14 }); g.translate(0, 0, -0.003); return g;
});
const earRimGeo = () => G('earrim', () => {
  const c = new THREE.CubicBezierCurve3(new THREE.Vector3(0.008, 0.026, 0), new THREE.Vector3(-0.004, 0.044, 0), new THREE.Vector3(-0.03, 0.02, 0), new THREE.Vector3(-0.008, -0.026, 0));
  return new THREE.TubeGeometry(c, 16, 0.0034, 6, false);
});
// High-cut helmet shell on the head: its lower edge rises over the ears and drops at the back.
const HELM_EDGE = [[0, -0.08], [0.9, -0.06], [1.35, 0.07], [1.85, 0.07], [2.4, -0.18], [Math.PI, -0.24]];
const helmEdge = az => { az = Math.abs(az); for (let k = 0; k < HELM_EDGE.length - 1; k++) { const [a0, t0] = HELM_EDGE[k], [a1, t1] = HELM_EDGE[k + 1]; if (az <= a1) { const u = (az - a0) / (a1 - a0); return t0 + (t1 - t0) * u * u * (3 - 2 * u); } } return HELM_EDGE[HELM_EDGE.length - 1][1]; };
const helmGeo = () => G('helmhc', () => {
  const r = 0.132, g = new THREE.SphereGeometry(r, 40, 18, 0, Math.PI * 2, 0, Math.PI * 0.62), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i) / r, y = p.getY(i) / r, z = p.getZ(i) / r; const az = Math.atan2(x, -z), lo = helmEdge(az);
    if (y < lo) { const c = Math.sqrt(1 - lo * lo), h = Math.hypot(x, z) || 1; x = x / h * c; z = z / h * c; y = lo; }
    p.setXYZ(i, x * r * 0.98, 0.062 + y * r * 0.95, 0.008 + z * r * 1.08);
  }
  g.computeVertexNormals(); return g;
});
const helmRimGeo = () => G('helmrim', () => {
  const r = 0.132, pts = [];
  for (let k = 0; k < 64; k++) { const az = k / 64 * Math.PI * 2 - Math.PI, lo = helmEdge(az), c = Math.sqrt(1 - lo * lo); pts.push(new THREE.Vector3(Math.sin(az) * c * r * 0.98 * 1.005, 0.062 + lo * r * 0.95, 0.008 - Math.cos(az) * c * r * 1.08 * 1.005)); }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 96, 0.0045, 6, true);
});
// Ball cap: a six-panel crown fitted over the head (front panels a touch taller), stitched seams, a
// button, a curved brim with a down-bent edge, and a band round the lower edge.
const CAP_EDGE = [[0, 0.05], [1.0, 0.04], [1.5, -0.03], [2.3, -0.07], [Math.PI, -0.09]];
const capShape = (az) => { az = Math.abs(az); for (let k = 0; k < CAP_EDGE.length - 1; k++) { const [a0, t0] = CAP_EDGE[k], [a1, t1] = CAP_EDGE[k + 1]; if (az <= a1) { const u = (az - a0) / (a1 - a0); return t0 + (t1 - t0) * u * u * (3 - 2 * u); } } return CAP_EDGE[CAP_EDGE.length - 1][1]; };
const CAP = { r: 0.124, cy: 0.035, sx: 0.93, sy: 0.82, sz: 1.03 };
const capPt = (az, ny, grow = 1) => { const c = Math.sqrt(Math.max(0, 1 - ny * ny)), fr = Math.max(0, Math.cos(az)); return new THREE.Vector3(Math.sin(az) * c * CAP.r * CAP.sx * grow, CAP.cy + ny * CAP.r * CAP.sy * (1 + 0.08 * fr * Math.max(0, ny)), -Math.cos(az) * c * CAP.r * CAP.sz * grow); };
const capGeo = () => G('capcrown', () => {
  const g = new THREE.SphereGeometry(1, 36, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), az = Math.atan2(x, -z), lo = capShape(az); const v = capPt(az, Math.max(y, lo)); p.setXYZ(i, v.x, v.y, v.z); }
  g.computeVertexNormals(); return g;
});
const capBandGeo = () => G('capband', () => { const pts = []; for (let k = 0; k < 60; k++) { const az = k / 60 * Math.PI * 2 - Math.PI; pts.push(capPt(az, capShape(az) + 0.02, 1.012)); } return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 90, 0.004, 5, true); });
const capBrimGeo = () => G('capbrim', () => {
  const sh = new THREE.Shape(); sh.moveTo(-0.088, 0); for (let k = 0; k <= 20; k++) { const t = Math.PI - k / 20 * Math.PI; sh.lineTo(Math.cos(t) * 0.088, Math.sin(t) * 0.078); } sh.lineTo(-0.088, 0);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.0015, bevelSize: 0.0015, bevelSegments: 1, curveSegments: 4 }); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, p.getY(i) - 2.0 * x * x - 0.1 * Math.max(0, -z)); } g.computeVertexNormals(); return g;
});
let capSeamN = null;
const capSeams = () => { // seam ridges between the six panels, with a row of stitches beside each
  if (capSeamN) return capSeamN; const W = 256, Hh = 64, d = new Uint8Array(W * Hh * 4);
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
    const u = x / W, k = ((u - 0.75) * 6 % 1 + 1) % 1, dd = Math.min(k, 1 - k) * W / 6, ridge = Math.exp(-dd * dd / 3) * (k < 0.5 ? 1 : -1), stitch = (Math.abs(dd - 3) < 0.8 && y % 4 < 2) ? 1 : 0;
    const tw = Math.sin(x * Math.PI / 2) * ((y >> 1) & 1 ? 1 : -1), i = (y * W + x) * 4;
    d[i] = 128 + ridge * 70 + tw * 14; d[i + 1] = 128 + stitch * 50 + Math.sin(y * Math.PI / 2) * 14; d[i + 2] = 235; d[i + 3] = 255;
  }
  capSeamN = new THREE.DataTexture(d, W, Hh, THREE.RGBAFormat); capSeamN.magFilter = THREE.LinearFilter; capSeamN.needsUpdate = true; return capSeamN;
};
// Matte moulded armour for the intruder's shins and forearms: a shade lighter than the suit so the shapes read in the dark.
const _opArm = new WeakMap();
const opArmorM = (M) => { if (!_opArm.has(M)) { const m = new THREE.MeshStandardMaterial({ color: 0x1e2328, roughness: 0.55, metalness: 0.15, side: THREE.DoubleSide }); _opArm.set(M, m); } return _opArm.get(M); };
// Boot upper swept heel to toe: each cross-section is a flat-bottomed rounded arch whose width and height
// follow the foot (heel counter, high instep into the shaft, wide ball, low rounded toe box).
const bootZ = (u) => 0.052 - u * 0.232;
const bootTop = (u) => u < 0.32 ? -0.004 : u < 0.78 ? -0.004 - 0.044 * ((u - 0.32) / 0.46) ** 1.3 : -0.048 - 0.006 * (u - 0.78) / 0.22;
const bootGeo = () => G('bootupper', () => {
  const NU = 26, NA = 18, pos = [], idx = [], yb = -0.09;
  for (let i = 0; i <= NU; i++) {
    const u = i / NU, z = bootZ(u), end = Math.pow(Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, u)))), 0.42);
    const w = (0.047 + 0.013 * Math.exp(-(((u - 0.62) / 0.22) ** 2)) - (u > 0.85 ? (u - 0.85) * 0.06 : 0)) * end, top = yb + (bootTop(u) - yb) * (0.25 + 0.75 * end);
    for (let j = 0; j <= NA; j++) {
      const a = j / NA * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
      const x = w * Math.sign(c) * Math.abs(c) ** 0.7, yy = sn >= 0 ? yb + (top - yb) * (0.45 + 0.55 * sn ** 0.8) : yb + (top - yb) * 0.45 * (1 - Math.abs(sn) ** 3);
      pos.push(x, yy, z);
    }
  }
  for (let i = 0; i < NU; i++) for (let j = 0; j < NA; j++) { const a = i * (NA + 1) + j, b = a + NA + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); return g;
});
// Rounded block for straps, pockets, buckles and treads: a beveled extrusion, never a sharp box.

// A soft-sided pack: a pillow of cloth flat against the back, fuller low down where the load settles, a little
// narrower at the top, with seams that come from the shape, not a box with rounded edges.
const packPt = (W, H, D, u, a, out = 1) => {
  const c = Math.sqrt(Math.max(0, 1 - u * u)), x = Math.cos(a) * c, z = Math.sin(a) * c, sp = (v, e) => Math.sign(v) * Math.abs(v) ** e;
  const t = (1 - u) / 2; // 0 top, 1 bottom
  const px = sp(x, 0.45) * W / 2 * (0.86 + 0.14 * t) * out, py = sp(u, 0.5) * H / 2 * (u > 0 ? out : 1);
  const pz = z < 0 ? z * D * 0.12 : sp(z, 0.62) * D * (0.72 + 0.34 * t) * (1 - 0.12 * Math.exp(-((x / 0.35) ** 2)) * (1 - t)) * out; // slight dip in the upper middle where the lid strap pulls
  return new THREE.Vector3(px, py, pz);
};
const packGeo = (key, W, H, D, cap = 1) => G(key, () => {
  const g = new THREE.SphereGeometry(1, 36, 26, 0, Math.PI * 2, 0, Math.PI * cap), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const a = Math.atan2(v.z, v.x); const q = packPt(W, H, D, v.y, a, cap < 1 ? 1.045 : 1); p.setXYZ(i, q.x, q.y, q.z); }
  g.computeVertexNormals(); return g; });
// a strap that wraps round the front and sides of the pack at height u
const packStrap = (key, W, H, D, u, r = 0.0045) => G(key, () => {
  const pts = []; for (let k = 0; k <= 40; k++) { const a = -0.15 + (Math.PI + 0.3) * k / 40; pts.push(packPt(W, H, D, u, a, 1.03)); }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, r, 5); });
const rbox = (w, h, d, r = 0.004) => G('rbox' + [w, h, d, r].join('_'), () => {
  const bv = Math.min(r, d * 0.4, w * 0.3, h * 0.3), sh = roundRectShape(Math.max(0.001, w - bv * 2), Math.max(0.001, h - bv * 2), Math.min(r, (w - bv * 2) * 0.45, (h - bv * 2) * 0.45));
  const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.0005, d - bv * 2), bevelEnabled: true, bevelThickness: bv, bevelSize: bv, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, -(d - bv * 2) / 2); return g;
});
const flapGeo = (w, h, d) => { const g = rbox(w, d, h, Math.min(0.008, h * 0.4)).clone(); g.rotateX(Math.PI / 2); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const z = p.getZ(i), t = Math.max(0, (-z / (d / 2))); p.setY(i, p.getY(i) - 0.012 * t * t); } g.computeVertexNormals(); return g; }; // pouch flap: rounded, its front edge folding down over the pouch
function roundRectShape(w, h, r) { const s = new THREE.Shape(), x = -w / 2, y = -h / 2; s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s; }
// Gloved finger segment: a capsule that tapers toward the tip, flatter on the back than the palm side, with a
// padded pad underneath (-z, where fingers curl), a ridge of glove fabric bunching at the joint end, and on the
// last segment a fuller rounded fingertip.
function fingerSeg(r, L, tip) {
  const g = new THREE.CapsuleGeometry(r, L, 4, 10), p = g.attributes.position, h = L / 2 + r;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = (h - y) / (2 * h); // 0 at the joint end, 1 at the far end
    let k = 1 - 0.14 * t;
    if (tip) k *= 1 + 0.08 * Math.exp(-Math.pow((t - 0.78) / 0.14, 2));
    let zz = z * k * (z > 0 ? 0.82 : 1.05);
    if (z < 0) zz -= 0.0018 * Math.exp(-Math.pow((t - (tip ? 0.7 : 0.5)) / 0.2, 2)) * (-z / r);
    const ridge = 1 + 0.07 * Math.exp(-Math.pow((t - 0.12) / 0.05, 2));
    p.setXYZ(i, x * k * ridge, y, zz * ridge); }
  g.computeVertexNormals(); return g;
}
// Limb with a real silhouette: a lathe whose radius follows a profile from the joint down, so a thigh
// swells then tapers into the knee, a calf bulges, a forearm narrows to the wrist. Ends are rounded.
function limb(key, profile, len, sx = 1, sz = 1) {
  return G('limb' + key, () => {
    const pts = [new THREE.Vector2(0, 0.012)];
    const n = 14;
    for (let i = 0; i <= n; i++) { const t = i / n; let r = 0; for (let k = 0; k < profile.length - 1; k++) { const [t0, r0] = profile[k], [t1, r1] = profile[k + 1]; if (t >= t0 && t <= t1) { const u = (t - t0) / (t1 - t0), s = u * u * (3 - 2 * u); r = r0 + (r1 - r0) * s; break; } } pts.push(new THREE.Vector2(r, -t * len)); }
    pts.push(new THREE.Vector2(0, -len - 0.012));
    const g = new THREE.LatheGeometry(pts, 20); g.scale(sx, 1, sz); return g;
  });
}
// Limb with muscle shape: the same lathe, then pushed out where muscle sits. Front is -z. bump() is a soft hill
// along the limb; the front/back weights come from the angle round it, so a quad swells at the front of the thigh,
// a calf at the back of the shin, and the shin bone stays flatter.
const bump = (t, c, w) => Math.exp(-Math.pow((t - c) / w, 2));
function limbShaped(key, profile, len, sx, sz, shape) {
  return G('limbS' + key, () => {
    const g = limb('raw' + key, profile, len, 1, 1).clone(), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z); if (r < 1e-4) continue;
      const t = Math.min(1, Math.max(0, -y / len)), front = Math.max(0, -z / r), back = Math.max(0, z / r), side = Math.abs(x / r);
      const k = 1 + shape(t, front, back, side);
      p.setX(i, x * k); p.setZ(i, z * k);
    }
    g.scale(sx, 1, sz); g.computeVertexNormals(); return g;
  });
}
// Trousers bloused over the boot top: a soft roll of cloth that bunches in uneven folds round the ankle.
const blouseGeo = () => G('blouse', () => {
  const pts = []; const prof = [[0.046, 0.05], [0.048, 0.03], [0.054, 0.008], [0.059, -0.012], [0.06, -0.026], [0.057, -0.038], [0.0, -0.04]];
  for (const [r, y] of prof) pts.push(new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, 28), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z); if (r < 1e-4) continue;
    const a = Math.atan2(x, z), fold = Math.sin(a * 7 + 0.6) * 0.55 + Math.sin(a * 3 - 1.1) * 0.45, w = Math.exp(-Math.pow((y + 0.015) / 0.02, 2));
    const k = 1 + fold * 0.045 * w; p.setX(i, x * k); p.setZ(i, z * k); p.setY(i, y + fold * 0.004 * w);
  }
  g.computeVertexNormals(); return g;
});
// Torso shaped from a cylinder: broad chest and shoulders, a waist, flat back, a slight chest swell.
const torsoGeo = (build) => G('torso' + build, () => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 36, 14), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); const y = v.y + 0.5, a = Math.atan2(v.z, v.x); // y 0 = waist .. 1 = neck
    const w = y < 0.72 ? 0.165 + 0.058 * Math.pow(y / 0.72, 1.4) : 0.223 - 0.148 * Math.pow((y - 0.72) / 0.28, 1.25); // shoulders slope away from the neck instead of squaring off
    const d = y < 0.75 ? 0.115 + 0.035 * (y / 0.75) : 0.15 - 0.07 * Math.pow((y - 0.75) / 0.25, 1.4);
    let x = v.x * w * build, z = v.z * d;
    if (v.z < 0) z -= 0.022 * Math.exp(-Math.pow((y - 0.62) / 0.16, 2)) * Math.pow(Math.abs(Math.sin(a)), 2) * (1 - Math.abs(v.x) * 0.6); // chest
    if (v.z > 0) z *= 0.9; // flatter back
    if (y > 0.82 && Math.abs(v.x) > 0.5) v.y -= (y - 0.82) * 0.25 * (Math.abs(v.x) - 0.5); // sloping shoulders
    p.setXYZ(i, x, (v.y + 0.5) * 0.53 - 0.22, z);
  }
  g.computeVertexNormals(); return g;
});
// Woven fabric with stitched seams, as a normal map for uniforms.
let fabricN = null;
// fewer draw calls: inside each joint, fold the plain meshes that share a material into one mesh.
// meshes that have children, move on their own, glow or are switched on and off are left alone.
function mergeRig(root, keep) {
  const groups = []; root.traverse(o => { if (!o.isMesh) groups.push(o); });
  for (const gr of groups) {
    const byMat = new Map();
    for (const o of gr.children) {
      if (!o.isMesh || o.children.length || keep.includes(o) || o.material.transparent || o.material.isMeshBasicMaterial) continue;
      if (!byMat.has(o.material)) byMat.set(o.material, []); byMat.get(o.material).push(o);
    }
    for (const [mat, list] of byMat) {
      if (list.length < 2) continue;
      const geos = list.map(o => { o.updateMatrix(); const g = o.geometry.clone(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); if (!g.attributes.normal) g.computeVertexNormals(); if (!g.index) { const ix = new Uint32Array(g.attributes.position.count); for (let i = 0; i < ix.length; i++) ix[i] = i; g.setIndex(new THREE.BufferAttribute(ix, 1)); } g.applyMatrix4(o.matrix); return g; });
      let n = 0, ni = 0; for (const g of geos) { n += g.attributes.position.count; ni += g.index.count; }
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), idx = new Uint32Array(ni); let vb = 0, ib = 0;
      for (const g of geos) { pos.set(g.attributes.position.array, vb * 3); nor.set(g.attributes.normal.array, vb * 3); uv.set(g.attributes.uv.array, vb * 2); const gi = g.index.array; for (let i = 0; i < gi.length; i++) idx[ib + i] = gi[i] + vb; ib += gi.length; vb += g.attributes.position.count; g.dispose(); }
      const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); mg.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); mg.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); mg.setIndex(new THREE.BufferAttribute(idx, 1)); mg.computeBoundingSphere();
      const mm = new THREE.Mesh(mg, mat); mm.castShadow = true; gr.add(mm);
      for (const o of list) gr.remove(o);
    }
  }
}
let _blobT = null;
function blobTex() { // soft contact shadow: dark centre fading smoothly to nothing
  if (_blobT) return _blobT;
  const n = 64, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = Math.hypot(x - n / 2 + 0.5, y - n / 2 + 0.5) / (n / 2); const a = Math.max(0, 1 - r); const i = (y * n + x) * 4; d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = Math.round(255 * a * a * (3 - 2 * a)); }
  _blobT = new THREE.DataTexture(d, n, n); _blobT.needsUpdate = true; return _blobT;
}
const _bq = new THREE.Quaternion(), _bq2 = new THREE.Quaternion(), _be = new THREE.Euler(), _bv = new THREE.Vector3();
let _halo = null;
function haloTex() {
  if (_halo) return _halo;
  const n = 32, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = Math.hypot(x - n / 2 + 0.5, y - n / 2 + 0.5) / (n / 2); const a = Math.max(0, 1 - r); const i = (y * n + x) * 4; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = Math.round(255 * a * a); }
  _halo = new THREE.DataTexture(d, n, n); _halo.needsUpdate = true; return _halo;
}
// Uniform cloth: the twill weave plus creases where the fabric bunches at each end of a limb
// (knees, elbows, waist and the backs of the joints) and side seams, on the limb's own lathe UVs.
let clothN = null;
function clothNormal() {
  if (clothN) return clothN;
  const W = 256, H = 256, ht = new Float32Array(W * H), d = new Uint8Array(W * H * 4);
  let sd = 5; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  const ph = Array.from({ length: 16 }, () => rnd() * 6.28);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W, v = y / H, ends = Math.exp(-((v / 0.12) ** 2)) + Math.exp(-(((1 - v) / 0.14) ** 2));
    const back = 0.5 + 0.5 * Math.cos((u - 0.25) * Math.PI * 2);            // folds gather more on one side of the joint
    let h = 0;
    for (let k = 0; k < 3; k++) h += Math.sin(v * (70 + k * 23) + Math.sin(u * 6.28 * (2 + k) + ph[k]) * (1.6 + k) + ph[k + 3]) * (0.55 - k * 0.12);
    h *= ends * (0.45 + 0.55 * back);
    h += 0.25 * Math.sin(v * 9 + Math.sin(u * 12.56 + ph[7]) * 2) * (1 - ends) * 0.4;  // soft drape down the middle
    ht[y * W + x] = h;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const hx = ht[y * W + (x + 1) % W] - ht[y * W + (x + W - 1) % W], hy = ht[Math.min(H - 1, y + 1) * W + x] - ht[Math.max(0, y - 1) * W + x];
    const wx = Math.sin(x * Math.PI / 2) * (((y >> 1) & 1) ? 1 : -1), wy = Math.sin(y * Math.PI / 2) * (((x >> 1) & 1) ? 1 : -1);
    const seam = (x % 128 < 2 ? 1 : 0) * (x % 128 === 0 ? 1 : -1), i = (y * W + x) * 4;
    d[i] = Math.max(0, Math.min(255, 128 - hx * 90 + wx * 18 + seam * 50)); d[i + 1] = Math.max(0, Math.min(255, 128 - hy * 90 + wy * 18)); d[i + 2] = 240; d[i + 3] = 255;
  }
  clothN = new THREE.DataTexture(d, W, H, THREE.RGBAFormat); clothN.wrapS = clothN.wrapT = THREE.RepeatWrapping; clothN.magFilter = THREE.LinearFilter; clothN.minFilter = THREE.LinearMipmapLinearFilter; clothN.generateMipmaps = true; clothN.needsUpdate = true; return clothN;
}
function fabricNormal() {
  if (fabricN) return fabricN;
  const s = 64, d = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const wx = Math.sin(x * Math.PI / 2) * (((y >> 1) & 1) ? 1 : -1), wy = Math.sin(y * Math.PI / 2) * (((x >> 1) & 1) ? 1 : -1);
    const seam = (x % 32 === 0 ? 1 : 0), i = (y * s + x) * 4;
    d[i] = 128 + wx * 22 + seam * 60; d[i + 1] = 128 + wy * 22; d[i + 2] = 245; d[i + 3] = 255;
  }
  fabricN = new THREE.DataTexture(d, s, s, THREE.RGBAFormat); fabricN.wrapS = fabricN.wrapT = THREE.RepeatWrapping; fabricN.repeat.set(6, 6); fabricN.needsUpdate = true; return fabricN;
}

export function makeHuman(opts = {}) {
  const kind = opts.kind || 'guard', idx = opts.idx || 0;
  const skinTone = [0xc69a7a, 0x8d5f43, 0xe0b896, 0x6b4630][idx % 4];
  const M = kind === 'guard' ? {
    suit: std(({ ship: [0xc8621e, 0xb85a1c, 0xcf6a24, 0xbd5e20], rig: [0xa3261c, 0x962318, 0xab2b20, 0x9c2a1e] }[opts.uniform] || [0x34495c, 0x3d4b5a, 0x33445a, 0x46515e])[idx % 4], 0.9),
    vest: std(0x1e262d, 0.75), gear: std(0x2b343c, 0.6, 0.1), skin: std(new THREE.Color(skinTone).multiplyScalar(0.78).getHex(), 0.6, 0, { emissive: new THREE.Color(skinTone).multiplyScalar(0.03) }),
    boot: std(0x121416, 0.55), glove: std(0x1a1c1f, 0.7), helmet: std(0x1f262c, 0.62, 0.08, { normalMap: fabricNormal(), normalScale: new THREE.Vector2(0.15, 0.15) }),
    refl: std(0xd8ded0, 0.4, 0, { emissive: 0x2a2d26 }), accent: new THREE.MeshBasicMaterial({ color: [0xff5533, 0x33aaff, 0xffcc22, 0x55ff88][idx % 4] }),
  } : {
    suit: std(0x0e1114, 0.95), vest: std(0x15191d, 0.8), gear: std(0x22272c, 0.5, 0.3), skin: std(0x0e1114, 0.95),
    boot: std(0x0b0c0e, 0.6), glove: std(0x111315, 0.7), helmet: std(0x15181c, 0.5, 0.2),
    refl: std(0x15181c, 0.8), accent: new THREE.MeshBasicMaterial({ color: 0x55ff77 }),
  };
  { // cloth catches the light at grazing angles (a soft sheen along the edges of sleeves, legs and shoulders), so a
    // uniform reads as fabric, and the Operator's black suit reads as a body in the light instead of a flat cut-out
    const base = M.suit.color.clone(), op = kind !== 'guard';
    M.suit = new THREE.MeshPhysicalMaterial({ color: op ? 0x12161a : base, roughness: op ? 0.88 : 0.86, metalness: 0,
      sheen: op ? 1 : 0.3, sheenRoughness: op ? 0.45 : 0.55, sheenColor: op ? new THREE.Color(0x2c3846) : base.clone().multiplyScalar(0.55) });
  }
  M.suit.normalMap = clothNormal(); M.suit.normalScale = new THREE.Vector2(0.7, 0.7); M.vest.normalMap = fabricNormal(); M.vest.normalScale = new THREE.Vector2(0.8, 0.8);
  const root = new THREE.Group();
  if (kind === 'guard') { const hs = [1.0, 1.04, 0.95, 1.02][idx % 4], ws = [1.0, 1.08, 0.94, 1.12][idx % 4]; root.scale.set(ws, hs, ws); }
  const pelvis = joint(root, 0, 0.98, 0);
  // hips
  const hips = mesh(G('hips3', () => { // pelvis: flat-fronted below the belt, glutes behind, sides tucking in under the hip bone, a fly seam at the front
    const g = lathe('hips2raw', [[0, -0.115], [0.12, -0.108], [0.16, -0.06], [0.17, -0.005], [0.166, 0.05], [0.158, 0.1], [0, 0.12]]).clone(), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z); if (r < 1e-4) continue; const nz = z / r, ax = Math.abs(x / r);
      let zz = z * 0.72;
      if (nz < 0) zz *= 0.84 - 0.06 * Math.max(0, -y / 0.1);                                    // flatter belly
      else zz *= 1 + 0.16 * Math.pow(nz, 2) * Math.exp(-Math.pow((y + 0.05) / 0.06, 2)) * (1 - 0.6 * Math.pow(ax, 4)) + 0.06 * Math.pow(nz, 6) * Math.exp(-Math.pow((y + 0.05) / 0.05, 2)) * -1; // two glutes with a cleft
      const xx = x * (1 - 0.06 * Math.exp(-Math.pow((y + 0.07) / 0.05, 2)) * ax);                 // tuck at the sides below the hip bone
      p.setXYZ(i, xx, y, zz - (nz < 0 ? 0.0025 * Math.exp(-Math.pow(x / 0.004, 2)) * Math.max(0, Math.min(1, (0.02 - y) / 0.04)) : 0)); }
    g.computeVertexNormals(); return g; }), M.suit, pelvis);
  // duty belt: a flat strap snug round the hips, a buckle, keepers, and squared-off pouches with flaps
  const belt = mesh(lathe('belt2', [[0.1695, -0.024], [0.1745, -0.022], [0.176, 0], [0.1745, 0.022], [0.1695, 0.024]], 36), M.gear, pelvis, 0, 0.06, 0); belt.scale.set(1, 1, 0.74);
  mesh(rbox(0.05, 0.04, 0.012, 0.006), std(0x4a5056, 0.35, 0.75), pelvis, 0, 0.06, -0.131);
  for (const s of [-1, 1]) {
    for (const a of [0.55, 1.25, 2.1]) { const kx = Math.sin(a) * 0.178 * s, kz = -Math.cos(a) * 0.178 * 0.74; const k = mesh(rbox(0.016, 0.052, 0.006, 0.003), M.gear, pelvis, kx, 0.06, kz); k.rotation.y = -s * a; } // keepers
    const a = 0.62, px = Math.sin(a) * 0.19 * s, pz = -Math.cos(a) * 0.19 * 0.74 - 0.008;
    const pouch = mesh(rbox(0.062, 0.072, 0.036, 0.01), M.vest, pelvis, px, 0.035, pz); pouch.rotation.y = -s * a;
    const fl = mesh(G('beltflap', () => flapGeo(0.066, 0.016, 0.042)), M.vest, pelvis, px, 0.074, pz); fl.rotation.y = -s * a;
  }
  if (kind === 'guard') { const cc = mesh(rbox(0.05, 0.06, 0.03, 0.01), M.gear, pelvis, -0.12, 0.04, 0.12); cc.rotation.y = 0.6; } // cuff case at the back
  // legs
  const legs = [-1, 1].map(s => {
    const hip = joint(pelvis, s * 0.1, -0.05, 0);
    mesh(limbShaped('thigh', [[0, 0.098], [0.18, 0.102], [0.55, 0.088], [0.9, 0.066], [1, 0.064]], 0.42, 1, 0.95, (t, f, b, sd) => 0.09 * f * bump(t, 0.38, 0.22) + 0.05 * b * bump(t, 0.12, 0.14) - 0.04 * sd * bump(t, 0.6, 0.3) + 0.05 * f * bump(t, 0.93, 0.06)), M.suit, hip, 0, 0.0, 0); // quads at the front, seat at the back, knee cap
    mesh(G('cargo', () => { const g = rbox(0.09, 0.1, 0.04, 0.012).clone(); g.rotateY(Math.PI / 2); const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getX(i) > 0.004) p.setX(i, p.getX(i) + 0.006 * (1 - (p.getY(i) / 0.05) ** 2)); g.computeVertexNormals(); return g; }), M.suit, hip, s * 0.092, -0.2, 0.0).rotation.y = s < 0 ? Math.PI : 0; // bellows pocket, fuller at the middle (turned, not mirrored, so it keeps its faces)
    mesh(G('cargoflap', () => { const g = rbox(0.095, 0.028, 0.012, 0.005).clone(); g.rotateY(Math.PI / 2); return g; }), M.vest, hip, s * 0.094, -0.15, 0.0);
    if (kind === 'guard') { }
    else {
      const pad = mesh(G('opknee', () => { const g = new THREE.SphereGeometry(0.075, 18, 12, Math.PI * 0.15, Math.PI * 0.7, Math.PI * 0.2, Math.PI * 0.6); g.rotateY(Math.PI / 2 + Math.PI); return g; }), M.vest, hip, 0, -0.44, 0.0); pad.scale.set(0.9, 1.1, 1.0);
      for (const y of [-0.39, -0.5]) mesh(G('opkneestrap', () => new THREE.TorusGeometry(0.064, 0.006, 5, 18)), M.gear, hip, 0, y, 0.004).rotation.x = Math.PI / 2;
      if (s > 0) { // thigh rig with a tool holster
        for (const y of [-0.1, -0.22]) mesh(G('opthighstrap', () => new THREE.TorusGeometry(0.094, 0.008, 5, 20)), M.gear, hip, 0, y, 0).rotation.x = Math.PI / 2;
        const hol = mesh(G('ophol', () => new THREE.ExtrudeGeometry(roundRectShape(0.08, 0.17, 0.025), { depth: 0.04, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 3 })), M.vest, hip, 0.09, -0.17, -0.02); hol.rotation.y = Math.PI / 2;
        const grip = mesh(capsule(0.016, 0.06, 8), std(0x3a4046, 0.35, 0.7), hip, 0.11, -0.05, -0.02); grip.rotation.z = -0.15;
      }
    }
    const knee = joint(hip, 0, -0.44, 0);
    if (kind === 'guard') { // hard-shell knee pad that moves with the knee, with its strap
      const kp = mesh(G('gknee', () => { const g = new THREE.SphereGeometry(0.072, 18, 12, Math.PI * 0.12, Math.PI * 0.76, Math.PI * 0.18, Math.PI * 0.64); g.rotateY(Math.PI / 2 + Math.PI); return g; }), M.gear, knee, 0, 0.0, -0.004); kp.scale.set(1.02, 1.18, 0.8); kp.material = M.gear.clone(); kp.material.side = THREE.DoubleSide;
      mesh(G('gkneestrap', () => new THREE.TorusGeometry(0.066, 0.006, 5, 18)), M.vest, knee, 0, -0.05, 0.002).rotation.x = Math.PI / 2;
    }
    mesh(limbShaped('calf', [[0, 0.066], [0.25, 0.07], [0.6, 0.056], [0.95, 0.047], [1, 0.047]], 0.42, 1, 1.05, (t, f, b, sd) => 0.24 * b * b * bump(t, 0.27, 0.18) - 0.05 * f * bump(t, 0.5, 0.35) + 0.02 * sd * bump(t, 0.3, 0.2)), M.suit, knee, 0, 0.0, 0); // calf muscle at the back, flat shin bone
    mesh(blouseGeo(), M.suit, knee, 0, -0.34, 0); // trousers bunched over the boot top
    if (kind !== 'guard') { // moulded shin guard over the front of the calf, held by two straps
      const sgd = mesh(G('opshin', () => new THREE.CylinderGeometry(0.081, 0.063, 0.24, 14, 4, true, Math.PI - 0.85, 1.7)), opArmorM(M), knee, 0, -0.2, 0); sgd.scale.z = 1.05;
      for (const y of [-0.12, -0.28]) { const st = mesh(G('opshinstrap' + y, () => new THREE.TorusGeometry(y > -0.2 ? 0.071 : 0.058, 0.005, 4, 18)), M.gear, knee, 0, y, 0); st.rotation.x = Math.PI / 2; st.scale.y = 1.05; }
    }
    const ankle = joint(knee, 0, -0.43, 0);
    // boot: shaft, rounded toe box, heel, a thick lugged sole and laces up the front
    mesh(limb('bootshaft', [[0, 0.056], [0.5, 0.058], [1, 0.062]], 0.12, 1, 1.05), M.boot, ankle, 0, 0.07, 0);
    mesh(bootGeo(), M.boot, ankle, 0, 0, 0); // one sculpted upper: heel counter, instep, low toe box
    const sole = mesh(G('sole', () => { const sh = new THREE.Shape(); sh.moveTo(-0.05, 0.06); sh.lineTo(-0.056, -0.05); sh.quadraticCurveTo(-0.058, -0.168, 0, -0.172); sh.quadraticCurveTo(0.058, -0.168, 0.056, -0.05); sh.lineTo(0.05, 0.06); sh.quadraticCurveTo(0, 0.088, -0.05, 0.06); const g = new THREE.ExtrudeGeometry(sh, { depth: 0.028, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 }); g.rotateX(Math.PI / 2); return g; }), M.gear, ankle, 0, -0.058, -0.015);
    for (let k = 0; k < 4; k++) { const lug = mesh(G('lug', () => { const g = rbox(0.09, 0.012, 0.01, 0.004).clone(); g.rotateX(Math.PI / 2); return g; }), M.gear, ankle, 0, -0.094, -0.13 + k * 0.05); lug.scale.x = k === 0 ? 0.7 : 1; }
    { // laces lying across the instep
      for (let k = 0; k < 4; k++) { const u = 0.3 + k * 0.075, z = bootZ(u), y = bootTop(u) + 0.003; const lace = mesh(capsule(0.0032, 0.034, 5), std(0x2c3034, 0.8), ankle, 0, y, z); lace.rotation.z = Math.PI / 2; lace.rotation.y = (k % 2 ? 0.25 : -0.25); }
    }
    return { hip, knee, ankle };
  });
  // torso
  const spine = joint(pelvis, 0, 0.1, 0);
  const chest = joint(spine, 0, 0.2, 0);
  const torso = mesh(torsoGeo(kind === 'guard' ? 1 : 0.94), M.suit, chest, 0, 0, 0);
  const collar = mesh(G('collar', () => new THREE.TorusGeometry(0.068, 0.018, 8, 22)), M.suit, chest, 0, 0.29, 0.005); collar.rotation.x = Math.PI / 2 - 0.25; collar.scale.set(1, 1.1, 1);
  if (kind === 'guard') {
    for (const sd of [-1, 1]) { // front and back panels of the vest, rounded and padded
      // plate-carrier panel: cut away at the arms with a scooped neck and shoulder straps, curved round the torso
      const pl = mesh(G('vestpanel' + sd, () => {
        const sh = new THREE.Shape(); sh.moveTo(-0.19, -0.18); sh.lineTo(0.19, -0.18); sh.lineTo(0.2, 0.02); sh.quadraticCurveTo(0.2, 0.13, 0.13, 0.15);
        sh.lineTo(0.12, 0.18); sh.lineTo(0.065, 0.18); sh.quadraticCurveTo(0, sd < 0 ? 0.08 : 0.15, -0.065, 0.18); sh.lineTo(-0.12, 0.18); sh.lineTo(-0.13, 0.15); sh.quadraticCurveTo(-0.2, 0.13, -0.2, 0.02);
        const g = new THREE.ExtrudeGeometry(sh, { depth: 0.045, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.004, bevelSegments: 2, curveSegments: 8 });
        const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setZ(i, p.getZ(i) - sd * 1.1 * x * x); } g.computeVertexNormals(); return g;
      }), M.vest, chest, 0, 0.03, sd * 0.118 - (sd < 0 ? 0.035 : 0));
      if (sd < 0) pl.position.z -= 0.024; else pl.position.z += 0.008; // clear of the chest and back
      for (const y of [-0.06, 0.06]) { const b = mesh(G('reflband' + sd, () => { const g = new THREE.CylinderGeometry(0.003, 0.003, 0.38, 6, 24); g.rotateZ(Math.PI / 2); g.scale(1, 4.6, 1); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setZ(i, p.getZ(i) - sd * 1.1 * x * x); } g.computeVertexNormals(); return g; }), M.refl, chest, 0, y, sd * (0.118 + 0.022) + (sd < 0 ? -0.06 : 0.0)); }
      if (sd < 0) for (let k = 0; k < 3; k++) mesh(G('molle', () => { const g = new THREE.CylinderGeometry(0.0025, 0.0025, 0.3, 6, 20); g.rotateZ(Math.PI / 2); g.scale(1, 2.4, 1); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setZ(i, p.getZ(i) + 1.1 * x * x); } g.computeVertexNormals(); return g; }), M.gear, chest, 0, -0.005 - k * 0.022, -0.196); // webbing rows
    }
    const vestSide = M.vest.clone(); vestSide.side = THREE.DoubleSide;
    for (const sd of [-1, 1]) { // cummerbund wrapping each side, joining the panels, with an adjuster strap
      const cb = mesh(G('vestside', () => new THREE.CylinderGeometry(0.218, 0.226, 0.2, 16, 1, true, Math.PI * 0.25, Math.PI * 0.5)), vestSide, chest, 0, -0.01, 0); cb.scale.set(1, 1, 0.78); if (sd < 0) cb.rotation.y = Math.PI;
      const adj = mesh(G('vestadj', () => new THREE.CylinderGeometry(0.229, 0.229, 0.03, 16, 1, true, Math.PI * 0.3, Math.PI * 0.4)), M.gear, chest, 0, 0.02, 0); adj.material = vestSide; adj.scale.set(1, 1, 0.8); if (sd < 0) adj.rotation.y = Math.PI;
      const sh = mesh(G('vestshoulder', () => new THREE.TorusGeometry(0.135, 0.012, 6, 18, Math.PI)), M.vest, chest, sd * 0.125, 0.115, 0.0); sh.rotation.y = Math.PI / 2; sh.scale.set(1, 1, 3.2); sh.rotation.z = 0; sh.rotation.order = 'YXZ'; sh.rotation.x = -sd * 0.0;
      const pad = mesh(G('vestshpad', () => { const g = new THREE.CapsuleGeometry(0.03, 0.06, 4, 10); g.rotateX(Math.PI / 2); g.scale(1.3, 0.45, 1); return g; }), M.vest, chest, sd * 0.125, 0.255, 0.0);
    }
    for (const x of [-0.12, 0, 0.12]) { const p = mesh(G('pouch', () => new THREE.ExtrudeGeometry(roundRectShape(0.085, 0.1, 0.015), { depth: 0.04, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 })), M.gear, chest, x, -0.085, -0.215); mesh(G('pouchflap', () => flapGeo(0.09, 0.03, 0.05)), M.vest, chest, x, -0.03, -0.198); }
    { // handheld radio riding in an open-top pouch on the left chest: rounded body, speaker grille, PTT, knobs, stubby antenna
      const rg = joint(chest, -0.14, 0.12, -0.205); rg.rotation.y = 0.35;
      const rM = std(0x1c2024, 0.5, 0.2);
      mesh(rbox(0.05, 0.1, 0.03, 0.009), rM, rg, 0, 0, 0);
      for (let k = 0; k < 4; k++) mesh(rbox(0.03, 0.0035, 0.002, 0.0012), std(0x0a0b0c, 0.9), rg, 0, 0.02 - k * 0.008, -0.0155);
      mesh(rbox(0.008, 0.026, 0.01, 0.003), M.gear, rg, -0.027, 0.01, 0); // push-to-talk
      for (const [x, r] of [[-0.012, 0.0065], [0.012, 0.0045]]) mesh(G('rknob' + r, () => new THREE.CylinderGeometry(r, r, 0.012, 10)), M.gear, rg, x, 0.056, 0);
      const ant = mesh(G('rant', () => new THREE.CylinderGeometry(0.0035, 0.006, 0.085, 8)), M.gear, rg, 0.012, 0.1, 0); mesh(sphere(0.0045, 6, 4), M.gear, ant, 0, 0.044, 0);
      mesh(rbox(0.058, 0.055, 0.036, 0.01), M.vest, rg, 0, -0.03, 0.002); // pouch
    }
    mesh(G('vestled', () => rbox(0.03, 0.012, 0.01, 0.004)), M.accent, chest, 0.06, 0.17, -0.215); // status light, sitting on the bent front plate
    const packM = std(0x2e3b2e, 0.85); packM.normalMap = M.vest.normalMap; packM.normalScale = new THREE.Vector2(0.8, 0.8);
    { // soft pack: a cloth pillow with a top lid, two compression straps round it and a drag handle on top
      const PW = 0.27, PH = 0.33, PD = 0.1, pk = joint(chest, 0, 0.02, 0.175);
      mesh(packGeo('gpack2', PW, PH, PD), packM, pk, 0, 0, 0);
      mesh(packGeo('gpacklid', PW, PH, PD, 0.2), packM, pk, 0, 0.004, 0);
      for (const u of [0.18, -0.42]) mesh(packStrap('gpstrap' + u, PW, PH, PD, u), std(0x26321f, 0.9), pk, 0, 0, 0);
      const handle = mesh(G('ghandle', () => new THREE.TorusGeometry(0.035, 0.007, 5, 12, Math.PI)), M.gear, pk, 0, PH / 2 - 0.002, 0.03);
    }
    const pant = mesh(G('gpant', () => new THREE.CylinderGeometry(0.004, 0.007, 0.22, 6)), M.gear, chest, 0.1, 0.24, 0.22); pant.rotation.z = -0.12;
    const tape = mesh(G('tape', () => new THREE.PlaneGeometry(0.1, 0.025)), std(0xe8e4d8, 0.8), chest, 0.085, 0.0, -0.2); tape.rotation.y = Math.PI + 0.18;
  } else {
    // low-profile chest rig: a contoured plate, cross straps, slim pouches, a tool sheath and a cable pack
    const plate = mesh(G('opplate2', () => { // wraps round the chest: edges bent back toward the body, with a stitched border channel
      const g = new THREE.ExtrudeGeometry(roundRectShape(0.3, 0.27, 0.07), { depth: 0.025, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 3, curveSegments: 8, steps: 1 }), p = g.attributes.position;
      // subdivide across x by re-sampling isn't possible on an extrude, so bend what we have (outline points are dense on the corners)
      for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setZ(i, p.getZ(i) + 1.25 * x * x); }
      g.computeVertexNormals(); return g; }), M.vest, chest, 0, 0.06, -0.13 - 0.025);
    for (const sd of [-1, 1]) {
      const st = mesh(capsule(0.012, 0.4, 6), M.gear, chest, sd * 0.08, 0.05, 0); st.rotation.z = sd * 0.42; st.scale.set(1, 1, 0.5);
      const strapF = mesh(G('opstrapF', () => new THREE.TorusGeometry(0.2, 0.01, 5, 24, Math.PI * 0.5)), M.gear, chest, sd * 0.11, 0.14, 0); strapF.rotation.set(0, Math.PI / 2, Math.PI * 0.25); strapF.scale.set(1, 1, 0.55);
      const buckle = mesh(G('opbuckle', () => rbox(0.03, 0.022, 0.012, 0.005)), std(0x5a6066, 0.3, 0.8), chest, sd * 0.1, 0.17, -0.17);
    }
    for (const x of [-0.09, 0, 0.09]) { const pz = 1.25 * x * x, ry = Math.atan(2.5 * x); const po = mesh(G('oppouch', () => new THREE.ExtrudeGeometry(roundRectShape(0.065, 0.085, 0.014), { depth: 0.03, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 2 })), M.gear, chest, x, -0.03, -0.185 + pz); po.rotation.y = ry; const lip = mesh(G('oppouchlip', () => flapGeo(0.068, 0.018, 0.04)), M.vest, chest, x, 0.012, -0.175 + pz); lip.rotation.y = ry; }
    const tab = mesh(G('optab', () => new THREE.ExtrudeGeometry(roundRectShape(0.1, 0.07, 0.01), { depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2 })), std(0x1b1f23, 0.4, 0.3), chest, 0, 0.13, -0.175);
    const scr = mesh(G('optabscr', () => new THREE.PlaneGeometry(0.084, 0.05)), new THREE.MeshBasicMaterial({ map: G('opscrtex', () => { // wrist-map style readout: a dim floor plan, a blip and two text lines, not a flat green slab
      const w = 64, h = 40, d = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; let g = 18 + ((x + y) % 7 === 0 ? 6 : 0), r = 4, b = 10;
        const wall = (x % 16 === 2 && y > 8 && y < 34) || (y % 12 === 9 && x > 2 && x < 50); if (wall) { g = 120; r = 30; b = 50; }
        const blip = Math.hypot(x - 33, y - 21); if (blip < 2.2) { r = 230; g = 120; b = 40; } else if (Math.abs(blip - 5) < 0.6) { g = 140; r = 50; }
        if (x > 52 && x < 61 && (y === 6 || y === 9 || y === 12)) { g = 170; r = 60; b = 80; }
        if (y < 3) { g = 80; r = 20; b = 30; }
        d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; }
      const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; }) }), chest, 0, 0.13, -0.1925); scr.rotation.y = Math.PI;
    
    { // slim assault pack: a cloth pillow hugging the back, a lid over the top and three straps cinching it
      const PW = 0.25, PH = 0.31, PD = 0.095, pk = joint(chest, 0, 0.03, 0.13);
      mesh(packGeo('oppack2', PW, PH, PD), M.vest, pk, 0, 0, 0);
      mesh(packGeo('oppacklid', PW, PH, PD, 0.2), M.vest, pk, 0, 0.004, 0);
      for (const u of [0.3, 0.02, -0.3]) mesh(packStrap('opstrap' + u, PW, PH, PD, u, 0.004), M.gear, pk, 0, 0, 0);
    }
    const spool = mesh(lathe('opspool', [[0.045, -0.03], [0.05, -0.03], [0.05, -0.022], [0.035, -0.02], [0.035, 0.02], [0.05, 0.022], [0.05, 0.03], [0.045, 0.03]], 20), std(0x3a4046, 0.4, 0.5), chest, 0, -0.06, 0.245); spool.rotation.z = Math.PI / 2;
    mesh(G('opwire', () => new THREE.CylinderGeometry(0.036, 0.036, 0.038, 18)), std(0x8a5a2a, 0.5, 0.6), chest, 0, -0.06, 0.245).rotation.z = Math.PI / 2;
    const tool = mesh(capsule(0.018, 0.16, 8), std(0x3a4046, 0.35, 0.7), chest, 0.13, 0.04, 0.23); tool.rotation.z = 0.5;
  }
  // neck + head
  const neck = joint(chest, 0, 0.3, 0);
  { // neck: wider at the base where it meets the collar, two neck muscles running up from the collarbones, an
    // Adam's apple on guards, and darker skin (the jaw shades it), so it doesn't read as a pale peg under the face
    const ng = mesh(G('neck2', () => { const g = new THREE.CylinderGeometry(1, 1, 1, 24, 10), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i) + 0.5, z = p.getZ(i), a = Math.atan2(x, -z);
        const r = 0.05 + 0.012 * Math.pow(1 - y, 2) + 0.006 * Math.exp(-Math.pow((Math.abs(a) - 0.75) / 0.3, 2)) * (1 - y * 0.6); // base flare + neck muscles
        const apple = kind === 'guard' ? 0.007 * Math.exp(-Math.pow(a / 0.25, 2) - Math.pow((y - 0.55) / 0.15, 2)) : 0;
        p.setXYZ(i, x * (r + apple), (y - 0.5) * 0.12, z * (r + apple) * 0.95 + 0.004); }
      const col = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) { const t = p.getY(i) / 0.12 + 0.5, front = Math.max(0, -p.getZ(i) / 0.06), sh = 1 - 0.5 * Math.pow(t, 0.9) * (0.55 + 0.45 * front); col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = sh; } // shade under the jaw
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); return g; }), M.skin, neck, 0, 0.04, 0);
    if (kind === 'guard') { ng.material = M.skin.clone(); ng.material.vertexColors = true; ng.material.color.multiplyScalar(0.7); ng.material.color.r *= 1.06;
      // crew collar of the uniform: a rolled band round the base of the neck, a touch lower at the front
      const col = mesh(G('collar', () => { const g = new THREE.TorusGeometry(0.066, 0.012, 8, 28), p = g.attributes.position; g.rotateX(Math.PI / 2);
        for (let i = 0; i < p.count; i++) { const z = p.getZ(i); p.setY(i, p.getY(i) + (z < 0 ? 0.012 * z / 0.066 : 0)); }
        g.computeVertexNormals(); return g; }), M.suit, neck, 0, -0.006, 0.002); col.scale.set(1.04, 1, 0.98); }
  }
  const head = joint(neck, 0, 0.14, 0);
  let eyes = null, lids = null, opGlow = null, brows = null, mouth = null, opCloth = null;
  if (kind === 'guard') {
    const v = idx % 4;
    const hairHex = [0x1a120c, 0x2a1a10, 0x6a5038, 0x101010][v], hairM = std(hairHex, 0.9);
    const faceM = new THREE.MeshStandardMaterial({ map: faceTex(v, skinTone, hairHex, v === 3 ? 'beard' : v === 1 ? 'none' : 'stubble'), roughness: 0.52, normalMap: skinNormal(v), normalScale: new THREE.Vector2(0.3, 0.3), emissive: new THREE.Color(skinTone).multiplyScalar(0.03) });
    faceM.userData.skin = true;
    mesh(headGeo(v), faceM, head, 0, 0.0, 0);
    const lipM = std(new THREE.Color(skinTone).multiplyScalar(0.72).getHex(), 0.55);
    const earM = std(new THREE.Color(skinTone).multiplyScalar(0.5).multiply(new THREE.Color(1.04, 0.92, 0.88)).getHex(), 0.56, 0, { emissive: new THREE.Color(skinTone).multiply(new THREE.Color(0.06, 0.016, 0.012)) }); lipM.userData.skin = earM.userData.skin = true; // ears and lids: same depth of tone as the painted face, with a faint warm glow where light passes through thin skin
    // eyes: white, iris, pupil and a glint, set into the sockets, with lids that blink
    const irisC = [0x4a3020, 0x2e5a7a, 0x3a5a2e, 0x2a1a10][v];
    const lashM = std(new THREE.Color(hairHex).lerp(new THREE.Color(0x0a0605), 0.5).getHex(), 0.8), creaseM = std(new THREE.Color(skinTone).multiplyScalar(0.55).getHex(), 0.7);
    eyes = []; lids = []; brows = [];
    for (const s of [-1, 1]) {
      const eye = joint(head, s * 0.037, 0.02, -0.0905);
      mesh(sphere(0.0118, 14, 10), std(0x9c9186, 0.22), eye, 0, 0, 0);
      const iris = mesh(G('iris', () => new THREE.CircleGeometry(0.0074, 18)), std(irisC, 0.3), eye, 0, 0, -0.0122); iris.rotation.y = Math.PI;
      const pup = mesh(G('pupil', () => new THREE.CircleGeometry(0.0031, 12)), new THREE.MeshBasicMaterial({ color: 0x050505 }), eye, 0, 0, -0.0124); pup.rotation.y = Math.PI;
      const glint = mesh(G('glint', () => new THREE.CircleGeometry(0.0012, 6)), new THREE.MeshBasicMaterial({ color: 0xffffff }), eye, 0.003, 0.003, -0.0126); glint.rotation.y = Math.PI;
      eyes.push(eye);
      const lid = joint(head, s * 0.037, 0.02, -0.0905); mesh(G('lid', () => new THREE.SphereGeometry(0.0138, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2)), earM, lid, 0, 0, 0); lids.push(lid);
      mesh(G('lash', () => { const g = new THREE.TorusGeometry(0.0139, 0.0011, 4, 16, Math.PI * 0.9); g.rotateZ(Math.PI * 0.05); g.rotateX(-Math.PI / 2); return g; }), lashM, lid, 0, 0, 0); // lash line on the lid edge: it rides the blink
      const crease = mesh(G('lidcrease', () => { const g = new THREE.TorusGeometry(0.0152, 0.0012, 4, 14, Math.PI * 0.7); g.rotateZ(Math.PI * 0.15); return g; }), creaseM, head, s * 0.037, 0.0225, -0.093); crease.rotation.x = -0.35; // fold of skin above the eye
      const lower = mesh(G('lidlo', () => new THREE.TorusGeometry(0.0128, 0.0022, 5, 14, Math.PI)), earM, head, s * 0.037, 0.018, -0.094); lower.rotation.z = Math.PI;
      const brow = mesh(capsule(0.004, 0.024, 5), hairM, head, s * 0.038, 0.041, -0.1); brow.rotation.z = Math.PI / 2 + s * 0.12; brow.rotation.y = s * 0.25; brow.userData.base = { s, y: 0.041, x: s * 0.038, rz: brow.rotation.z }; brows.push(brow); // brows move with the face: raised in surprise, drawn down and in when wary
      const ear = joint(head, s * 0.096, 0.004, 0.008); ear.rotation.y = Math.PI / 2; ear.rotation.z = s * 0.08; ear.scale.z = s;
      mesh(earGeo(), earM, ear, 0, 0, 0.002);
      mesh(earRimGeo(), earM, ear, 0, 0, 0.006);
      mesh(sphere(0.008, 8, 6), earM, ear, 0.002, -0.006, 0.002).scale.set(0.8, 1, 0.7); // concha bowl
    }
    { // radio earpiece: a bud in the right ear and a clear acoustic tube that runs back behind the ear, then coils down into the collar
      const tubeM = new THREE.MeshStandardMaterial({ color: 0xd6e0e6, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.5, depthWrite: false });
      mesh(G('earbud', () => { const g = new THREE.SphereGeometry(0.0058, 12, 8); g.scale(0.8, 1, 0.9); return g; }), std(0x1c1f22, 0.4), head, 0.1, -0.003, 0.006);
      mesh(G('eartube', () => {
        const base = new THREE.CatmullRomCurve3([[0.101, -0.004, 0.01], [0.106, -0.011, 0.03], [0.104, -0.03, 0.05], [0.092, -0.07, 0.055], [0.074, -0.112, 0.048], [0.058, -0.15, 0.034]].map(a => new THREE.Vector3(...a)));
        const pts = [], N = 90;
        for (let i = 0; i <= N; i++) { const t = i / N, q = base.getPoint(t), k = Math.max(0, Math.min(1, (t - 0.42) / 0.08)), a = t * 15 * Math.PI * 2; pts.push(q.add(new THREE.Vector3(Math.cos(a) * 0.0045 * k, 0, Math.sin(a) * 0.0045 * k))); }
        return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 220, 0.0016, 6); }), tubeM, head, 0, 0, 0).castShadow = false;
    }
    { // a mouth that opens: dark inside, a hint of upper teeth, and the lower lip dropping with the jaw (closed at rest, the sculpted lips show)
      const jaw = joint(head, 0, -0.068, -0.0975); // on the mouth line of the sculpt
      const inside = mesh(G('mouthin', () => { const g = new THREE.SphereGeometry(1, 16, 10); g.scale(0.0165, 0.0085, 0.0025); return g; }), new THREE.MeshStandardMaterial({ color: 0x2a1110, roughness: 0.7 }), jaw, 0, 0, -0.004);
      const teeth = mesh(G('teeth', () => { const g = new THREE.CylinderGeometry(0.016, 0.016, 0.0035, 18, 1, true, Math.PI * 0.72, Math.PI * 0.56); g.scale(1, 1, 0.2); return g; }), std(0xbdb3a3, 0.4), jaw, 0, 0.0002, -0.0034);
      const lowLip = mesh(G('lowlip', () => { const g = new THREE.SphereGeometry(1, 18, 8); const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setY(i, p.getY(i) + 0.6 * x * x); } g.scale(0.0145, 0.0042, 0.0045); g.computeVertexNormals(); return g; }), std(new THREE.Color(skinTone).multiply(new THREE.Color(0.74, 0.5, 0.48)).getHex(), 0.5), jaw, 0, -0.004, -0.003);
      mouth = { jaw, inside, teeth, lowLip, open: 0 }; inside.visible = teeth.visible = lowLip.visible = false;
    }
    // hair: short back and sides under the helmet or cap
    // hair is painted and sculpted into the head itself (hairMask), so no shell sticks out under the helmet
    if (v === 1) { // moustache: a soft brush that follows the curve of the upper lip and droops a little at the corners, with a parting under the nose
      mesh(G('moustache', () => { const g = new THREE.SphereGeometry(1, 24, 10), p = g.attributes.position;
        for (let i = 0; i < p.count; i++) { const x = p.getX(i) * 0.027, y = p.getY(i), z = p.getZ(i), ax = Math.abs(x);
          const th = 0.0065 * (1 - Math.pow(ax / 0.027, 2.2)) + 0.0012, part = 1 - 0.35 * Math.exp(-Math.pow(x / 0.0035, 2));
          p.setXYZ(i, x, y * th * part - 9 * x * x + (y > 0 ? 0.001 : 0), z * 0.0055 + 22 * x * x); }
        g.computeVertexNormals(); return g; }), hairM, head, 0, -0.048, -0.1095); }
    if (v === 3) { // full beard: short coarse hair with streaks and flecks, a ragged edge where it thins out on the cheeks and neck, and a gap that shows the lips
      const hc = new THREE.Color(hairHex);
      const bt = G('beardtex' + hairHex, () => { const w = 96, d = new Uint8Array(w * w * 4); let sd = 7; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
        const col = []; for (let x = 0; x < w; x++) col.push(rnd());
        for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const u = x / (w - 1), vv = y / (w - 1), i = (y * w + x) * 4;
          const streak = 0.6 + 0.4 * Math.sin(x * 1.9 + col[x] * 6 + vv * 4), fleck = rnd() < 0.05 ? 1.45 : 1, sh = (0.55 + 0.45 * streak) * fleck * (0.8 + 0.4 * rnd());
          const edge = Math.min(u, 1 - u) / 0.12, topE = (1 - vv) / 0.16, lip = Math.hypot((u - 0.5) / 0.105, (vv - 0.44) / 0.05);
          const a = Math.min(1, edge, topE, lip < 1 ? lip * 0.3 : 1) - (rnd() * 0.45) * (Math.min(edge, topE) < 1.6 ? 1 : 0);
          d[i] = Math.min(255, 255 * (Math.pow(hc.r, 1 / 2.2) + 0.07) * sh); d[i + 1] = Math.min(255, 255 * (Math.pow(hc.g, 1 / 2.2) + 0.055) * sh); d[i + 2] = Math.min(255, 255 * (Math.pow(hc.b, 1 / 2.2) + 0.045) * sh); d[i + 3] = a > 0.5 ? 255 : 0; }
        const t = new THREE.DataTexture(d, w, w, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; });
      const beardM = new THREE.MeshStandardMaterial({ map: bt, alphaTest: 0.5, roughness: 0.95, color: 0xffffff });
      const beard = mesh(G('beard3', () => { // grown on the face itself: the sculpted head lifted a few millimetres along its normals, with beard UVs worked out from where each point sits on the face
        const g = headGeo(3).clone(), p = g.attributes.position, nrm = g.attributes.normal, uv = g.attributes.uv;
        for (let i = 0; i < p.count; i++) {
          const phi = uv.getX(i) * Math.PI * 2, th = (1 - uv.getY(i)) * Math.PI, nx = -Math.cos(phi) * Math.sin(th), ny = Math.cos(th), nz = Math.sin(phi) * Math.sin(th);
          const u2 = 0.5 + Math.atan2(nx, -nz) / (Math.PI * 0.72), v2 = 1 - (-ny - 0.04) / 0.86;
          const lift = 0.0022 + 0.0012 * Math.sin(i * 12.9898) * Math.sin(i * 4.1414);
          p.setXYZ(i, p.getX(i) + nrm.getX(i) * lift, p.getY(i) + nrm.getY(i) * lift, p.getZ(i) + nrm.getZ(i) * lift);
          uv.setXY(i, Math.min(1, Math.max(0, u2)), Math.min(1, Math.max(0, v2))); } // outside the beard: pinned to the texture's bare edge
        return g; }), beardM, head, 0, 0.0, 0.0); }
    if (false) { const stub = mesh(G('stubble', () => new THREE.SphereGeometry(0.1165, 24, 12, Math.PI * 0.2, Math.PI * 0.6, Math.PI * 0.55, Math.PI * 0.3)), std(new THREE.Color(skinTone).multiplyScalar(0.8).getHex(), 0.9, 0, { transparent: true, opacity: 0.45 }), head, 0, 0.0, 0.0); stub.rotation.y = Math.PI / 2 + Math.PI; stub.scale.set(0.87, 1.13, 1.03); }
    if (idx % 4 === 2) { // ball cap
      const capM = M.suit.clone(); capM.normalMap = capSeams(); capM.normalScale = new THREE.Vector2(0.6, 0.6); capM.roughness = 0.95;
      mesh(capGeo(), capM, head, 0, 0, 0);
      mesh(capBandGeo(), M.suit, head, 0, 0, 0);
      const top = capPt(0, 1); mesh(sphere(0.008, 10, 6), M.suit, head, 0, top.y + 0.001, 0).scale.y = 0.55; // crown button
      const fr = capPt(0, capShape(0)); mesh(capBrimGeo(), M.suit, head, 0, fr.y + 0.004, fr.z + 0.014);
      const bk = capPt(Math.PI, capShape(Math.PI) + 0.12); const adj = mesh(G('capstrap', () => new THREE.TorusGeometry(0.024, 0.0035, 5, 12, Math.PI)), M.gear, head, 0, bk.y - 0.012, bk.z + 0.001); adj.rotation.z = Math.PI; // back adjuster opening
    } else {
      // high-cut ballistic helmet: the shell rides up over the ears and drops at the nape, a rubber edge
      // trim follows the cut, accessory rails on both sides, a front mount, a rail light and a back patch
      mesh(helmGeo(), M.helmet, head, 0, 0, 0);
      mesh(helmRimGeo(), M.gear, head, 0, 0, 0);
      const hp = (az, ny) => { const r = 0.132, c = Math.sqrt(1 - ny * ny); return [Math.sin(az) * c * r * 0.98, 0.062 + ny * r * 0.95, 0.008 - Math.cos(az) * c * r * 1.08]; };
      for (const sd of [-1, 1]) {
        const [rx, ry, rz] = hp(sd * Math.PI / 2, 0.5); const rail = mesh(capsule(0.0055, 0.07, 6), M.gear, head, rx + sd * 0.004, ry, rz); rail.rotation.x = Math.PI / 2; rail.scale.set(0.8, 1, 1.4); rail.rotation.z = sd * 0.5;
        for (const dz of [-0.03, 0, 0.03]) mesh(sphere(0.0035, 6, 4), M.helmet, head, rx + sd * 0.008, ry, rz + dz);
      }
      { const [fx, fy, fz] = hp(0, 0.3); const shroud = mesh(rbox(0.042, 0.03, 0.01, 0.004), M.gear, head, fx, fy, fz - 0.004); shroud.rotation.x = -0.42; }
      { const [lx, ly, lz] = hp(Math.PI / 2 * 0.86, 0.48); const lt = mesh(G('hlight', () => new THREE.CylinderGeometry(0.011, 0.012, 0.045, 12)), M.gear, head, lx + 0.012, ly, lz); lt.rotation.x = Math.PI / 2;
        const ln = mesh(G('hlens', () => new THREE.CircleGeometry(0.0085, 12)), new THREE.MeshBasicMaterial({ color: 0xdfe6c8 }), head, lx + 0.012, ly, lz - 0.0232); ln.rotation.y = Math.PI; }
      { const [bx, by, bz] = hp(Math.PI, 0.32); const patch = mesh(rbox(0.065, 0.04, 0.004, 0.006), std(0x2a3036, 0.95), head, bx, by, bz + 0.002); patch.rotation.x = 0.33; patch.rotation.y = Math.PI; }
      const strap = mesh(G('chinstrap', () => new THREE.TorusGeometry(0.105, 0.004, 5, 28, Math.PI)), M.gear, head, 0, 0.02, 0.0); strap.rotation.y = Math.PI / 2; strap.rotation.z = Math.PI; strap.scale.set(1.05, 0.95, 0.9);
    }
  } else {
    // the intruder: a knit balaclava over a sculpted head, a draped hood, a rebreather half-mask
    // with twin filters, and a goggle rig whose lenses glow green
    const knit = std(0x15181b, 0.97); knit.normalMap = fabricNormal(); knit.normalScale = new THREE.Vector2(1.1, 1.1);
    mesh(headGeo(0), knit, head, 0, 0, 0);
    // eye band of skin seen around the goggles
    const band = mesh(G('opband', () => new THREE.SphereGeometry(0.1035, 28, 6, Math.PI * 0.18, Math.PI * 0.64, Math.PI * 0.4, Math.PI * 0.11)), std(0x6e4c3a, 0.6), head, 0, 0.0, 0.0); band.rotation.y = Math.PI / 2 + Math.PI; band.scale.set(0.9, 1.1, 1.0);
    // hood: open-faced shell, peaked at the brow, with a fold down the back onto the shoulders
    const hood = mesh(G('ophood2', () => { // loose cloth: a bag of fabric hanging off the back of the head, soft vertical folds, the lower edge flaring onto the shoulders
      const g = new THREE.SphereGeometry(0.138, 36, 22, Math.PI * 0.34 - Math.PI / 2, Math.PI * 1.32, 0, Math.PI * 0.78), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, y, z), nx = x / r, ny = y / r, nz = z / r, back = Math.max(0, nz), a = Math.atan2(nx, nz);
        const bag = 0.13 * back * back * Math.exp(-Math.pow((ny - 0.15) / 0.45, 2));
        const folds = 0.03 * Math.pow(back, 0.7) * Math.sin(a * 6 + 0.4) * Math.max(0, 0.6 - ny) + 0.015 * Math.sin(a * 11 + 1.3) * Math.max(0, -ny);
        const flare = 0.14 * Math.max(0, -ny - 0.45);
        const k = 1 + bag + folds + flare; p.setXYZ(i, x * k, y * k - 0.012 * back * Math.max(0, ny), z * k + 0.01 * bag); }
      g.computeVertexNormals(); return g; }), M.suit, head, 0, 0.028, 0.012); hood.scale.set(0.96, 1.1, 1.05);
    hood.material = std(0x1d2226, 0.92); hood.material.normalMap = fabricNormal(); hood.material.side = THREE.DoubleSide;
    const rim = mesh(G('ophoodrim', () => new THREE.TorusGeometry(0.12, 0.009, 8, 30, Math.PI * 1.1)), hood.material, head, 0, 0.012, -0.088); rim.rotation.z = -Math.PI * 0.05; rim.scale.set(0.9, 1.12, 0.5);
    const drape = mesh(G('opdrape2', () => { // cowl: open at the throat, lying over the shoulders in loose folds
      const prof = [[0.06, 0.0], [0.11, -0.03], [0.15, -0.085], [0.175, -0.14], [0.17, -0.165]], pts = prof.map(([r, y]) => new THREE.Vector2(r, y));
      const g = new THREE.LatheGeometry(pts, 32, Math.PI + 0.5, Math.PI * 2 - 1.0), q = g.attributes.position;
      for (let i = 0; i < q.count; i++) { const x = q.getX(i), y = q.getY(i), z = q.getZ(i), a = Math.atan2(x, z), t = Math.min(1, -y / 0.165);
        const k = 1 + t * (0.05 * Math.sin(a * 7 + 0.3) + 0.025 * Math.sin(a * 13)); q.setX(i, x * k); q.setZ(i, z * k); q.setY(i, y - t * 0.01 * Math.cos(a * 7 + 0.3)); }
      g.computeVertexNormals(); return g; }), hood.material, head, 0, -0.06, 0.035); drape.scale.set(1.05, 1, 0.85);
    opCloth = { hood, drape, x: 0, z: 0, vx: 0, vz: 0 }; // loose cloth that lags and swings as the Operator moves
    // rebreather half-mask over nose and mouth
    const maskM = std(0x23282d, 0.45, 0.25);
    const mask = mesh(G('opmask', () => { const g = new THREE.SphereGeometry(0.075, 24, 14, Math.PI * 0.12, Math.PI * 0.76, Math.PI * 0.28, Math.PI * 0.5); g.rotateY(Math.PI / 2 + Math.PI); return g; }), maskM, head, 0, -0.048, -0.012); mask.scale.set(1.0, 0.95, 1.18); mask.material = maskM.clone(); mask.material.side = THREE.DoubleSide;
    const valve = mesh(lathe('opvalve', [[0, 0.0], [0.022, 0.0], [0.024, 0.008], [0.02, 0.024], [0.012, 0.03], [0, 0.03]], 18), maskM, head, 0, -0.06, -0.093); valve.rotation.x = -Math.PI / 2 - 0.2;
    for (let k = 0; k < 4; k++) { const vent = mesh(G('opvent', () => rbox(0.026, 0.0025, 0.004, 0.001)), std(0x070809, 0.9), head, 0, -0.052 - k * 0.0055, -0.126 + k * 0.0012); vent.rotation.x = -0.2; }
    for (const sd of [-1, 1]) {
      const can = joint(head, sd * 0.055, -0.07, -0.072); can.rotation.set(-0.35, sd * 0.75, sd * 0.25);
      mesh(lathe('opcan', [[0, -0.025], [0.026, -0.025], [0.029, -0.021], [0.029, 0.018], [0.025, 0.024], [0.012, 0.026], [0, 0.026]], 18), std(0x3a4046, 0.5, 0.4), can, 0, 0, 0).rotation.x = Math.PI / 2;
      const ring = mesh(G('opcanring', () => new THREE.TorusGeometry(0.029, 0.0035, 6, 18)), std(0x17191b, 0.6), can, 0, 0, 0.005);
      const grid = mesh(G('opcangrid', () => new THREE.CircleGeometry(0.022, 16)), std(0x0a0b0c, 0.9), can, 0, 0, -0.027); grid.rotation.y = Math.PI;
      const cheek = mesh(capsule(0.007, 0.055, 6), maskM, head, sd * 0.065, -0.035, -0.06); cheek.rotation.set(0.5, sd * 0.6, sd * 0.9);
    }
    // goggles: a moulded frame across the eyes, twin lens housings, glowing lenses and a soft halo
    const frameM = std(0x1a1e22, 0.4, 0.3); frameM.side = THREE.DoubleSide;
    mesh(G('opgogframe', () => new THREE.CylinderGeometry(0.104, 0.1, 0.042, 30, 1, true, Math.PI * 0.62, Math.PI * 0.76)), frameM, head, 0, 0.024, -0.004).scale.set(0.98, 1, 1.12);
    mesh(G('opgogstrap', () => new THREE.CylinderGeometry(0.113, 0.11, 0.024, 30, 1, true, -Math.PI * 0.4, Math.PI * 1.8)), std(0x2a2f34, 0.8), head, 0, 0.03, 0.006).scale.set(1, 1, 1.08);
    const bridge = mesh(capsule(0.011, 0.016, 8), frameM, head, 0, 0.012, -0.118); bridge.rotation.z = Math.PI / 2;
    const glowM = new THREE.MeshBasicMaterial({ color: 0xffffff, map: G('opgogtex', () => { // night-vision lens: a phosphor glow brightest at the middle, the tube's fine rings, a dark rim, and a curved glint across the glass
      const w = 64, d = new Uint8Array(w * w * 4);
      for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
        const u = (x + 0.5) / w * 2 - 1, v = (y + 0.5) / w * 2 - 1, r = Math.hypot(u, v), i = (y * w + x) * 4;
        let k = Math.max(0, 1 - r) ** 0.6 * (0.92 + 0.08 * Math.cos(r * 38)), rim = r > 0.86 ? Math.max(0, 1 - (r - 0.86) / 0.14) : 1;
        let R = 15 + 85 * k, Gc = 90 + 165 * k, B = 25 + 75 * k;
        const pup = Math.abs(r - 0.34) < 0.05 ? 0.6 : 1; R *= pup; Gc *= pup; B *= pup; // the tube's inner ring
        const ga = Math.atan2(v, u), glint = Math.exp(-(((r - 0.62) / 0.06) ** 2)) * Math.max(0, Math.cos(ga + 2.3)) ** 6; // a curved highlight upper left
        R = R * rim + 170 * glint; Gc = Gc * rim + 190 * glint; B = B * rim + 170 * glint;
        d[i] = Math.min(255, R); d[i + 1] = Math.min(255, Gc); d[i + 2] = Math.min(255, B); d[i + 3] = 255;
      }
      const t = new THREE.DataTexture(d, w, w, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; }) });
    const haloM = new THREE.MeshBasicMaterial({ map: haloTex(), color: 0x55ff77, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
    for (const sd of [-1, 1]) {
      const pod = joint(head, sd * 0.04, 0.026, -0.108); pod.rotation.y = sd * -0.22; pod.scale.setScalar(1.12);
      mesh(lathe('opgogpod', [[0.024, 0.0], [0.027, 0.006], [0.026, 0.03], [0.022, 0.036], [0.018, 0.036]], 20), M.gear, pod, 0, 0, 0).rotation.x = -Math.PI / 2;
      mesh(G('opgogring', () => new THREE.TorusGeometry(0.0205, 0.0035, 6, 18)), std(0x4a5056, 0.35, 0.6), pod, 0, 0, -0.035);
      const lensG = mesh(G('opgoglens2', () => { const g = new THREE.SphereGeometry(0.034, 24, 8, 0, Math.PI * 2, 0, 0.6); g.rotateX(-Math.PI / 2); g.translate(0, 0, 0.034 * Math.cos(0.6)); const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / 0.0384, 0.5 + p.getY(i) / 0.0384); return g; }), glowM, pod, 0, 0, -0.0315); // domed glass, not a flat disc
      const halo = mesh(G('ophalo', () => new THREE.PlaneGeometry(0.1, 0.1)), haloM, pod, 0, 0, -0.04); halo.rotation.y = Math.PI; halo.castShadow = false; halo.renderOrder = 3;
      const side = mesh(capsule(0.008, 0.03, 6), M.gear, head, sd * 0.088, 0.022, -0.05); side.rotation.x = Math.PI / 2;
    }
    // small antenna and a cable from mask to collar
    const ant = mesh(G('opant', () => new THREE.CylinderGeometry(0.003, 0.004, 0.09, 5)), M.gear, head, -0.075, 0.08, 0.06); ant.rotation.z = 0.35;
    mesh(G('opcable', () => new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0.06, -0.08, -0.07), new THREE.Vector3(0.09, -0.13, -0.02), new THREE.Vector3(0.1, -0.19, 0.0)]), 12, 0.0045, 6)), std(0x0a0b0c, 0.6), head, 0, 0, 0);
    opGlow = [glowM, haloM];
  }
  // arms
  const arms = [-1, 1].map(s => {
    const shoulder = joint(chest, s * 0.245, 0.215, 0);
    // deltoid: a teardrop cap over the top of the arm that tapers down into the upper arm, and a sloped
    // trapezius running from the neck out to it, so the shoulder line is a slope, not a ball
    const delt = mesh(G('deltoid2', () => { const g = new THREE.SphereGeometry(1, 18, 14), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), t = (1 - y) / 2, rr = 0.064 * (1.02 - 0.3 * t * t);
        p.setXYZ(i, x * rr, y * 0.085, z * rr * 0.95); }
      g.computeVertexNormals(); return g; }), M.suit, shoulder, -s * 0.01, -0.06, 0); if (kind !== 'guard') delt.scale.setScalar(0.88);
    const trap = mesh(capsule(0.042, 0.13, 8), M.suit, chest, s * 0.15, 0.245, 0.01); trap.rotation.z = s * (Math.PI / 2 - 0.42); trap.scale.set(1, 1, 0.85); if (kind !== 'guard') trap.scale.setScalar(0.9);
    if (kind === 'guard') { // arm patch: a rounded badge with a coloured band
      const patch = mesh(G('patch', () => new THREE.ExtrudeGeometry(roundRectShape(0.05, 0.06, 0.012), { depth: 0.003, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 1 })), M.vest, shoulder, s * 0.06, -0.085, 0); patch.rotation.y = s * Math.PI / 2;
      const bandP = mesh(G('patchband', () => new THREE.PlaneGeometry(0.046, 0.014)), M.accent, shoulder, s * 0.0655, -0.078, 0); bandP.rotation.y = s * Math.PI / 2;
    }
    mesh(limbShaped('upperarm', [[0, 0.064], [0.3, 0.062], [0.6, 0.055], [0.92, 0.047], [1, 0.047]], 0.3, 1, 1, (t, f, b, sd) => 0.11 * f * bump(t, 0.5, 0.2) + 0.13 * b * bump(t, 0.33, 0.22) - 0.04 * sd * bump(t, 0.7, 0.25)), M.suit, shoulder, 0, 0, 0); // biceps in front, triceps behind
    const elbow = joint(shoulder, 0, -0.3, 0);
    mesh(limbShaped('forearm', [[0, 0.046], [0.22, 0.052], [0.75, 0.039], [1, 0.035]], 0.27, 1.08, 0.9, (t, f, b, sd) => 0.07 * f * bump(t, 0.25, 0.2) + 0.05 * b * bump(t, 0.08, 0.1) + 0.04 * sd * bump(t, 0.25, 0.22)), M.suit, elbow, 0, 0, 0); // muscle near the elbow, flatter at the wrist
    if (kind !== 'guard') { // forearm guard on the outside of each arm, and an elbow cap
      mesh(G('opfore' + s, () => new THREE.CylinderGeometry(0.059, 0.048, 0.15, 12, 3, true, (s > 0 ? Math.PI / 2 : Math.PI * 1.5) - 0.8, 1.6)), opArmorM(M), elbow, 0, -0.125, 0);
      const ec = mesh(G('opelbow', () => new THREE.SphereGeometry(0.05, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.42)), opArmorM(M), elbow, 0, 0.0, 0.006); ec.rotation.x = Math.PI / 2; ec.scale.set(0.85, 0.95, 0.55); // low moulded cap, not a ball
    }
    mesh(blouseGeo(), M.suit, elbow, 0, -0.215, 0).scale.set(0.78, 0.8, 0.72); // sleeve end gathered over the glove cuff
    mesh(G('elbowfold', () => { const g = new THREE.TorusGeometry(0.046, 0.007, 5, 14, Math.PI * 0.9); g.rotateX(Math.PI / 2); g.rotateY(-Math.PI * 0.05); return g; }), M.suit, elbow, 0, -0.03, 0.004).scale.set(1.05, 1, 0.95); // cloth bunching in the crook of the elbow
    const wrist = joint(elbow, 0, -0.27, 0);
    // hand: a padded palm and four fingers of three segments each, plus an opposable thumb, all jointed
    // palm sculpted from a sphere: narrow at the wrist and widening to the knuckles, a flat back, a padded
    // palm side (toward -z, where the fingers curl) with a thumb mound and a knuckle ridge on the back, and a wrist strap with a tab
    const palm = mesh(G('palm' + s, () => { const g = new THREE.SphereGeometry(1, 22, 16), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        { const r0 = Math.hypot(x, z), r1 = Math.pow(Math.max(0, 1 - Math.abs(y) ** 4), 0.25); if (r0 > 1e-5) { x *= r1 / r0; z *= r1 / r0; } } // squared-off ends: broad at the knuckles
        const w = 0.034 * (0.8 + 0.2 * (1 - (y + 1) / 2)), back = z > 0;
        let zz = z * (back ? 0.011 : 0.016) * (1 - 0.25 * Math.abs(x) ** 3);
        if (!back) zz -= 0.006 * Math.exp(-(((x * s + 0.55) / 0.35) ** 2) - (((y - 0.05) / 0.5) ** 2)) * -z; // thumb mound
        if (back) zz += 0.0025 * Math.exp(-(((y + 0.85) / 0.15) ** 2)) * z;                                       // knuckle ridge
        p.setXYZ(i, x * w, y * 0.047, zz); }
      g.computeVertexNormals(); return g; }), M.glove, wrist, 0, -0.05, 0);
    { const strap = mesh(G('gstrap2', () => new THREE.TorusGeometry(0.0375, 0.0035, 5, 22)), M.gear, wrist, 0, -0.012, 0); strap.rotation.x = Math.PI / 2;
      mesh(rbox(0.018, 0.012, 0.004, 0.003), M.gear, wrist, s * 0.0275, -0.012, 0.0265).rotation.y = s * 0.8; } // velcro tab
    mesh(G('gcuff2', () => { // glove gauntlet: flares open toward the sleeve, ribbed knit at the rim, soft creases where it bends at the wrist
      const g = new THREE.LatheGeometry([[0.032, -0.026], [0.0345, -0.01], [0.0375, 0.005], [0.0395, 0.014], [0.0385, 0.019], [0.035, 0.0185]].map(([r, y]) => new THREE.Vector2(r, y)), 28), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z); if (r < 1e-4) continue; const a = Math.atan2(x, z);
        const rib = y > 0.006 ? 0.0009 * Math.sin(a * 22) : 0, crease = y < 0 ? 0.0012 * Math.sin(y * 420 + a * 1.5) * Math.max(0, Math.cos(a)) : 0;
        p.setX(i, x * (1 + (rib + crease) / r)); p.setZ(i, z * (1 + (rib + crease) / r) * 0.9); }
      g.computeVertexNormals(); return g; }), M.glove, wrist, 0, -0.005, 0);
    if (kind === 'guard' && s < 0) { // wristwatch on the left forearm, just above the glove cuff: a rubber band, a steel case with a bezel, a dark dial with glowing hands
      const wj = joint(wrist, 0, 0.034, 0);
      const band = mesh(G('wband', () => { const g = new THREE.TorusGeometry(0.0345, 0.0042, 6, 26); g.rotateX(Math.PI / 2); g.scale(1, 2.2, 0.9); return g; }), std(0x1b1e21, 0.75), wj, 0, 0, 0);
      const cz = 0.0345 * 0.9 + 0.003;
      const caseM = std(0x9aa0a6, 0.3, 0.85);
      const wc = mesh(lathe('wcase', [[0, -0.003], [0.0135, -0.003], [0.0145, 0.0], [0.0142, 0.004], [0.0125, 0.0055], [0, 0.0055]], 24), caseM, wj, 0, 0, cz); wc.rotation.x = Math.PI / 2;
      mesh(G('wbezel', () => new THREE.TorusGeometry(0.0128, 0.0014, 5, 24)), std(0x22262a, 0.4, 0.5), wj, 0, 0, cz + 0.0055);
      const dial = mesh(G('wdial', () => new THREE.CircleGeometry(0.0115, 24)), new THREE.MeshBasicMaterial({ map: G('wdialtex', () => { const w = 48, d = new Uint8Array(w * w * 4);
        for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const u = (x + 0.5) / w * 2 - 1, v = (y + 0.5) / w * 2 - 1, r = Math.hypot(u, v), a = Math.atan2(v, u), i = (y * w + x) * 4;
          let R = 16, Gc = 19, B = 22;
          const tick = r > 0.72 && r < 0.9 && Math.abs(((a / (Math.PI / 6)) % 1 + 1) % 1 - 0.5) > 0.42; // hour markers
          const hh = Math.abs(u * Math.sin(0.9) - v * Math.cos(0.9)) < 0.06 && (u * Math.cos(0.9) + v * Math.sin(0.9)) > 0 && r < 0.5; // hour hand
          const mh = Math.abs(u * Math.sin(-1.7) - v * Math.cos(-1.7)) < 0.045 && (u * Math.cos(-1.7) + v * Math.sin(-1.7)) > 0 && r < 0.78; // minute hand
          if (tick || hh || mh) { R = 120; Gc = 230; B = 150; }
          if (r < 0.08) { R = 180; Gc = 186; B = 190; }
          d[i] = R; d[i + 1] = Gc; d[i + 2] = B; d[i + 3] = 255; }
        const t = new THREE.DataTexture(d, w, w, THREE.RGBAFormat); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; }) }), wj, 0, 0, cz + 0.0057);
      mesh(G('wcrown', () => new THREE.CylinderGeometry(0.0022, 0.0022, 0.004, 8)), caseM, wj, 0.0152, 0, cz + 0.001).rotation.z = Math.PI / 2;
    }
    if (kind !== 'guard') { // Operator's tactical gloves: a moulded knuckle guard across the back of the hand and a padded panel behind it
      const knuck = mesh(G('opknuck', () => new THREE.SphereGeometry(0.03, 20, 6, Math.PI / 2 - 0.9, 1.8, Math.PI / 2 - 0.32, 0.64)), opArmorM(M), wrist, 0, -0.091, -0.0145); knuck.scale.set(1.22, 1, 1);
      for (let k = 0; k < 4; k++) mesh(sphere(0.0062, 10, 8), opArmorM(M), wrist, (k - 1.5) * 0.019, -0.093 + Math.abs(k - 1.5) * 0.002, 0.0158).scale.set(1, 1.1, 0.6); // a raised stud over each knuckle, as the Operator sees on their own gloves
      const pad = mesh(G('ophandpad', () => new THREE.SphereGeometry(0.028, 16, 6, Math.PI / 2 - 0.7, 1.4, Math.PI / 2 - 0.45, 0.9)), M.gear, wrist, 0, -0.058, -0.0155); pad.scale.set(1.1, 1, 0.9);
    }
    const fingers = [];
    const flen = [0.036, 0.042, 0.039, 0.03];
    for (let k = 0; k < 4; k++) {
      let parent = joint(wrist, (k - 1.5) * 0.019, -0.095, -0.002); const segs = [parent];
      mesh(sphere(0.0105, 8, 6), M.glove, parent, 0, 0, 0); // knuckle
      for (let j = 0; j < 3; j++) {
        const L = flen[k] * [0.5, 0.32, 0.26][j];
        mesh(G('fseg2' + k + j, () => fingerSeg(0.0095 - j * 0.0012, L, j === 2)), M.glove, parent, 0, -L / 2 - 0.004, 0);
        if (j < 2) { parent = joint(parent, 0, -L - 0.006, 0); segs.push(parent); }
      }
      fingers.push(segs);
    }
    const thumb = joint(wrist, s * -0.038, -0.045, -0.014); thumb.rotation.z = s * 0.7; thumb.rotation.y = s * 0.5;
    mesh(G('thumb1b', () => fingerSeg(0.011, 0.024, false)), M.glove, thumb, 0, -0.016, 0);
    const thumb2 = joint(thumb, 0, -0.034, 0); mesh(G('thumb2b', () => fingerSeg(0.0098, 0.018, true)), M.glove, thumb2, 0, -0.012, 0);
    let cuffs = null;
    if (kind === 'guard') { cuffs = mesh(G('zipcuff', () => new THREE.TorusGeometry(0.038, 0.0045, 5, 16)), std(0xd8d8d0, 0.5), wrist, 0, -0.02, 0); cuffs.rotation.x = Math.PI / 2; cuffs.visible = false; }
    return { shoulder, elbow, wrist, fingers, thumb, thumb2, cuffs, curl: 0.3 };
  });
  // flashlight in the right hand (guards)
  let torch = null, lens = null, halo = null;
  if (kind === 'guard') {
    torch = joint(arms[1].wrist, 0, -0.1, -0.03);
    const body = mesh(G('torch', () => new THREE.CylinderGeometry(0.022, 0.03, 0.22, 12)), M.gear, torch, 0, 0, -0.06); body.rotation.x = Math.PI / 2;
    lens = mesh(G('lens', () => new THREE.CircleGeometry(0.03, 14)), new THREE.MeshBasicMaterial({ color: 0x333333 }), torch, 0, 0, -0.175); lens.rotation.y = Math.PI;
    halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex(), color: 0xfff0c8, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false })); halo.position.set(0, 0, -0.19); halo.scale.setScalar(0.32); halo.visible = false; torch.add(halo);
    mesh(G('torchbezel', () => new THREE.TorusGeometry(0.031, 0.004, 5, 16)), M.gear, torch, 0, 0, -0.172);
  }
  if (kind === 'guard') M.skin.userData.skin = true;
  { // graphics pass: light scatters under the skin of faces, ears and hands; clothing and gear get a cool fresnel rim on the silhouette
    const seen = new Set();
    root.traverse(o => { if (!o.isMesh) return; for (const m of (Array.isArray(o.material) ? o.material : [o.material])) { if (!m || seen.has(m)) continue; seen.add(m);
      if (m.userData.skin) patchSkin(m); else if (m.isMeshStandardMaterial && !m.transparent && !m.userData.fxDone) patchRim(m, kind === 'op' ? 0x5f86b4 : 0x7a92b0, kind === 'op' ? 0.18 : 0.08); } });
  }
  root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
  mergeRig(root, [lens, ...arms.map(A => A.cuffs)]);
  // contact shadows: a soft pool under the body and one under each foot, kept flat on the floor
  const blobs = [0, 1, 2].map(k => { const b = new THREE.Mesh(G('blobplane', () => new THREE.PlaneGeometry(1, 1)), new THREE.MeshBasicMaterial({ map: blobTex(), transparent: true, depthWrite: false, opacity: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 })); b.renderOrder = 1; b.castShadow = false; b.matrixAutoUpdate = true; root.add(b); return b; });
  for (const A of arms) { const small = [...A.fingers.flat(), A.thumb, A.thumb2]; for (const j of small) for (const c of j.children) if (c.isMesh) c.castShadow = false; }
  root.userData = { kind, pelvis, spine, chest, neck, head, legs, arms, torch, lens, halo, eyes, lids, brows, mouth, opGlow, opCloth, idx, blobs, blobK: opts.blobK ?? 1, blinkT: 1 + Math.random() * 3, phase: Math.random() * 6, crouchS: 0, downS: 0, speedS: 0, stunS: 0, alertS: 0, cautS: 0, talkS: 0, dragS: 0, prevChase: false, alertT: 0 };
  return root;
}

// pose the rig. st: { speed, crouch (0..1), down (bool), lookOff, aim (flashlight raised), breach, stun, t }
export function animateHuman(m, st, dt) {
  const u = m.userData;
  const floorY = m.position.y;
  u.speedS += ((st.speed || 0) - u.speedS) * Math.min(1, dt * 8);
  u.crouchS += ((st.crouch ? 1 : 0) - u.crouchS) * Math.min(1, dt * 7);
  u.downS += ((st.down ? 1 : 0) - u.downS) * Math.min(1, dt * 4);
  // how fast the body is turning, and whether it is speeding up or slowing down
  const yaw = m.rotation.y; if (u.prevYaw === undefined) u.prevYaw = yaw;
  let dy = yaw - u.prevYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); u.prevYaw = yaw;
  const tr = dt > 0 ? dy / dt : 0; u.turnS = (u.turnS || 0) + (Math.max(-6, Math.min(6, tr)) - (u.turnS || 0)) * Math.min(1, dt * 6);
  const acc = dt > 0 ? ((st.speed || 0) - (u.lastSp || 0)) / dt : 0; u.lastSp = st.speed || 0;
  u.accS = (u.accS || 0) + (Math.max(-8, Math.min(8, acc)) - (u.accS || 0)) * Math.min(1, dt * 4);
  const sp = u.speedS, run = Math.min(1, Math.max(0, (sp - 2.6) / 2)), c = u.crouchS;
  // turning on the spot takes little shuffle steps
  const shuffle = Math.min(1, Math.abs(u.turnS) / 2.2) * Math.max(0, 1 - sp / 0.6) * (1 - u.downS);
  const walk = Math.max(Math.min(1, sp / 1.6), shuffle * 0.45);
  u.phase += dt * (sp > 0.05 ? 2.2 + sp * 1.35 : shuffle > 0.05 ? 5.5 : 0);
  const ph = u.phase, s = Math.sin(ph), co = Math.cos(ph);
  const t = st.t || 0;
  const stride = (0.42 + 0.35 * run) * (1 - c * 0.35);
  // legs: thigh swing, the knee folds on the swing-through, heel strikes in front, toe pushes off behind
  u.legs.forEach((L, i) => {
    const p = i ? ph + Math.PI : ph, sw = Math.sin(p) * stride * walk;
    const lift = Math.max(0, -Math.cos(p)) * (0.55 + 0.6 * run) * walk;
    const plant = Math.max(0, Math.cos(p)); // foot on the ground
    L.hip.rotation.x = -sw - c * 1.05;
    L.hip.rotation.z = (i ? -1 : 1) * (0.02 + 0.03 * c) + (i ? 1 : -1) * plant * 0.03 * walk * (1 - run);
    L.knee.rotation.x = lift + c * 1.7 + plant * 0.08 * walk;
    L.ankle.rotation.x = -c * 0.65 - lift * 0.4 + Math.max(0, sw) * 0.32 - Math.max(0, -sw) * plant * 0.35;
  });
  // pelvis: bob over each step, sway onto the standing leg, tilt and twist with the stride
  const idleShift = Math.sin(t * 0.31 + u.phase * 0.01 + (u.blinkT || 0) * 0) * (1 - walk);
  u.pelvis.position.y = 0.98 - c * 0.36 + Math.abs(co) * 0.035 * walk * (1 + run) - 0.02 * run;
  u.pelvis.position.x = co * 0.022 * walk * (1 - run * 0.6) + idleShift * 0.018;
  u.pelvis.rotation.z = -co * 0.05 * walk * (1 - run * 0.5) - idleShift * 0.03;
  u.pelvis.rotation.y = s * (0.08 + 0.05 * run) * walk;
  // torso: lean with speed, crouch and acceleration, counter twist, leans into turns, breathing
  const lean = Math.max(-0.12, Math.min(0.18, u.accS * 0.03));
  u.spine.rotation.x = -(0.08 * walk + 0.22 * run + c * 0.38 + lean);
  u.spine.rotation.z = -u.pelvis.rotation.z * 0.7 - u.turnS * 0.025 * Math.min(1, sp / 2);
  u.chest.rotation.y = -s * (0.12 + 0.06 * run) * walk + u.turnS * 0.04;
  // out of breath: a sprint builds it up, it fades over several seconds; breathing gets faster and deeper and the shoulders heave
  u.exert = Math.max(0, Math.min(1, (u.exert || 0) + (run > 0.3 ? 0.22 * run : -0.09) * dt));
  u.brPh = (u.brPh || 0) + dt * (1.6 + run * 1.4 + 2.4 * u.exert);
  const breath = Math.sin(u.brPh + u.phase * 0.1), ex = u.exert * (1 - run * 0.6);
  u.chest.scale.y = 1 + breath * (0.012 + 0.01 * run + 0.026 * ex);
  u.neck.rotation.x = -breath * (0.015 + 0.03 * ex);
  u.arms.forEach(A => { if (A.shoulder.userData.y0 === undefined) A.shoulder.userData.y0 = A.shoulder.position.y; A.shoulder.position.y = A.shoulder.userData.y0 + Math.max(0, breath) * 0.012 * ex; }); // shoulders lift on each breath in
  // head: leads the turn, steadies against the bob, idle glances
  const glance = (1 - walk) * Math.sin(t * 0.23 + (u.idx || 0) * 2.1) * Math.max(0, Math.sin(t * 0.11 + (u.idx || 0))) * 0.45;
  u.head.rotation.y = (st.lookOff || 0) * 0.8 + Math.max(-0.45, Math.min(0.45, u.turnS * 0.12)) - u.chest.rotation.y * 0.8 + glance;
  u.head.rotation.x = c * 0.3 + run * 0.12 + lean * 0.8 - Math.abs(co) * 0.03 * walk;
  u.head.rotation.z = -u.spine.rotation.z * 0.6;
  // arms: counter swing from the shoulder, elbow follows through, pumping when running
  u.arms.forEach((A, i) => {
    const p = i ? ph : ph + Math.PI, sa = Math.sin(p);
    A.shoulder.rotation.x = sa * (0.35 + 0.55 * run) * walk * (1 - 0.45 * c) - c * 0.62 - lean * 0.6; // crouched: arms come forward for balance, the swing shortens
    A.shoulder.rotation.z = (i ? -1 : 1) * (0.08 + 0.06 * run + 0.02 * (1 - walk) + 0.14 * c);
    A.shoulder.rotation.y = (i ? 1 : -1) * 0.1 * run;
    A.elbow.rotation.x = -(0.22 + 1.2 * run + 0.12 * walk + Math.max(0, -sa) * 0.25 * walk * (1 - run) + 0.85 * c * (1 - run)); // elbows bent, forearms reaching ahead over the knees
    A.wrist.rotation.x = -0.1 - Math.max(0, sa) * 0.15 * walk;
    A.wrist.rotation.z = (i ? 1 : -1) * 0.08; A.elbow.rotation.y = 0;
  });
  if (st.aim && u.torch) { // flashlight raised and pointing forward
    const R = u.arms[1];
    R.shoulder.rotation.x = -1.15 + Math.sin(t * 2) * 0.02; R.shoulder.rotation.y = (st.lookOff || 0) * 0.9; R.shoulder.rotation.z = -0.05;
    R.elbow.rotation.x = -0.35; R.wrist.rotation.x = 0; R.wrist.rotation.z = 0;
  }
  if (st.breach) { for (const A of u.arms) { A.shoulder.rotation.x = -1.3 + Math.sin(t * 28) * 0.05; A.elbow.rotation.x = -0.5; } }
  // reactions, each blended in and out
  const ease = (k, want, r) => k + ((want ? 1 : 0) - k) * Math.min(1, dt * r);
  if (st.chase && !u.prevChase) u.alertT = 0.6; u.prevChase = !!st.chase; u.alertT = Math.max(0, u.alertT - dt);
  u.stunS = ease(u.stunS, st.stun, 10); u.alertS = ease(u.alertS, u.alertT > 0, 14); u.cautS = ease(u.cautS, st.cautious && !st.chase, 3); u.talkS = ease(u.talkS, st.talk, 6);
  if (u.cautS > 0.01) { // cautious: knees soft, leaning in, light held low and close
    const k = u.cautS; u.pelvis.position.y -= 0.12 * k; u.spine.rotation.x -= 0.22 * k; u.head.rotation.x -= 0.1 * k;
    u.legs.forEach(L => { L.hip.rotation.x -= 0.3 * k; L.knee.rotation.x += 0.5 * k; L.ankle.rotation.x -= 0.2 * k; });
  }
  if (u.kind === 'guard') { // idle habits when stood still on patrol: a glance at the watch, a neck roll, a tug at the vest straps
    const still = walk < 0.08 && !st.aim && !st.talk && !st.chase && !st.stun && !st.down && !st.choke && !st.dragged && c < 0.1 && u.cautS < 0.1 && u.alertS < 0.1;
    if (u.fidT === undefined) { u.fidT = 3 + Math.random() * 6; u.fidE = 0; u.fid = 0; u.fidS = 0; }
    if (still) { u.fidT -= dt; if (u.fidT <= 0 && u.fidE <= 0) { u.fid = Math.floor(Math.random() * 3); u.fidE = 2.8; u.fidT = 8 + Math.random() * 9; } } else u.fidT = Math.max(u.fidT, 2.5);
    u.fidS += ((still ? 1 : 0) - u.fidS) * Math.min(1, dt * 6);
    if (u.fidE > 0) {
      u.fidE -= dt; const p = Math.min(1, 1 - u.fidE / 2.8), k = Math.pow(Math.sin(p * Math.PI), 0.6) * u.fidS, mix = (a, b) => a * (1 - k) + b * k;
      if (u.fid === 0) { const L = u.arms[0]; // raise the left wrist and look down at the watch
        const P = [-0.85, 0.05, -0.9, -1.45, 1.4]; // upper arm a little forward and turned in, so the forearm lies across the chest
        L.shoulder.rotation.x = mix(L.shoulder.rotation.x, P[0]); L.shoulder.rotation.z = mix(L.shoulder.rotation.z, P[1]); L.shoulder.rotation.y = mix(L.shoulder.rotation.y, P[2]);
        L.elbow.rotation.x = mix(L.elbow.rotation.x, P[3]); L.wrist.rotation.z = mix(L.wrist.rotation.z, P[4]);
        u.head.rotation.x += 0.38 * k; u.head.rotation.y += 0.28 * k; }
      else if (u.fid === 1) { const a = p * Math.PI * 2; u.fidHz = Math.sin(a) * 0.28 * k; u.head.rotation.x += (0.12 - Math.cos(a) * 0.14) * k; u.chest.rotation.y += Math.sin(a) * 0.04 * k; } // slow neck roll
      else { const tug = Math.max(0, Math.sin(p * Math.PI * 3)) * 0.12; u.arms.forEach((A, i) => { // thumbs hooked under the vest straps, a tug or two
        const Q = [-0.3, 0.0, -0.9, -1.6]; // arms turned in, hands at the vest
        A.shoulder.rotation.x = mix(A.shoulder.rotation.x, Q[0]); A.shoulder.rotation.z = mix(A.shoulder.rotation.z, (i ? -1 : 1) * Q[1]); A.shoulder.rotation.y = mix(A.shoulder.rotation.y, (i ? -1 : 1) * Q[2]); A.elbow.rotation.x = mix(A.elbow.rotation.x, Q[3] + tug); });
        u.spine.rotation.x -= 0.04 * k; }
    }
  }
  if (u.talkS > 0.01 && !st.aim) { const L = u.arms[0], k = u.talkS; L.shoulder.rotation.x = L.shoulder.rotation.x * (1 - k) - 0.75 * k; L.shoulder.rotation.z = 0.15 * (1 - k) + 0.55 * k; L.elbow.rotation.x = L.elbow.rotation.x * (1 - k) - 2.1 * k; u.head.rotation.z = 0.18 * k; }
  else if (u.talkS > 0.01) { const L = u.arms[0], k = u.talkS; L.shoulder.rotation.x = -0.75 * k; L.shoulder.rotation.z = 0.55 * k; L.elbow.rotation.x = -2.1 * k; }
  if (u.alertS > 0.01) { // startle: recoil, then the light snaps up
    const k = u.alertS; u.spine.rotation.x += 0.28 * k; u.head.rotation.x -= 0.2 * k; u.pelvis.position.y -= 0.05 * k;
    const R = u.arms[1]; R.shoulder.rotation.x = R.shoulder.rotation.x * (1 - k) - 1.45 * k; R.elbow.rotation.x = R.elbow.rotation.x * (1 - k) - 0.1 * k;
    u.arms[0].shoulder.rotation.x -= 0.6 * k; u.arms[0].shoulder.rotation.z += 0.4 * k;
  }
  if (u.stunS > 0.01) { // electric shock: rigid, arms flung out, knees buckling, shaking
    const k = u.stunS, j = (a, f) => Math.sin(t * f + a) * 0.12 * k;
    u.spine.rotation.x += (0.35 + j(0, 31)) * k; u.chest.rotation.z = j(1, 23); u.head.rotation.x = -0.45 * k + j(2, 27); u.head.rotation.z = j(3, 19) * 1.6;
    u.pelvis.position.y -= 0.18 * k;
    u.arms.forEach((A, i) => { A.shoulder.rotation.x = A.shoulder.rotation.x * (1 - k) - 0.4 * k + j(i, 33); A.shoulder.rotation.z = (i ? 1 : -1) * 1.15 * k + j(i + 2, 29); A.elbow.rotation.x = -0.15 * k + j(i, 41); });
    u.legs.forEach((L, i) => { L.hip.rotation.x = L.hip.rotation.x * (1 - k) - 0.35 * k + j(i, 37); L.knee.rotation.x = L.knee.rotation.x * (1 - k) + 0.7 * k; });
  } else { u.chest.rotation.z = 0; u.head.rotation.z = u.talkS > 0.01 ? u.head.rotation.z : 0; }
  if (u.fidHz) { u.head.rotation.z += u.fidHz; u.fidHz = 0; } // idle neck roll
  if (st.choke) { // caught in a chokehold: hands claw at the arm round the neck, legs kick
    const k = st.choke, j = (a, f) => Math.sin(t * f + a);
    u.arms.forEach((A, i) => { A.shoulder.rotation.x = -1.45 + j(i, 13) * 0.2; A.shoulder.rotation.z = (i ? 0.45 : -0.45); A.elbow.rotation.x = -1.75 + j(i + 1, 11) * 0.2; });
    u.legs.forEach((L, i) => { L.hip.rotation.x = -0.25 + j(i * 2, 9) * 0.35 * k; L.knee.rotation.x = 0.5 + j(i * 2 + 1, 9) * 0.3 * k; });
    u.spine.rotation.x = 0.25; u.head.rotation.x = -0.35 + j(3, 15) * 0.08; u.pelvis.position.y = 0.95 - 0.1 * (1 - k);
  }
  if (st.choking) { // the Operator's arms locked round the neck in front
    u.arms.forEach((A, i) => { A.shoulder.rotation.x = -1.45; A.shoulder.rotation.z = (i ? 0.75 : -0.75); A.elbow.rotation.x = -1.6; });
    u.spine.rotation.x = -0.15;
  }
  // hands: grip the flashlight, clench in a chase, splay when shocked, relax otherwise
  u.arms.forEach((A, i) => {
    if (!A.fingers) return;
    let want = 0.35 + Math.sin(t * 0.8 + i) * 0.05;
    if (i === 1 && u.torch && st.aim) want = 1.15;
    else if (i === 1 && u.torch) want = 1.05;
    if (st.chase && i === 0) want = 1.3;
    if (st.talk && i === 0) want = 0.7;
    if (st.choke) want = 0.9 + Math.sin(t * 14 + i) * 0.3;
    if (st.stun) want = -0.25 + Math.sin(t * 30 + i) * 0.15;
    if (st.down) want = 0.55;
    A.curl += (want - A.curl) * Math.min(1, dt * 10);
    A.fingers.forEach((segs, k) => segs.forEach((sg, j) => { sg.rotation.x = A.curl * [0.95, 1.2, 0.9][j] * (1 + (k - 1.5) * 0.06); }));
    A.thumb.rotation.x = A.curl * 0.5; A.thumb2.rotation.x = A.curl * 0.7;
  });
  if (u.lids) { // blink every few seconds, eyes drift and follow the head's turn, closed when out cold
    u.blinkT -= dt; if (u.blinkT < -0.14) u.blinkT = 2 + Math.random() * 4;
    const shut = st.down ? 1 : st.stun ? 0.6 + 0.4 * Math.abs(Math.sin(t * 9)) : u.blinkT < 0 ? 1 : 0.05;
    const wide = u.alertS > 0.3 ? -0.25 : 0;
    u.lids.forEach(l => { l.rotation.x = 0.36 - shut * 1.05 - wide * 1.2; }); // rest: lid just over the top of the iris; shut: down over the eye
    const ly = Math.sin(t * 0.7 + u.phase) * 0.25 + (st.lookOff || 0) * 0.5, lx = Math.sin(t * 0.43 + u.phase * 2) * 0.08;
    u.eyes.forEach(e => { e.rotation.y = -ly; e.rotation.x = lx; });
  }
  if (u.brows) { // raised and arched on a startle or a shock, knitted down and inward while wary or chasing
    const up = Math.max(u.alertS, u.stunS * 0.8, st.choke ? 0.9 : 0), knit = Math.max(u.cautS, st.chase ? 0.8 : 0) * (1 - up);
    u.brows.forEach(b => { const B = b.userData.base; b.position.y = B.y + up * 0.0065 - knit * 0.0035; b.position.x = B.x - B.s * knit * 0.003; b.rotation.z = B.rz + B.s * (knit * 0.22 - up * 0.1); });
  }
  if (u.mouth) { // the jaw drops to talk on the radio, shout on a sighting, pant on a run, gasp in a chokehold, hang slack when out cold
    const M = u.mouth; let want = 0.12 * run + (u.exert || 0) * (0.18 + 0.2 * Math.max(0, Math.sin(u.brPh || 0))); // mouth breathing after a run
    if (st.talk) want = 0.18 + 0.32 * Math.max(0, Math.sin(t * 11 + Math.sin(t * 3.7) * 2));
    if (u.alertS > 0.1) want = Math.max(want, 0.85 * u.alertS);
    if (st.chase && Math.sin(t * 1.3 + u.phase) > 0.75) want = Math.max(want, 0.6); // shouting now and then
    if (st.stun) want = 0.3 + Math.sin(t * 31) * 0.1;
    if (st.choke) want = 0.75 + Math.sin(t * 9) * 0.2;
    if (st.down) want = 0.18;
    M.open += (want - M.open) * Math.min(1, dt * 14);
    const o = M.open, show = o > 0.04; M.inside.visible = M.teeth.visible = M.lowLip.visible = show;
    if (show) { M.inside.scale.set(0.8 + 0.2 * o, 0.8 * o, 1); M.inside.position.y = 0.0005 - 0.0058 * o; M.lowLip.position.y = -0.0015 - o * 0.0122; M.lowLip.position.z = -0.003 - o * 0.0015; M.teeth.visible = o > 0.25; }
  }
  // takedown: crumple, then lie still on the floor with arms bound behind
  const d = u.downS;
  u.arms.forEach(A => { if (A.cuffs) A.cuffs.visible = d > 0.6; });
  if (d > 0.01) {
    m.rotation.x = -Math.PI / 2 * d; m.position.y += 0.12 * d;
    u.legs.forEach((L, i) => { L.hip.rotation.x *= 1 - d; L.knee.rotation.x = L.knee.rotation.x * (1 - d) + 0.15 * d; L.hip.rotation.z = (i ? 0.1 : -0.1) * d; });
    u.arms.forEach((A, i) => { A.shoulder.rotation.x = A.shoulder.rotation.x * (1 - d) + 0.2 * d; A.shoulder.rotation.z = (i ? -0.3 : 0.3) * d; A.shoulder.rotation.y = 0; A.elbow.rotation.x = A.elbow.rotation.x * (1 - d) + 0.1 * d; A.wrist.rotation.z = (i ? 0.5 : -0.5) * d; });
    u.head.rotation.y = 0.6 * d;
    u.dragS += ((st.dragged ? 1 : 0) - u.dragS) * Math.min(1, dt * 4);
    if (u.dragS > 0.01) { const k = u.dragS * d; u.arms.forEach((A, i) => { A.shoulder.rotation.x = A.shoulder.rotation.x * (1 - k) + 2.9 * k; A.shoulder.rotation.z = (i ? -0.15 : 0.15) * k; A.elbow.rotation.x = -0.2 * k; }); u.head.rotation.y = 0.2 * d; }
  } else m.rotation.x = 0;
  if (u.opCloth && dt > 0) { // hood and cowl: the hood's loose back trails when moving off, swings past and settles when stopping, sways on turns; the cowl stays on the shoulders when the head turns
    const C = u.opCloth, d = Math.min(dt, 0.05);
    const tx = Math.max(-0.28, Math.min(0.28, -u.accS * 0.022 - sp * 0.035)), tz = Math.max(-0.22, Math.min(0.22, -u.turnS * 0.045 + Math.sin(u.phase) * 0.03 * walk));
    C.vx += ((tx - C.x) * 70 - C.vx * 9) * d; C.vz += ((tz - C.z) * 60 - C.vz * 8) * d; C.x += C.vx * d; C.z += C.vz * d;
    C.hood.rotation.x = C.x; C.hood.rotation.z = C.z;
    C.drape.rotation.y = -u.head.rotation.y * 0.7; C.drape.rotation.x = -u.head.rotation.x * 0.5; C.drape.rotation.z = -u.head.rotation.z * 0.6 + C.z * 0.4;
  }
  // the poses above are written with forward as negative pitch; the joints themselves bend the other way,
  // so mirror the pitch of every limb joint here (knees bend back, elbows bend forward, arms raise in front)
  for (const L of u.legs) { L.hip.rotation.x = -L.hip.rotation.x; L.knee.rotation.x = -L.knee.rotation.x; L.ankle.rotation.x = -L.ankle.rotation.x; }
  for (const A of u.arms) { A.shoulder.rotation.x = -A.shoulder.rotation.x; A.elbow.rotation.x = -A.elbow.rotation.x; A.wrist.rotation.x = -A.wrist.rotation.x; }
  if (u.torch) { // keep the beam level when raised, angled at the floor when carried
    const R = u.arms[1], want = st.aim ? -0.06 : st.cautious ? -0.35 : -0.55;
    u.torch.rotation.x = want - (u.spine.rotation.x + R.shoulder.rotation.x + R.elbow.rotation.x + R.wrist.rotation.x);
  }
  if (u.blobs && u.blobK > 0) {
    m.updateMatrixWorld(true);
    const yaw = m.rotation.y, d2 = u.downS, K = u.blobK;
    _bq.copy(m.quaternion).invert(); _be.set(-Math.PI / 2, 0, 0); _bq2.setFromEuler(_be);
    const flat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)).multiply(_bq2);
    const place = (b, x, z, sx, sz, op) => { _bv.set(x, floorY + 0.012, z); m.worldToLocal(_bv); b.position.copy(_bv); b.quaternion.copy(_bq).multiply(flat); b.scale.set(sx, sz, 1); b.material.opacity = op; };
    // body pool: wider with a crouch, stretched out along the body when lying down
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw), off = 0.85 * d2;
    place(u.blobs[0], m.position.x + fx * off, m.position.z + fz * off, (0.75 + 0.15 * u.crouchS) * (1 - 0.2 * d2), 0.6 + 1.4 * d2 + 0.15 * u.crouchS, 0.55 * K);
    // feet: tight and dark when planted, fading as the foot lifts
    u.legs.forEach((L, i) => { L.ankle.getWorldPosition(_bv); const h = Math.max(0, _bv.y - floorY - 0.06); const k = Math.max(0, 1 - h * 6) * (1 - d2); place(u.blobs[1 + i], _bv.x + fx * 0.05, _bv.z + fz * 0.05, 0.2 + h * 0.6, 0.34 + h * 0.6, 0.62 * K * k); });
  }
}

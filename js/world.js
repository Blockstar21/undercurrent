import * as THREE from 'three';
import { patchSurface, patchWater, addMaps } from './fx.js';
import { W, H, C, FH, WALL_H, FLOORS, grid, cell, doors, speakers, breakers, stairs, elevators, lockers, zoneId, zoneOf, FLOOR_NAMES, ZONE_SIDE, mapDef, puddles, ladders, cameras } from './map.js';

// ---------- procedural textures (pixel arrays, no image files) ----------
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function dataTex(size, fn, repeat = 1) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [r, g, b] = fn(x, y), i = (y * size + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
}
function valueNoise(size, cells, seed) {
  const r = rng(seed), g = [];
  for (let i = 0; i < cells * cells; i++) g.push(r());
  const at = (x, y) => g[((y % cells + cells) % cells) * cells + ((x % cells + cells) % cells)];
  return (x, y) => {
    const fx = x / size * cells, fy = y / size * cells, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    return (at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx) * (1 - sy) + (at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx) * sy;
  };
}
function normalTex(size, hf, strength = 2, repeat = 1) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const h = (a, b) => hf((a + size) % size, (b + size) % size);
    const dx = (h(x + 1, y) - h(x - 1, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * size + x) * 4;
    data[i] = (-dx / l * 0.5 + 0.5) * 255; data[i + 1] = (-dy / l * 0.5 + 0.5) * 255; data[i + 2] = (1 / l * 0.5 + 0.5) * 255; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t;
}
export function makeTextures() {
  const n1 = valueNoise(128, 8, 3), n2 = valueNoise(128, 32, 7), r = rng(11);
  const concrete = dataTex(128, (x, y) => {
    const v = 0.55 + n1(x, y) * 0.25 + n2(x, y) * 0.15 + (r() - 0.5) * 0.06;
    const seam = (y % 64 < 2 || x % 128 < 1) ? 0.75 : 1;
    const c = v * seam * 150; return [c * 0.95, c, c * 1.02];
  });
  const floor = dataTex(128, (x, y) => {
    const tile = (x % 64 < 2 || y % 64 < 2) ? 0.55 : 1;
    const dia = ((x + y) % 8 < 1 || (x - y + 128) % 8 < 1) ? 1.12 : 1;
    const v = (0.42 + n2(x, y) * 0.2 + (r() - 0.5) * 0.05) * tile * dia;
    return [v * 120, v * 125, v * 130];
  });
  const hazard = dataTex(64, (x, y) => ((x + y) % 32 < 16 ? [215, 170, 20] : [25, 25, 25]));
  const ceiling = dataTex(64, (x, y) => { const v = (x % 32 < 2 || y % 32 < 2) ? 30 : 48 + n2(x * 2, y * 2) * 14; return [v, v, v + 4]; });
  const crate = dataTex(64, (x, y) => {
    const edge = x < 5 || y < 5 || x > 58 || y > 58 || Math.abs(x - y) < 3;
    const v = edge ? 0.6 : 0.85 + n2(x * 2, y * 2) * 0.15; return [70 * v, 95 * v, 72 * v];
  });
  const panel = dataTex(64, (x, y) => { const v = (x % 16 < 1 || y % 32 < 1) ? 60 : 105 + n2(x * 2, y * 2) * 20; return [v * 0.9, v, v * 1.08]; });
  const container = dataTex(64, (x, y) => { const v = (x % 8 < 3 ? 0.78 : 1) * (0.85 + n2(x * 2, y * 2) * 0.2) * (y < 3 || y > 60 ? 0.6 : 1); const c = v * 225; return [c, c, c]; });
  // relief for lighting: pitted concrete with seams, diamond-plate floor, panel seams, corrugation
  const nConcrete = normalTex(128, (x, y) => n1(x, y) * 0.8 + n2(x, y) * 0.25 - ((y % 64 < 2 || x % 128 < 1) ? 0.6 : 0), 1.6);
  const nFloor = normalTex(128, (x, y) => (((x + y) % 16 < 2 && (x - y + 128) % 16 < 9) ? 0.35 : 0) - ((x % 64 < 2 || y % 64 < 2) ? 0.8 : 0) + n2(x, y) * 0.15, 1.2);
  const nPanel = normalTex(64, (x, y) => -((x % 16 < 1 || y % 32 < 1) ? 1 : 0) + n2(x * 2, y * 2) * 0.15 + ((x % 16 === 8 && y % 8 === 4) ? 0.8 : 0), 3);
  const nCorr = normalTex(64, (x, y) => Math.sin(x / 8 * Math.PI * 2) * 0.6, 2.5);
  // wear on the floor plates: scuffed paths and smudges stay matte, cleaner patches catch the light
  const n3 = valueNoise(128, 4, 13), n4 = valueNoise(128, 16, 17);
  const rFloor = dataTex(128, (x, y) => { const v = 0.55 + n3(x, y) * 0.35 + n4(x, y) * 0.25 + ((x % 64 < 3 || y % 64 < 3) ? 0.25 : 0); const c = Math.max(60, Math.min(255, v * 200)); return [c, c, c]; });
  rFloor.colorSpace = THREE.NoColorSpace;
  return { concrete, floor, hazard, ceiling, crate, panel, container, nConcrete, nFloor, nPanel, nCorr, rFloor };
}

function textTexture(lines, w = 512, h = 128, color = '#d8c24a') {
  if (typeof document === 'undefined') return null;
  try {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); if (!g) return null;
    g.clearRect(0, 0, w, h); g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${Math.floor(h * 0.42)}px "Saira Condensed", Arial Narrow, sans-serif`;
    g.fillText(lines[0], w / 2, h * 0.35);
    if (lines[1]) { g.font = `600 ${Math.floor(h * 0.26)}px "Saira Condensed", Arial Narrow, sans-serif`; g.fillText(lines[1], w / 2, h * 0.76); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  } catch (e) { return null; }
}

// Rounded box with the box's own UVs kept: a segmented cube whose edge rows are bunched into a band
// of width r and bent round a quarter circle, so every edge and corner is soft. Cached by size.
const _rbCache = new Map();
export function rbGeo(w, h, d, r = 0.03, s = 1) {
  const key = [w, h, d, r, s].map(v => +v.toFixed(4)).join('_'); if (_rbCache.has(key)) return _rbCache.get(key);
  r = Math.min(r, w * 0.49, h * 0.49, d * 0.49); const n = s * 2 + 1, g = new THREE.BoxGeometry(1, 1, 1, n, n, n);
  const p = g.attributes.position, nm = g.attributes.normal, dims = [w, h, d], v = [0, 0, 0];
  const remap = (c, dim) => { const k = Math.round((c + 0.5) * n); return k <= s ? -dim / 2 + r * (k / s) : dim / 2 - r * ((n - k) / s); };
  for (let i = 0; i < p.count; i++) {
    v[0] = remap(p.getX(i), w); v[1] = remap(p.getY(i), h); v[2] = remap(p.getZ(i), d);
    const q = v.map((c, a) => Math.max(-dims[a] / 2 + r, Math.min(dims[a] / 2 - r, c))), dd = v.map((c, a) => c - q[a]), l = Math.hypot(...dd);
    if (l > 1e-6) { p.setXYZ(i, q[0] + dd[0] / l * r, q[1] + dd[1] / l * r, q[2] + dd[2] / l * r); nm.setXYZ(i, dd[0] / l, dd[1] / l, dd[2] / l); } else p.setXYZ(i, v[0], v[1], v[2]);
  }
  g.computeBoundingSphere(); _rbCache.set(key, g); return g;
}
// C-channel stringer for stair flights: web and two flanges with rounded inner corners, open to the inside.
const _chan = new Map();
function chanGeo(len) {
  const k = len.toFixed(3); if (_chan.has(k)) return _chan.get(k);
  const sh = new THREE.Shape(); sh.moveTo(-0.025, -0.125); sh.lineTo(0.035, -0.125); sh.lineTo(0.035, -0.11); sh.lineTo(-0.01, -0.11); sh.quadraticCurveTo(-0.015, -0.11, -0.015, -0.1);
  sh.lineTo(-0.015, 0.1); sh.quadraticCurveTo(-0.015, 0.11, -0.01, 0.11); sh.lineTo(0.035, 0.11); sh.lineTo(0.035, 0.125); sh.lineTo(-0.025, 0.125); sh.lineTo(-0.025, -0.125);
  const g = new THREE.ExtrudeGeometry(sh, { depth: len, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1 }); g.translate(0, 0, -len / 2); _chan.set(k, g); return g;
}
function roundRect(w, h, r) {
  const sh = new THREE.Shape(), x = -w / 2, y = -h / 2;
  sh.moveTo(x + r, y); sh.lineTo(x + w - r, y); sh.quadraticCurveTo(x + w, y, x + w, y + r); sh.lineTo(x + w, y + h - r); sh.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  sh.lineTo(x + r, y + h); sh.quadraticCurveTo(x, y + h, x, y + h - r); sh.lineTo(x, y + r); sh.quadraticCurveTo(x, y, x + r, y); return sh;
}
function glowTex() {
  const s = 64, data = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const d = Math.hypot(x - 31.5, y - 31.5) / 32, a = Math.max(0, 1 - d); const i = (y * s + x) * 4; data[i] = data[i + 1] = data[i + 2] = 255; data[i + 3] = Math.floor(Math.pow(a, 2.2) * 255); }
  const t = new THREE.DataTexture(data, s, s, THREE.RGBAFormat); t.needsUpdate = true; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; return t;
}

// Merge the static meshes under a group into one mesh per material (fewer draw calls). Skips any subtree in `keep`.
function mergeStatic(root, keep = []) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), byMat = new Map(), victims = [];
  root.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || o.material.blending === THREE.AdditiveBlending || o.material.map && o.material.transparent) return;
    for (let p = o; p && p !== root; p = p.parent) if (keep.includes(p)) return;
    const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    g.applyMatrix4(m);
    if (!byMat.has(o.material)) byMat.set(o.material, { geos: [], shadow: false }); const e = byMat.get(o.material); e.geos.push(g); e.shadow = e.shadow || o.castShadow; victims.push(o);
  });
  for (const [mat, e] of byMat) {
    if (e.geos.length < 2) { continue; }
    let n = 0; for (const g of e.geos) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2); let o3 = 0, o2 = 0;
    for (const g of e.geos) { pos.set(g.attributes.position.array, o3); nor.set(g.attributes.normal.array, o3); uv.set(g.attributes.uv.array, o2); o3 += g.attributes.position.count * 3; o2 += g.attributes.position.count * 2; }
    const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); mg.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); mg.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); mg.computeBoundingSphere();
    const mm = new THREE.Mesh(mg, mat); mm.castShadow = e.shadow; mm.receiveShadow = true; root.add(mm);
    for (const v of victims) if (v.material === mat) v.parent.remove(v);
  }
}

// ---------- world ----------
export function buildWorld(scene, quality) {
  const tex = makeTextures();
  const S = (o) => new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, ...o });
  const ns = new THREE.Vector2(0.6, 0.6);
  const M = {
    wall: S({ map: mapDef.porthole ? tex.panel : tex.concrete, normalMap: mapDef.porthole ? tex.nPanel : tex.nConcrete, normalScale: ns, color: mapDef.style.wall, roughness: mapDef.porthole ? 0.6 : 0.92, metalness: mapDef.porthole ? 0.25 : 0 }),
    wallLow: S({ map: tex.panel, normalMap: tex.nPanel, normalScale: ns, color: mapDef.style.band, roughness: 0.6, metalness: 0.2 }),
    floor: S({ map: tex.floor, normalMap: tex.nFloor, normalScale: new THREE.Vector2(0.7, 0.7), roughnessMap: tex.rFloor, color: mapDef.style.floor, roughness: 0.8, metalness: 0.35 }),
    ceil: S({ map: tex.ceiling, color: mapDef.style.ceil, roughness: 0.78, metalness: 0.3, normalMap: tex.nCorr, normalScale: new THREE.Vector2(0.85, 0.85) }), // corrugated steel deck overhead
    hazard: S({ map: tex.hazard, roughness: 0.6, metalness: 0.2 }),
    crate: S({ map: tex.crate, roughness: 0.8 }),
    metal: S({ color: 0x6b757e, roughness: 0.4, metalness: 0.6 }),
    dark: S({ color: 0x1a1e22, roughness: 0.7 }),
    turbine: S({ color: 0xc9a227, roughness: 0.35, metalness: 0.3 }),
    turbineBand: S({ color: 0x2e3a44, roughness: 0.4, metalness: 0.5 }),
    pipe: S({ color: 0x3f6f8f, roughness: 0.35, metalness: 0.4 }),
    pipeRed: S({ color: 0x8f3a2f, roughness: 0.4, metalness: 0.3 }),
    grate: S({ color: 0x2b3137, transparent: true, opacity: 0.88, roughness: 0.5, metalness: 0.5 }),
    elev: S({ color: 0x8a949c, roughness: 0.3, metalness: 0.6 }),
  };
  tex.floor.repeat.set(1, 1);
  // graphics pass: worn-metal normal and roughness maps where none were set, then world-space noise, baked AO and caustics
  for (const k of ['metal', 'dark', 'turbine', 'turbineBand', 'pipe', 'pipeRed', 'elev', 'crate', 'hazard']) addMaps(M[k], { nScale: k === 'crate' ? 0.25 : 0.4 });
  for (const k of ['wall', 'wallLow', 'ceil']) addMaps(M[k], { normal: false });
  patchSurface(M.floor, 'floor'); patchSurface(M.wall, 'wall'); patchSurface(M.wallLow, 'wall'); patchSurface(M.ceil, 'ceil');
  for (const k of ['metal', 'dark', 'turbine', 'turbineBand', 'pipe', 'pipeRed', 'elev', 'crate', 'hazard']) patchSurface(M[k], 'prop');
  const floors = [], grilles = [];
  const ductOuter = roundRect(C * 0.98, 1.1, 0.28); ductOuter.holes.push(roundRect(C * 0.9, 1.0, 0.24));
  const ductTube = new THREE.ExtrudeGeometry(ductOuter, { depth: C, bevelEnabled: false, curveSegments: 6 });
  const ringShape = roundRect(C * 1.0, 1.14, 0.3); ringShape.holes.push(roundRect(C * 0.9, 1.0, 0.24));
  const ductRing = new THREE.ExtrudeGeometry(ringShape, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 1, curveSegments: 6 });
  const ductFlat = new THREE.PlaneGeometry(C * 0.98, C * 0.98);
  const gf = roundRect(C * 0.9, 1.0, 0.06); gf.holes.push(roundRect(C * 0.8, 0.9, 0.04));
  const grilleFrame = new THREE.ExtrudeGeometry(gf, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 1 });
  const louvre = rbGeo(C * 0.8, 0.1, 0.012, 0.005);
  const G2 = { lampGeo: new THREE.SphereGeometry(0.05, 10, 6) };
  M.duct = new THREE.MeshStandardMaterial({ color: 0x8d949a, roughness: 0.42, metalness: 0.55, normalMap: tex.nCorr, normalScale: new THREE.Vector2(0.6, 0.6), side: THREE.DoubleSide }); addMaps(M.duct, { normal: false }); patchSurface(M.duct, 'prop');
  // grime decals: damp stains rising from the floor and rust or water streaks running down from the ceiling
  const grimeTex = (kind) => {
    const w = 64, h = 128, d = new Uint8Array(w * h * 4), r = rng(kind === 'base' ? 71 : 83);
    const cols = Array.from({ length: w }, () => r()), lumps = Array.from({ length: 12 }, () => [r() * w, r() * h, 4 + r() * 10]);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = y / (h - 1), i = (y * w + x) * 4, edge = Math.min(1, Math.min(x, w - 1 - x) / 10);
      let a;
      if (kind === 'base') { const top = 0.35 + 0.3 * Math.sin(x * 0.21 + cols[x] * 2) * 0.5 + cols[(x + 7) % w] * 0.2; a = Math.max(0, 1 - v / top) ** 1.2 * 0.95; for (const [lx, ly, lr] of lumps) { const dd = Math.hypot(x - lx, (y - ly) * 0.6) / lr; if (dd < 1) a = Math.max(a, (1 - dd) * 0.35 * (1 - v)); } }
      else { const streak = Math.pow(Math.max(0, Math.sin(x * 0.55 + cols[x] * 4)), 3) * (0.55 + cols[x] * 0.45), len = 0.25 + cols[(x * 3) % w] * 0.75; a = Math.min(1, streak * 1.35) * Math.max(0, 1 - (1 - v) / len) ** 0.8 + (v > 0.9 ? (v - 0.9) * 6 * 0.5 : 0); }
      a = Math.max(0, Math.min(1, a * edge * (0.75 + 0.25 * r())));
      d[i] = d[i + 1] = d[i + 2] = Math.round(a * 255); d[i + 3] = 255;
    }
    const t = new THREE.DataTexture(d, w, h); t.needsUpdate = true; t.magFilter = THREE.LinearFilter; return t;
  };
  const grimeBaseMat = new THREE.MeshStandardMaterial({ color: mapDef.porthole ? 0x24170d : 0x1c1813, roughness: 0.95, alphaMap: grimeTex('base'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const grimeStreakMat = new THREE.MeshStandardMaterial({ color: mapDef.porthole ? 0x4e250f : 0x26221b, roughness: 0.3, metalness: 0.1, alphaMap: grimeTex('streak'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const grimePlane = new THREE.PlaneGeometry(1, 1);
  const zoneMats = [], emerMats = [], indicatorMats = [], haloMats = [];
  const haloTex = glowTex();
  for (let z = 0; z < FLOORS * 4; z++) {
    zoneMats.push(new THREE.MeshBasicMaterial({ color: 0xfff3d6 }));
    emerMats.push(new THREE.MeshBasicMaterial({ color: 0x220000 }));
    indicatorMats.push(new THREE.MeshBasicMaterial({ color: 0x33ff66 }));
  }
  const box = new THREE.BoxGeometry(1, 1, 1);
  const doorMeshes = [], elevDoors = [], slams = []; let time0 = 0;
  const zoneCenters = [];
  const fixtureList = [], fixMeshes = [], zoneWarm = [], tmpC = new THREE.Color();
  // light fixtures: rounded housing with a glowing diffuser, and a soft shaft of light under each
  const fixHousing = new THREE.ExtrudeGeometry(roundRect(1.7, 0.42, 0.1), { depth: 0.06, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2 }); fixHousing.rotateX(Math.PI / 2); fixHousing.translate(0, 0.03, 0);
  const fixGeo = new THREE.CapsuleGeometry(0.11, 1.35, 4, 12); fixGeo.rotateZ(Math.PI / 2); fixGeo.scale(1, 0.45, 1.2);
  const shaftGeo = new THREE.CylinderGeometry(0.45, 1.7, WALL_H - 0.1, 24, 1, true);
  const shaftMats = [];
  const shaftMat = (z) => { const m = new THREE.ShaderMaterial({ uniforms: { col: { value: new THREE.Color(0xffe2b0) }, k: { value: 0.07 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying float vY; varying float vE; void main(){ vY = 0.5 - position.y / ' + (WALL_H - 0.1).toFixed(2) + '; vec4 mv = modelViewMatrix * instanceMatrix * vec4(position,1.0); vec3 n = normalize(normalMatrix * (instanceMatrix * vec4(normal.x, 0.0, normal.z, 0.0)).xyz); vE = abs(dot(n, normalize(-mv.xyz))); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 col; uniform float k; varying float vY; varying float vE; void main(){ float a = pow(1.0 - vY, 1.3) * pow(vE, 1.3) * k; gl_FragColor = vec4(col, a); }' });
    shaftMats[z] = m; return m; };

  // wall safety kit: a lathed fire extinguisher (domed shell, valve head, squeeze lever, gauge, hose to a horn,
  // wall bracket and a sign above) and a ship's life ring with wrapped bands and a grab line.
  // Local +z faces the room; shared geometry and materials so the per-floor batch merges them.
  // ladder cable tray: two lipped C-rails, round rungs, a loose bundle of cables that sag between rungs and are
  // tied down, and threaded hanger rods on a strut up to the deck (shared geometry; merged per floor).
  const trayKit = (() => {
    const sh = new THREE.Shape(), t = 0.006; // C-rail profile in (z, y): web on the outside, lips turned in
    sh.moveTo(0, 0); sh.lineTo(-0.03, 0); sh.lineTo(-0.03, t); sh.lineTo(-t, t); sh.lineTo(-t, 0.1 - t); sh.lineTo(-0.025, 0.1 - t); sh.lineTo(-0.025, 0.1); sh.lineTo(0, 0.1); sh.lineTo(0, 0);
    const rail = new THREE.ExtrudeGeometry(sh, { depth: C, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 1 });
    rail.translate(0, -0.01, -C / 2); rail.rotateY(Math.PI / 2); // runs along x; web at z=0, lips toward +z
    const rung = new THREE.CapsuleGeometry(0.011, 0.38, 3, 8); rung.rotateX(Math.PI / 2);
    const cable = [];
    for (let k = 0; k < 5; k++) { const z = -0.13 + k * 0.065, r = 0.018 + (k % 2) * 0.008, y0 = 0.019 + r, pts = [];
      for (let i = 0; i <= 10; i++) { const x = -C / 2 + i * C / 10; pts.push(new THREE.Vector3(x, y0 - 0.004 * Math.abs(Math.sin(i * Math.PI * 7 / 10)) + (k === 2 ? r * 1.4 : 0), z + Math.sin(i * 0.9 + k) * 0.008)); }
      cable.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 20, r, 7)); }
    const tie = new THREE.TorusGeometry(0.19, 0.006, 4, 24, Math.PI); tie.scale(1, 0.32, 1); tie.rotateY(Math.PI / 2);
    const strut = new THREE.CapsuleGeometry(0.02, 0.5, 3, 8); strut.rotateX(Math.PI / 2); strut.scale(1.3, 1, 1);
    const rod = new THREE.CylinderGeometry(0.008, 0.008, 0.45, 6);
    const nut = new THREE.CylinderGeometry(0.016, 0.016, 0.018, 6);
    return { rail, rung, cable, tie, strut, rod, nut };
  })();
  // elevator landing hardware (shared): brushed door leaves with kick plates and wired vision slots, grooved sill,
  // a hooded floor lamp with direction arrows, and a screwed call plate with chrome-bezel buttons and a display.
  const elevKit = (() => {
    const brushedTex = (() => { const n = valueNoise(64, 64, 13); return dataTex(64, (x, y) => { const v = 150 + n(x * 0.05, y * 4) * 60 + (x % 7 === 0 ? 10 : 0); return [v, v + 4, v + 8]; }); })();
    brushedTex.wrapS = brushedTex.wrapT = THREE.RepeatWrapping; brushedTex.repeat.set(2, 1);
    const brushed = new THREE.MeshStandardMaterial({ color: 0x9aa4ab, map: brushedTex, roughness: 0.32, metalness: 0.75 });
    const sl = roundRect(0.08, 0.5, 0.035); const slotFrame = new THREE.ExtrudeGeometry((() => { const o = roundRect(0.12, 0.54, 0.05); o.holes.push(sl); return o; })(), { depth: 0.008, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 1 });
    const arrow = (() => { const sh = new THREE.Shape(); sh.moveTo(-0.05, 0); sh.lineTo(0.03, 0.05); sh.lineTo(0.03, -0.05); sh.lineTo(-0.05, 0); return new THREE.ShapeGeometry(sh); })();
    const hood = new THREE.SphereGeometry(0.13, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2); hood.rotateX(Math.PI / 2); hood.scale(2.6, 1, 0.5);
    const button = new THREE.SphereGeometry(0.022, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2); button.rotateX(Math.PI / 2); button.scale(1, 1, 0.45);
    const bezel = new THREE.TorusGeometry(0.027, 0.006, 6, 18);
    return {
      brushed, slotFrame, arrow, hood, button, bezel,
      leaf: rbGeo(C * 0.4, 2.6, 0.05, 0.018), kick: rbGeo(C * 0.4 - 0.04, 0.3, 0.006, 0.003), rib: rbGeo(C * 0.4 - 0.1, 0.03, 0.006, 0.003),
      edge: (() => { const g = new THREE.CapsuleGeometry(0.014, 2.5, 3, 8); g.scale(1, 1, 1.6); return g; })(),
      slotGlass: new THREE.ShapeGeometry(sl),
      sill: rbGeo(C * 0.82, 0.024, 0.13, 0.008), groove: rbGeo(C * 0.8, 0.006, 0.006, 0.002),
      plate: rbGeo(0.17, 0.42, 0.03, 0.012), screw: new THREE.SphereGeometry(0.007, 6, 3, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2),
      disp: new THREE.PlaneGeometry(0.1, 0.04),
      rubber: new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.8 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x1a2530, roughness: 0.08, metalness: 0.6, emissive: 0x0a0e10 }),
      chrome: new THREE.MeshStandardMaterial({ color: 0xd0d4d8, roughness: 0.18, metalness: 0.95 }),
      btnM: new THREE.MeshStandardMaterial({ color: 0x302010, emissive: 0xffa020, emissiveIntensity: 0.6, roughness: 0.3 }),
      btnArrow: new THREE.MeshBasicMaterial({ color: 0xfff2c0 }),
      arrowM: new THREE.MeshBasicMaterial({ color: 0x6a1a10 }),
      dispM: new THREE.MeshBasicMaterial({ color: 0xff5a20 }),
    };
  })();
  const kitSpots = []; // wall kit placements (debug views)
  const wallKit = (() => {
    const red = new THREE.MeshStandardMaterial({ color: 0xb3201c, roughness: 0.32, metalness: 0.15 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xc8ccd0, roughness: 0.22, metalness: 0.9 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.75 });
    const label = new THREE.MeshStandardMaterial({ color: 0xe8e2d0, roughness: 0.6 });
    const sign = new THREE.MeshStandardMaterial({ color: 0xc62a20, roughness: 0.5, emissive: 0x300504 });
    const ringM = new THREE.MeshStandardMaterial({ color: 0xe0491f, roughness: 0.55 });
    const bandM = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.4, metalness: 0.1 });
    const ropeM = new THREE.MeshStandardMaterial({ color: 0xcfc3a0, roughness: 0.9 });
    const prof = [[0, 0], [0.06, 0.004], [0.082, 0.02], [0.088, 0.05], [0.088, 0.4], [0.084, 0.43], [0.07, 0.465], [0.045, 0.485], [0.026, 0.495], [0.022, 0.51]];
    const shellG = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 22);
    const labelG = new THREE.CylinderGeometry(0.0895, 0.0895, 0.16, 22, 1, true, -0.9, 1.8);
    const neckG = new THREE.CylinderGeometry(0.02, 0.024, 0.045, 10);
    const headG = rbGeo(0.05, 0.05, 0.06, 0.018);
    const leverG = new THREE.CapsuleGeometry(0.011, 0.12, 3, 8); leverG.rotateZ(Math.PI / 2);
    const gaugeG = new THREE.CylinderGeometry(0.018, 0.018, 0.012, 14); gaugeG.rotateX(Math.PI / 2);
    const faceG = new THREE.CircleGeometry(0.014, 12);
    const hoseG = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0.03, 0.53, 0.02), new THREE.Vector3(0.09, 0.5, 0.06), new THREE.Vector3(0.11, 0.38, 0.07), new THREE.Vector3(0.1, 0.22, 0.06), new THREE.Vector3(0.095, 0.12, 0.05)]), 16, 0.011, 6);
    const hornG = new THREE.CylinderGeometry(0.012, 0.022, 0.07, 10);
    const bandG = new THREE.TorusGeometry(0.094, 0.008, 5, 18, Math.PI); bandG.rotateX(Math.PI / 2); bandG.rotateY(Math.PI);
    const plateG = rbGeo(0.07, 0.34, 0.012, 0.005);
    const signG = rbGeo(0.24, 0.16, 0.012, 0.012);
    const arrowG = new THREE.ConeGeometry(0.05, 0.08, 3); arrowG.rotateZ(Math.PI);
    const torG = new THREE.TorusGeometry(0.3, 0.075, 10, 28);
    const wrapG = new THREE.CylinderGeometry(0.079, 0.079, 0.065, 16, 1, true);
    const ropeG = new THREE.TorusGeometry(0.39, 0.009, 4, 40);
    const hookG = new THREE.TorusGeometry(0.05, 0.012, 6, 10, Math.PI); hookG.rotateZ(Math.PI);
    const face = (o, dx, dy, wx, wz, y) => { o.position.set(wx, y, wz); o.rotation.y = Math.atan2(dx, dy); return o; };
    return {
      ext(wx, wz, dx, dy) {
        const e = new THREE.Group(); face(e, dx, dy, wx, wz, 0.66);
        const plate = new THREE.Mesh(plateG, M.metal); plate.position.set(0, 0.26, -0.035); e.add(plate);
        const body = new THREE.Group(); body.position.z = 0.06; e.add(body);
        body.add(new THREE.Mesh(shellG, red));
        const lb = new THREE.Mesh(labelG, label); lb.position.y = 0.23; body.add(lb);
        for (const by of [0.16, 0.34]) { const b = new THREE.Mesh(bandG, M.metal); b.position.y = by; b.position.z = -0.002; body.add(b); }
        const nk = new THREE.Mesh(neckG, chrome); nk.position.y = 0.53; body.add(nk);
        const hd = new THREE.Mesh(headG, chrome); hd.position.y = 0.57; body.add(hd);
        const lv1 = new THREE.Mesh(leverG, rubber); lv1.position.set(-0.04, 0.61, 0); lv1.rotation.z = -0.25; body.add(lv1);
        const lv2 = new THREE.Mesh(leverG, rubber); lv2.position.set(-0.04, 0.585, 0); lv2.rotation.z = -0.05; body.add(lv2);
        const gg = new THREE.Mesh(gaugeG, chrome); gg.position.set(-0.005, 0.575, 0.034); body.add(gg);
        const gf = new THREE.Mesh(faceG, label); gf.position.set(-0.005, 0.575, 0.0405); body.add(gf);
        body.add(new THREE.Mesh(hoseG, rubber));
        const hn = new THREE.Mesh(hornG, rubber); hn.position.set(0.095, 0.08, 0.05); body.add(hn);
        const sg = new THREE.Mesh(signG, sign); sg.position.set(0, 0.95, -0.03); e.add(sg);
        const ar = new THREE.Mesh(arrowG, bandM); ar.position.set(0, 0.95, -0.015); ar.scale.z = 0.15; e.add(ar);
        return e;
      },
      ring(wx, wz, dx, dy) {
        const r = new THREE.Group(); face(r, dx, dy, wx, wz, 1.7);
        const hk = new THREE.Mesh(hookG, M.metal); hk.position.set(0, 0.33, -0.02); r.add(hk);
        const t = new THREE.Mesh(torG, ringM); t.position.z = 0.05; r.add(t);
        for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; const w = new THREE.Mesh(wrapG, bandM); w.position.set(Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0.05); w.rotation.set(0, 0, a); r.add(w); }
        const rp = new THREE.Mesh(ropeG, ropeM); rp.position.z = 0.05; rp.scale.set(1, 0.97, 1); r.add(rp);
        return r;
      },
    };
  })();

  for (let f = 0; f < FLOORS; f++) {
    const g = new THREE.Group(); g.position.y = f * FH; scene.add(g); floors.push(g);
    // floor + ceiling
    const fgeo = new THREE.PlaneGeometry(W * C, H * C); fgeo.rotateX(-Math.PI / 2);
    const fuv = fgeo.attributes.uv; for (let i = 0; i < fuv.count; i++) fuv.setXY(i, fuv.getX(i) * W / 2, fuv.getY(i) * H / 2);
    const fl = new THREE.Mesh(fgeo, M.floor); fl.position.set(W * C / 2, 0, H * C / 2); fl.receiveShadow = true; g.add(fl);
    const cgeo = fgeo.clone(); cgeo.rotateX(Math.PI);
    const ce = new THREE.Mesh(cgeo, M.ceil); ce.position.set(W * C / 2, WALL_H, H * C / 2); g.add(ce);

    // walls (instanced) with a darker kick band
    const walls = [], vents = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ch = grid[f][y][x];
      if (ch === '#') walls.push([x, y]);
      if (ch === 'v') vents.push([x, y]);
    }
    const wm = new THREE.InstancedMesh(box, M.wall, walls.length);
    const wb = new THREE.InstancedMesh(box, M.wallLow, walls.length);
    const m4 = new THREE.Matrix4();
    walls.forEach(([x, y], i) => {
      m4.compose(new THREE.Vector3((x + 0.5) * C, WALL_H / 2 + 0.5, (y + 0.5) * C), new THREE.Quaternion(), new THREE.Vector3(C, WALL_H - 1, C)); wm.setMatrixAt(i, m4);
      m4.compose(new THREE.Vector3((x + 0.5) * C, 0.5, (y + 0.5) * C), new THREE.Quaternion(), new THREE.Vector3(C * 1.002, 1, C * 1.002)); wb.setMatrixAt(i, m4);
    });
    wm.castShadow = wm.receiveShadow = wb.receiveShadow = true;
    g.add(wm, wb);
    { // soften the wall blocks: a concave cove where wall meets floor, a rounded cornice under the ceiling,
      // and bullnosed steel corner guards (hazard-striped below, painted steel above) on every outside corner
      const solid = (xx, yy) => { const n = cell(f, xx, yy); return !n || n === '#' || n === 'v'; };
      const faces = [], corners = [], q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
      for (const [x, y] of walls) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!solid(x + dx, y + dy)) faces.push([(x + 0.5 + dx * 0.5) * C, (y + 0.5 + dy * 0.5) * C, Math.atan2(dx, dy)]);
        for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) if (!solid(x + sx, y) && !solid(x, y + sy) && !solid(x + sx, y + sy)) corners.push([(x + 0.5 + sx * 0.5) * C - sx * 0.06, (y + 0.5 + sy * 0.5) * C - sy * 0.06]);
      }
      const cv = new THREE.Shape(); cv.moveTo(0, 0); cv.lineTo(0.11, 0); cv.absarc(0.11, 0.11, 0.11, -Math.PI / 2, Math.PI, true); cv.lineTo(0, 0);
      const coveGeo = new THREE.ExtrudeGeometry(cv, { depth: C, bevelEnabled: false, curveSegments: 3 }); coveGeo.translate(0, 0, -C / 2); coveGeo.rotateY(Math.PI / 2);
      const cn = new THREE.Shape(); cn.moveTo(0, 0); cn.lineTo(0, -0.13); cn.absarc(0, 0, 0.13, -Math.PI / 2, 0, false); cn.lineTo(0, 0);
      const cornGeo = new THREE.ExtrudeGeometry(cn, { depth: C, bevelEnabled: false, curveSegments: 3 }); cornGeo.translate(0, 0, -C / 2); cornGeo.rotateY(Math.PI / 2);
      // after rotateY(+90) the profile's x points along -z; flip it so the profile points out of the face (+z of the face's yaw)
      coveGeo.rotateY(Math.PI); cornGeo.rotateY(Math.PI);
      const coveIM = new THREE.InstancedMesh(coveGeo, M.metal, Math.max(1, faces.length)), cornIM = new THREE.InstancedMesh(cornGeo, M.metal, Math.max(1, faces.length));
      faces.forEach(([px, pz, yaw], i) => {
        q.setFromAxisAngle(up, yaw);
        m4.compose(new THREE.Vector3(px, 0, pz), q, one); coveIM.setMatrixAt(i, m4);
        m4.compose(new THREE.Vector3(px, WALL_H + 0.001, pz), q, one); cornIM.setMatrixAt(i, m4);
      });
      coveIM.count = cornIM.count = faces.length; coveIM.receiveShadow = cornIM.receiveShadow = true;
      const lowH = 1.1, gLow = new THREE.CylinderGeometry(0.085, 0.085, lowH, 10, 1, true); gLow.translate(0, lowH / 2, 0);
      const gHigh = new THREE.CylinderGeometry(0.085, 0.085, WALL_H - lowH, 10, 1, true); gHigh.translate(0, lowH + (WALL_H - lowH) / 2, 0);
      const gLowIM = new THREE.InstancedMesh(gLow, M.hazard, Math.max(1, corners.length)), gHighIM = new THREE.InstancedMesh(gHigh, M.metal, Math.max(1, corners.length));
      corners.forEach(([px, pz], i) => { m4.makeTranslation(px, 0, pz); gLowIM.setMatrixAt(i, m4); gHighIM.setMatrixAt(i, m4); });
      gLowIM.count = gHighIM.count = corners.length; gLowIM.receiveShadow = gHighIM.receiveShadow = true;
      g.add(coveIM, cornIM, gLowIM, gHighIM);
      // break the long flat walls into bays: half-round steel pilasters where two wall blocks meet along a face,
      // and a rubbing rail along each face just above the kick band
      const seams = new Map(), rails = [];
      for (const [x, y] of walls) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (solid(x + dx, y + dy)) continue;
        const ax = dy, ay = dx, fx = (x + 0.5 + dx * 0.5) * C, fz = (y + 0.5 + dy * 0.5) * C; rails.push([fx + dx * 0.035, fz + dy * 0.035, Math.atan2(dx, dy)]);
        for (const sg of [-1, 1]) if (solid(x + ax * sg, y + ay * sg) && !solid(x + ax * sg + dx, y + ay * sg + dy)) { const px = fx + ax * sg * C / 2, pz = fz + ay * sg * C / 2; seams.set(px.toFixed(2) + ',' + pz.toFixed(2), [px, pz]); }
      }
      const pil = new THREE.CylinderGeometry(0.06, 0.06, WALL_H - 1.36, 10, 1, true); pil.translate(0, 1.13 + (WALL_H - 1.36) / 2, 0);
      const pilIM = new THREE.InstancedMesh(pil, M.metal, Math.max(1, seams.size)); let si = 0;
      for (const [px, pz] of seams.values()) { m4.makeTranslation(px, 0, pz); pilIM.setMatrixAt(si++, m4); }
      pilIM.count = seams.size;
      const railG = new THREE.CylinderGeometry(0.028, 0.028, C, 8); railG.rotateZ(Math.PI / 2);
      const railIM = new THREE.InstancedMesh(railG, M.metal, Math.max(1, rails.length));
      rails.forEach(([px, pz, yaw], i) => { q.setFromAxisAngle(up, yaw); m4.compose(new THREE.Vector3(px, 1.08, pz), q, one); railIM.setMatrixAt(i, m4); });
      railIM.count = rails.length; pilIM.receiveShadow = railIM.receiveShadow = true;
      g.add(pilIM, railIM);
      // overhead pipe runs: a large and a small pipe along every wall just under the ceiling, wrapping round outside
      // corners with elbows, held by hanger rods and clamp bands, with a flange every other bay
      const pipeCol = { dam: 0x55663a, ship: 0x7a2a1c, rig: 0x2c4a66 }[mapDef.id] || 0x55663a;
      const pM = [new THREE.MeshStandardMaterial({ color: pipeCol, roughness: 0.55, metalness: 0.35 }), M.metal];
      const PIPES = [[0.21, 0.075, WALL_H - 0.46], [0.38, 0.042, WALL_H - 0.36]];
      const segs = [[], []], elbows = [[], []], hangers = [], flanges = [], X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), basis = new THREE.Matrix4();
      for (const [x, y] of walls) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (solid(x + dx, y + dy)) continue;
        const ax = dy, ay = dx, fx = (x + 0.5 + dx * 0.5) * C, fz = (y + 0.5 + dy * 0.5) * C, yaw = Math.atan2(dx, dy);
        PIPES.forEach(([o, r, h], k) => {
          segs[k].push([fx + dx * o, h, fz + dy * o, yaw]);
          for (const sg of [-1, 1]) if (!solid(x + ax * sg, y + ay * sg)) elbows[k].push([fx + ax * sg * C / 2, h, fz + ay * sg * C / 2, dx, dy, ax * sg, ay * sg]);
        });
        hangers.push([fx + dx * 0.21, fz + dy * 0.21, yaw]);
        if ((x + y) % 2) flanges.push([fx + dx * 0.21 + ax * C * 0.25, WALL_H - 0.46, fz + dy * 0.21 + ay * C * 0.25, yaw]);
      }
      PIPES.forEach(([o, r], k) => {
        const sg = new THREE.CylinderGeometry(r, r, C, 8, 1, true); sg.rotateZ(Math.PI / 2);
        const im = new THREE.InstancedMesh(sg, pM[k], Math.max(1, segs[k].length));
        segs[k].forEach(([px, py, pz, yaw], i) => { q.setFromAxisAngle(up, yaw); m4.compose(new THREE.Vector3(px, py, pz), q, one); im.setMatrixAt(i, m4); }); im.count = segs[k].length;
        const eg = new THREE.TorusGeometry(o, r, 6, 6, Math.PI / 2), em = new THREE.InstancedMesh(eg, pM[k], Math.max(1, elbows[k].length));
        elbows[k].forEach(([px, py, pz, nx, nz, sx, sz], i) => { X.set(nx, 0, nz); Y.set(sx, 0, sz); Z.crossVectors(X, Y); basis.makeBasis(X, Y, Z).setPosition(px, py, pz); em.setMatrixAt(i, basis); }); em.count = elbows[k].length;
        g.add(im, em);
      });
      const rodG = new THREE.CylinderGeometry(0.012, 0.012, 0.39, 6); rodG.translate(0, WALL_H - 0.195, 0);
      const bandG = new THREE.TorusGeometry(0.081, 0.009, 4, 8); bandG.rotateY(Math.PI / 2); bandG.translate(0, WALL_H - 0.46, 0);
      const rodIM = new THREE.InstancedMesh(rodG, M.dark, Math.max(1, hangers.length)), bandIM = new THREE.InstancedMesh(bandG, M.dark, Math.max(1, hangers.length));
      hangers.forEach(([px, pz, yaw], i) => { q.setFromAxisAngle(up, yaw); m4.compose(new THREE.Vector3(px, 0, pz), q, one); rodIM.setMatrixAt(i, m4); bandIM.setMatrixAt(i, m4); }); rodIM.count = bandIM.count = hangers.length;
      const flG = new THREE.CylinderGeometry(0.115, 0.115, 0.04, 10); flG.rotateZ(Math.PI / 2);
      const flIM = new THREE.InstancedMesh(flG, pM[0], Math.max(1, flanges.length));
      flanges.forEach(([px, py, pz, yaw], i) => { q.setFromAxisAngle(up, yaw); m4.compose(new THREE.Vector3(px, py, pz), q, one); flIM.setMatrixAt(i, m4); }); flIM.count = flanges.length;
      g.add(rodIM, bandIM, flIM);
    }
    { // grime on the wall faces that look into open cells
      const gr = rng(500 + f * 17), base = [], streak = [], q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
      for (const [x, y] of walls) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = cell(f, x + dx, y + dy); if (!n || n === '#' || n === 'v') continue;
        const px = (x + 0.5 + dx * 0.5) * C + dx * 0.012, pz = (y + 0.5 + dy * 0.5) * C + dy * 0.012, yaw = Math.atan2(dx, dy), along = (gr() - 0.5) * C * 0.5;
        const ax = dy !== 0 ? along : 0, az = dx !== 0 ? along : 0;
        if (gr() < 0.4) { const w2 = C * (0.5 + gr() * 0.5), h2 = 1.2 + gr() * 0.9; base.push([px + ax, h2 / 2, pz + az, yaw, w2, h2]); }
        if (gr() < 0.3) { const w2 = 0.5 + gr() * 0.8, h2 = 1.4 + gr() * 1.4; streak.push([px + ax * 0.6, WALL_H - 0.04 - h2 / 2, pz + az * 0.6, yaw, w2, h2]); }
      }
      for (const [list, mat] of [[base, grimeBaseMat], [streak, grimeStreakMat]]) {
        if (!list.length) continue;
        const im = new THREE.InstancedMesh(grimePlane, mat, list.length); im.renderOrder = 1;
        list.forEach(([x, y, z, yaw, w2, h2], i) => { q.setFromAxisAngle(up, yaw); m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(w2, h2, 1)); im.setMatrixAt(i, m4); });
        im.receiveShadow = true; g.add(im);
      }
    }
    // vents: wall above, a rounded sheet-metal duct inside, hinged louvred grilles at the openings
    vents.forEach(([x, y]) => {
      const cx = (x + 0.5) * C, cz = (y + 0.5) * C;
      const top = new THREE.Mesh(box, M.wall); top.scale.set(C, WALL_H - 1.15, C); top.position.set(cx, 1.15 + (WALL_H - 1.15) / 2, cz); g.add(top);
      const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => cell(f, x + dx, y + dy));
      const openX = nb[0] !== '#' || nb[1] !== '#', openZ = nb[2] !== '#' || nb[3] !== '#';
      if (openX && openZ) { // junction: floor and ceiling plates only
        const pl = new THREE.Mesh(ductFlat, M.duct); pl.rotation.x = -Math.PI / 2; pl.position.set(cx, 0.06, cz); g.add(pl);
        const cl = new THREE.Mesh(ductFlat, M.duct); cl.rotation.x = Math.PI / 2; cl.position.set(cx, 1.1, cz); g.add(cl);
      } else {
        const tube = new THREE.Mesh(ductTube, M.duct); tube.position.set(cx, 0.58, cz); if (openX) { tube.rotation.y = Math.PI / 2; tube.position.x -= C / 2; } else tube.position.z -= C / 2; g.add(tube);
        for (const k of [-0.5, 0, 0.5]) { const ring = new THREE.Mesh(ductRing, M.metal); ring.position.set(cx + (openX ? k * C : 0), 0.58, cz + (openX ? 0 : k * C)); if (openX) ring.rotation.y = Math.PI / 2; ring.position[openX ? 'x' : 'z'] -= 0.03; g.add(ring); }
      }
      const lamp = new THREE.Mesh(G2.lampGeo, new THREE.MeshBasicMaterial({ color: 0x5a2a0c })); lamp.position.set(cx, 1.09, cz); g.add(lamp);
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy], i) => {
        const n = nb[i]; if (n === '#' || n === 'v') return;
        const hinge = new THREE.Group(); hinge.position.set(cx + dx * 0.5 * C, 1.08, cz + dy * 0.5 * C); hinge.rotation.y = dx ? Math.PI / 2 : 0; g.add(hinge);
        const flap = new THREE.Group(); hinge.add(flap);
        const fr = new THREE.Mesh(grilleFrame, M.metal); fr.position.y = -0.5; flap.add(fr);
        for (let k = 0; k < 7; k++) { const s = new THREE.Mesh(louvre, M.grate); s.position.set(0, -0.12 - k * 0.13, 0); s.rotation.x = 0.6; flap.add(s); }
        mergeStatic(flap); grilles.push({ f, x: hinge.position.x, z: hinge.position.z, flap, open: 0, sign: (dx || dy) });
        flap.userData.vent = true;
      });
    });

    // per-zone ceiling fixtures + emergency strips
    const fixtures = Array.from({ length: 4 }, () => []);
    const cellsByZone = Array.from({ length: 4 }, () => []);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ch = grid[f][y][x];
      if (ch === '#' || ch === 'v') continue;
      cellsByZone[zoneOf(x, y)].push([x, y]);
      if (ch !== 'T' && (x % 3 === 1) && (y % 3 === 1)) fixtures[zoneOf(x, y)].push([x, y]);
    }
    for (let q = 0; q < 4; q++) {
      const z = f * 4 + q, list = fixtures[q];
      const fm = new THREE.InstancedMesh(fixGeo, zoneMats[z], Math.max(1, list.length));
      const hous = new THREE.InstancedMesh(fixHousing, M.metal, Math.max(1, list.length));
      const shafts = new THREE.InstancedMesh(shaftGeo, shaftMat(z), Math.max(1, list.length)); shafts.renderOrder = 4; shafts.frustumCulled = false;
      list.forEach(([x, y], i) => {
        m4.compose(new THREE.Vector3((x + 0.5) * C, WALL_H - 0.075, (y + 0.5) * C), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)); fm.setMatrixAt(i, m4);
        m4.compose(new THREE.Vector3((x + 0.5) * C, WALL_H - 0.03, (y + 0.5) * C), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)); hous.setMatrixAt(i, m4);
        m4.compose(new THREE.Vector3((x + 0.5) * C, WALL_H / 2 - 0.05, (y + 0.5) * C), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1)); shafts.setMatrixAt(i, m4);
      });
      fm.count = hous.count = shafts.count = list.length; g.add(fm, hous, shafts);
      for (let i = 0; i < Math.max(1, list.length); i++) fm.setColorAt(i, new THREE.Color(1, 1, 1)); fixMeshes[z] = fm; zoneWarm[z] = { prev: 'on', w0: -99, c0: -99 };
      if (list.length) {
        const hp = new Float32Array(list.length * 3); list.forEach(([x, y], i) => { hp[i * 3] = (x + 0.5) * C; hp[i * 3 + 1] = WALL_H - 0.2; hp[i * 3 + 2] = (y + 0.5) * C; });
        const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.BufferAttribute(hp, 3));
        const hm = new THREE.PointsMaterial({ map: haloTex, size: 2.4, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffe9c0, opacity: 0.55 });
        const halo = new THREE.Points(hg, hm); g.add(halo); haloMats[z] = hm;
      }
      fixtureList[z] = list.map(([x, y]) => ({ x: (x + 0.5) * C, y: f * FH + WALL_H - 0.1, z: (y + 0.5) * C }));
      // emergency lamps on walls next to fixtures
      const em = new THREE.InstancedMesh(box, emerMats[z], Math.max(1, list.length));
      list.forEach(([x, y], i) => { m4.compose(new THREE.Vector3((x + 0.5) * C + 0.9, WALL_H - 0.12, (y + 0.5) * C), new THREE.Quaternion(), new THREE.Vector3(0.25, 0.14, 0.25)); em.setMatrixAt(i, m4); });
      em.count = list.length; g.add(em);
      const cz = cellsByZone[q]; let sx = 0, sy = 0; cz.forEach(([x, y]) => { sx += x; sy += y; });
      zoneCenters[z] = { x: (sx / cz.length + 0.5) * C, z: (sy / cz.length + 0.5) * C };
      // painted zone label on the floor
      const t = textTexture([FLOOR_NAMES[f].toUpperCase(), ['NORTH-WEST', 'NORTH-EAST', 'SOUTH-WEST', 'SOUTH-EAST'][q]]);
      if (t) {
        const pl = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.5), new THREE.MeshLambertMaterial({ map: t, transparent: true, depthWrite: false }));
        pl.rotation.x = -Math.PI / 2; pl.position.set(zoneCenters[z].x, 0.02, zoneCenters[z].z);
        // nudge onto an open cell
        const cx = Math.floor(pl.position.x / C), cy = Math.floor(pl.position.z / C);
        if (cell(f, cx, cy) !== '.') { const alt = cz.find(([x, y]) => grid[f][y][x] === '.' && cell(f, x + 1, y) === '.' && cell(f, x - 1, y) === '.'); if (alt) pl.position.set((alt[0] + 0.5) * C, 0.02, (alt[1] + 0.5) * C); }
        g.add(pl);
      }
    }

    // maintenance ladders: steel rails and rungs up through a ceiling hatch
    for (const L of ladders) {
      const lg = new THREE.Group(); lg.position.set((L.x + 0.5 + L.wx * 0.5) * C - L.wx * 0.2, 0, (L.y + 0.5 + L.wy * 0.5) * C - L.wy * 0.2); lg.rotation.y = Math.atan2(L.wx, L.wy); g.add(lg);
      const top = f < FLOORS - 1 ? FH + 1.0 : WALL_H - 0.05, ladM = M.hazard;
      for (const sd of [-1, 1]) { const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, top, 10), ladM); rail.position.set(sd * 0.25, top / 2, 0); lg.add(rail); }
      for (let yy = 0.3; yy < top - 0.1; yy += 0.3) { const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.5, 8), M.metal); rung.rotation.z = Math.PI / 2; rung.position.set(0, yy, 0); lg.add(rung); }
      for (const yy of [0.6, 2.2]) for (const sd of [-1, 1]) { const br = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.2, 6), M.metal); br.rotation.x = Math.PI / 2; br.position.set(sd * 0.25, yy, 0.1); lg.add(br); }
      if (f < FLOORS - 1) { const hatch = new THREE.Mesh(new THREE.CircleGeometry(0.55, 24), new THREE.MeshBasicMaterial({ color: 0x020203 })); hatch.rotation.x = Math.PI / 2; hatch.position.set(0, WALL_H - 0.02, -0.25); lg.add(hatch); const rim = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.04, 8, 28), M.hazard); rim.rotation.x = Math.PI / 2; rim.position.copy(hatch.position); lg.add(rim); }
      if (f > 0) { const hole = new THREE.Mesh(new THREE.CircleGeometry(0.55, 24), new THREE.MeshBasicMaterial({ color: 0x020203 })); hole.rotation.x = -Math.PI / 2; hole.position.set(0, 0.016, -0.25); lg.add(hole); const rim = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.045, 8, 28), M.hazard); rim.rotation.x = Math.PI / 2; rim.position.set(0, 0.03, -0.25); lg.add(rim); }
      lg.traverse(o => { if (o.isMesh) o.castShadow = !!quality.shadows; }); mergeStatic(lg);
    }
    // turbines, crates, stairs, elevator, speakers, breakers
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ch = grid[f][y][x], cx = (x + 0.5) * C, cz = (y + 0.5) * C;
      if (ch === 'T' && cell(f, x - 1, y) !== 'T' && cell(f, x, y - 1) !== 'T') {
        const tg = new THREE.Group(); tg.position.set((x + 1) * C, 0, (y + 1) * C); tg.userData.machine = true;
        const V = (pts) => pts.map(p => new THREE.Vector2(p[0], p[1]));
        const paint = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.4, metalness: 0.35 });
        const steelM = new THREE.MeshStandardMaterial({ color: 0x5d666e, roughness: 0.35, metalness: 0.8 });
        const glowM = new THREE.MeshStandardMaterial({ color: 0x223040, emissive: 0x3aa0ff, emissiveIntensity: 0.0, roughness: 0.3 });
        tg.userData.glow = glowM;
        const railRing = (r, h) => { const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.03, 8, 48), M.hazard); ring.rotation.x = Math.PI / 2; ring.position.y = h; tg.add(ring); for (let k = 0; k < 10; k++) { const a2 = k / 10 * Math.PI * 2, post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, h, 8), M.metal); post.position.set(Math.cos(a2) * r, h / 2, Math.sin(a2) * r); tg.add(post); } };
        if (mapDef.id === 'rig' && f === 2) { // drill derrick: tubular legs and braces, rotary table, kelly
          const leg = (x0, z0, x1, z1, y0, y1, r) => { const v = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0), L = v.length(); const m2 = new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, 10), paint); m2.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); m2.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize()); tg.add(m2); };
          const cn = [[-2, -2], [2, -2], [2, 2], [-2, 2]];
          cn.forEach(([sx, sz]) => leg(sx, sz, sx * 0.8, sz * 0.8, 0, WALL_H, 0.12));
          for (const h of [0.9, 2.1, 3.3]) cn.forEach(([sx, sz], i) => { const [tx, tz] = cn[(i + 1) % 4], k = 1 - h / WALL_H * 0.2; leg(sx * k, sz * k, tx * k, tz * k, h, h, 0.06); });
          cn.forEach(([sx, sz], i) => { const [tx, tz] = cn[(i + 1) % 4]; leg(sx, sz, tx * 0.9, tz * 0.9, 0.2, 2.0, 0.045); });
          const table = new THREE.Mesh(new THREE.LatheGeometry(V([[0, 0], [1.3, 0], [1.32, 0.12], [1.2, 0.4], [0.5, 0.5], [0.3, 0.5], [0, 0.5]]), 32), M.turbineBand); tg.add(table);
          const kelly = new THREE.Group(); kelly.position.y = 0.5; tg.add(kelly);
          const bush = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.18, 6), steelM); bush.position.y = 0.09; kelly.add(bush);
          const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, WALL_H, 6), steelM); pipe.position.y = WALL_H / 2; kelly.add(pipe);
          for (let k = 0; k < 4; k++) { const tong = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.5, 4, 8), paint); const a2 = k / 4 * Math.PI * 2; tong.position.set(Math.cos(a2) * 0.7, 0.1, Math.sin(a2) * 0.7); tong.rotation.z = Math.PI / 2; tong.rotation.y = -a2; kelly.add(tong); }
          tg.userData.spin = kelly; tg.userData.rate = 1.8; railRing(2.45, 1.0);
        } else if (mapDef.id === 'rig') { // pressure vessel with domed head, banding, walk ring and a valve wheel
          const tank = new THREE.Mesh(new THREE.LatheGeometry(V([[0, 0], [2.0, 0], [2.05, 0.15], [2.05, 2.6], [1.9, 3.0], [1.5, 3.3], [0.8, 3.45], [0, 3.5]]), 36), new THREE.MeshStandardMaterial({ color: 0x8c9196, roughness: 0.5, metalness: 0.55, normalMap: tex.nPanel, normalScale: new THREE.Vector2(0.4, 0.4) })); tg.add(tank);
          for (const h of [0.5, 1.4, 2.3]) { const bd = new THREE.Mesh(new THREE.TorusGeometry(2.07, 0.05, 8, 48), h === 1.4 ? new THREE.MeshStandardMaterial({ color: 0xa8321f, roughness: 0.6 }) : steelM); bd.rotation.x = Math.PI / 2; bd.position.y = h; tg.add(bd); }
          const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.6, 14), steelM); nozzle.rotation.x = Math.PI / 2; nozzle.position.set(0, 1.2, 2.25); tg.add(nozzle);
          const wheel = new THREE.Group(); wheel.position.set(0, 1.2, 2.58); tg.add(wheel);
          const rim = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.035, 8, 24), paint); wheel.add(rim);
          for (let k = 0; k < 3; k++) { const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.62, 6), paint); sp.rotation.z = k / 3 * Math.PI; wheel.add(sp); }
          const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.06, 20), steelM); gauge.rotation.x = Math.PI / 2; gauge.position.set(0.7, 1.9, 2.0); gauge.rotation.y = 0.3; tg.add(gauge);
          const face = new THREE.Mesh(new THREE.CircleGeometry(0.13, 20), glowM); face.position.set(0.72, 1.9, 2.04); face.rotation.y = 0.3; tg.add(face);
          const pump = new THREE.Group(); pump.position.set(0, 3.5, 0); tg.add(pump);
          const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.5, 16), M.turbineBand); pump.add(motor);
          for (let k = 0; k < 4; k++) { const blade = new THREE.Mesh(rbGeo(0.9, 0.02, 0.16, 0.008), steelM); blade.position.y = 0.3; blade.rotation.y = k / 4 * Math.PI; blade.rotation.x = 0.3; pump.add(blade); }
          tg.userData.spin = pump; tg.userData.rate = 6; tg.userData.wheel = wheel;
        } else if (mapDef.id === 'ship') { // main engine block: six cylinder heads, rocker covers, flywheel
          const block = new THREE.Mesh(new THREE.ExtrudeGeometry(roundRect(3.6, 2.2, 0.25), { depth: 2.4, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 2 }), new THREE.MeshStandardMaterial({ color: 0x3f5f4a, roughness: 0.5, metalness: 0.45 }));
          block.position.set(0, 1.15, -1.2); tg.add(block);
          for (let k = 0; k < 6; k++) {
            const zz = -0.9 + k * 0.36, head = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.5, 14), steelM); head.position.set(-0.6, 2.55, zz); tg.add(head);
            const cover = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.2, 4, 10), paint); cover.rotation.x = Math.PI / 2; cover.position.set(0.3, 2.42, zz); tg.add(cover);
            const pipe = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.05, 8, 16, Math.PI), steelM); pipe.position.set(-0.25, 2.8, zz); pipe.rotation.y = Math.PI / 2; tg.add(pipe);
          }
          const fly = new THREE.Group(); fly.position.set(0, 1.25, 1.45); tg.add(fly);
          const fw = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.22, 32), steelM); fw.rotation.x = Math.PI / 2; fly.add(fw);
          for (let k = 0; k < 6; k++) { const hole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.24, 12), M.dark); hole.rotation.x = Math.PI / 2; const a2 = k / 6 * Math.PI * 2; hole.position.set(Math.cos(a2) * 0.6, Math.sin(a2) * 0.6, 0); fly.add(hole); }
          const mark = new THREE.Mesh(rbGeo(0.08, 0.3, 0.25, 0.02), M.hazard); mark.position.set(0, 0.82, 0); fly.add(mark);
          const win = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.18), glowM); win.position.set(1.86, 1.6, 0); win.rotation.y = Math.PI / 2; tg.add(win);
          tg.userData.spin = fly; tg.userData.axis = 'z'; tg.userData.rate = 5; railRing(2.5, 1.0);
        } else { // dam generator: ribbed stator housing, exciter with spokes, inspection port, walk ring
          const body = new THREE.Mesh(new THREE.LatheGeometry(V([[0, 0], [2.55, 0], [2.6, 0.12], [2.45, 0.55], [2.25, 0.6], [2.28, 2.6], [2.05, 2.9], [1.3, 3.05], [1.2, 3.2], [0, 3.2]]), 48), M.turbine); tg.add(body);
          for (let k = 0; k < 24; k++) { const fin = new THREE.Mesh(rbGeo(0.06, 1.8, 0.14, 0.022), M.turbineBand); const a2 = k / 24 * Math.PI * 2; fin.position.set(Math.cos(a2) * 2.32, 1.6, Math.sin(a2) * 2.32); fin.rotation.y = -a2; tg.add(fin); }
          const stripe = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 0.22, 48, 1, true), M.hazard); stripe.position.y = 0.38; tg.add(stripe);
          const ex = new THREE.Group(); ex.position.y = 3.2; tg.add(ex);
          const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.3, 24), steelM); hub.position.y = 0.15; ex.add(hub);
          for (let k = 0; k < 6; k++) { const sp = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.8, 4, 8), M.turbineBand); sp.rotation.z = Math.PI / 2; sp.rotation.y = k / 6 * Math.PI * 2; sp.position.y = 0.2; sp.translateX(0.6); ex.add(sp); }
          const portF = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.06, 8, 24), steelM); portF.position.set(0, 1.5, 2.3); tg.add(portF);
          const port = new THREE.Mesh(new THREE.CircleGeometry(0.27, 24), glowM); port.position.set(0, 1.5, 2.29); tg.add(port);
          tg.userData.spin = ex; tg.userData.rate = 2.2; railRing(2.95, 1.0);
        }
        tg.traverse(o => { if (o.isMesh) { o.castShadow = !!quality.shadows; o.receiveShadow = true; } });
        g.add(tg); mergeStatic(tg, [tg.userData.spin, tg.userData.wheel].filter(Boolean));
      }
      if (ch === 'K') {
        const cols = [0x8a3324, 0x1f5f8b, 0x2f6b3a, 0xb0761d, 0x6d6f73];
        const kc = cols[(x * 3 + y * 7 + f) % cols.length], kM = new THREE.MeshStandardMaterial({ map: tex.container, normalMap: tex.nCorr, color: kc, roughness: 0.55, metalness: 0.35 });
        const kg = new THREE.Group(); kg.position.set(cx, 0, cz); g.add(kg);
        const k = new THREE.Mesh(rbGeo(C * 0.94, 2.78, C * 0.94, 0.05, 2), kM); k.position.y = 1.45; kg.add(k);
        // steel frame: corner posts, top and bottom rails, cast corner fittings with their oval holes
        const frM = new THREE.MeshStandardMaterial({ color: new THREE.Color(kc).multiplyScalar(0.7), roughness: 0.6, metalness: 0.45 });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const post = new THREE.Mesh(rbGeo(0.16, 2.66, 0.16, 0.035), frM); post.position.set(sx * C * 0.47, 1.45, sz * C * 0.47); kg.add(post);
          for (const yy of [0.1, 2.8]) { const cf = new THREE.Mesh(rbGeo(0.2, 0.17, 0.2, 0.03), M.dark); cf.position.set(sx * C * 0.47, yy, sz * C * 0.47); kg.add(cf); }
        }
        for (const yy of [0.12, 2.78]) for (const ax of [0, 1]) for (const sd of [-1, 1]) { const rl = new THREE.Mesh(rbGeo(ax ? 0.12 : C * 0.86, 0.14, ax ? C * 0.86 : 0.12, 0.03), frM); rl.position.set(ax ? sd * C * 0.47 : 0, yy, ax ? 0 : sd * C * 0.47); kg.add(rl); }
        // cargo doors on one end: locking bars with cam keepers and handles
        const fz = ((x + y) % 2 ? 1 : -1) * (C * 0.47 + 0.035);
        for (const bx of [-0.95, -0.55, 0.55, 0.95]) {
          const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.4, 8), M.metal); bar.position.set(bx, 1.45, fz); kg.add(bar);
          for (const yy of [0.32, 2.58]) { const kp = new THREE.Mesh(rbGeo(0.09, 0.07, 0.06, 0.02), M.metal); kp.position.set(bx, yy, fz); kg.add(kp); }
          const hd = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.2, 3, 6), M.metal); hd.rotation.z = Math.PI / 2; hd.position.set(bx + 0.11, 1.1, fz + Math.sign(fz) * 0.03); kg.add(hd);
        }
        const seam = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 2.6, 6), M.dark); seam.position.set(0, 1.45, fz); kg.add(seam);
        kg.traverse(o => { if (o.isMesh) { o.castShadow = !!quality.shadows; o.receiveShadow = true; } }); mergeStatic(kg);
      }
      if (ch === 'c') {
        // timber crates: a soft-edged body with framing battens and a cross brace on every side
        const crate = (w, h, px, py, pz, ry) => {
          const cg = new THREE.Group(); cg.position.set(px, py, pz); cg.rotation.y = ry; g.add(cg);
          cg.add(new THREE.Mesh(rbGeo(w - 0.06, h - 0.06, w - 0.06, 0.03, 2), M.crate));
          const bt = 0.07, bd = 0.035;
          for (const [ax, sd] of [[0, 1], [0, -1], [1, 1], [1, -1]]) {
            const face = new THREE.Group(); face.rotation.y = ax ? sd * Math.PI / 2 : (sd > 0 ? 0 : Math.PI); cg.add(face);
            const fz = w / 2 - bd / 2;
            for (const yy of [-1, 1]) { const b = new THREE.Mesh(rbGeo(w, bt, bd, 0.012), M.crate); b.position.set(0, yy * (h / 2 - bt / 2), fz); face.add(b); }
            for (const xx of [-1, 1]) { const b = new THREE.Mesh(rbGeo(bt, h - bt * 2, bd, 0.012), M.crate); b.position.set(xx * (w / 2 - bt / 2), 0, fz); face.add(b); }
            const dl = Math.hypot(w - bt * 2, h - bt * 2), br = new THREE.Mesh(rbGeo(bt * 0.9, dl - 0.02, bd * 0.8, 0.012), M.crate); br.position.set(0, 0, fz - 0.004); br.rotation.z = Math.atan2(w - bt * 2, h - bt * 2) * ((ax + (sd > 0 ? 1 : 0)) % 2 ? 1 : -1); face.add(br);
          }
          const lid = new THREE.Mesh(rbGeo(w * 0.96, bd, w * 0.96, 0.015), M.crate); lid.position.y = h / 2 - bd / 2 + 0.01; cg.add(lid);
          cg.traverse(o => { if (o.isMesh) { o.castShadow = !!quality.shadows; o.receiveShadow = true; } }); mergeStatic(cg);
        };
        crate(1.9, 1.35, cx, 0.675, cz, (x * 7 + y * 3) % 5 * 0.06);
        if ((x + y) % 2) crate(1.2, 0.8, cx + 0.1, 1.75, cz - 0.1, 0.4);
      }
      if (ch === 'S') {
        // pick the wall the flight climbs toward
        let dx = 0, dz = -1;
        for (const [ax, az] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) if (cell(f, x + ax, y + az) === '#') { dx = ax; dz = az; break; }
        const sg = new THREE.Group(); sg.position.set(cx, 0, cz); sg.rotation.y = Math.atan2(-dx, -dz); g.add(sg); // local -z = toward the wall
        const goesUp = f < FLOORS - 1, goesDown = f > 0, steps = 9, depth = (C * 0.95) / steps, rise = WALL_H / steps;
        if (goesUp) {
          const stringer = new THREE.Shape(); stringer.moveTo(-C * 0.47, 0); stringer.lineTo(C * 0.47, 0); stringer.lineTo(-C * 0.47, WALL_H); stringer.lineTo(-C * 0.47, 0);
          for (let k = 0; k < steps; k++) {
            const tread = new THREE.Mesh(rbGeo(C * 0.62, 0.06, depth * 1.05, 0.02), M.floor); tread.position.set(0.05, rise * (k + 1) - 0.03, C * 0.47 - depth * (k + 0.5)); tread.castShadow = tread.receiveShadow = true; sg.add(tread);
            const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, C * 0.62, 8), M.hazard); nose.rotation.z = Math.PI / 2; nose.position.set(0.05, rise * (k + 1) - 0.01, C * 0.47 - depth * k - 0.02); sg.add(nose);
          }
          for (const sd of [-1, 1]) {
            const side = new THREE.Mesh(chanGeo(Math.hypot(C * 0.95, WALL_H)), M.metal); side.scale.x = -sd; side.position.set(0.05 + sd * C * 0.32, WALL_H / 2 - 0.05, 0); side.rotation.x = Math.atan2(WALL_H, C * 0.95); sg.add(side);
            const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, Math.hypot(C * 0.95, WALL_H), 10), M.hazard); rail.position.set(0.05 + sd * C * 0.33, WALL_H / 2 + 0.95, 0); rail.rotation.x = Math.PI / 2 - Math.atan2(WALL_H, C * 0.95); sg.add(rail);
            for (let k = 0; k <= 3; k++) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.95, 8), M.metal); const zz = C * 0.47 - k * C * 0.95 / 3; post.position.set(0.05 + sd * C * 0.33, (C * 0.47 - zz) / (C * 0.95) * WALL_H + 0.47, zz); sg.add(post); }
          }
        }
        if (goesDown) { // stairwell opening for the flight below
          const hole = new THREE.Mesh(new THREE.PlaneGeometry(C * 0.3, C * 0.9), new THREE.MeshBasicMaterial({ color: 0x020304 })); hole.rotation.x = -Math.PI / 2; hole.position.set(-C * 0.32, 0.02, 0); sg.add(hole);
          for (let k = 0; k < 3; k++) { const st = new THREE.Mesh(rbGeo(C * 0.28, 0.04, 0.25, 0.015), M.metal); st.position.set(-C * 0.32, -0.02 - k * 0.12, C * 0.3 - k * 0.27); sg.add(st); }
          const gr = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, C * 0.9, 10), M.hazard); gr.rotation.x = Math.PI / 2; gr.position.set(-C * 0.15, 1.0, 0); sg.add(gr);
          for (const zz of [-C * 0.44, 0, C * 0.44]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1, 8), M.metal); post.position.set(-C * 0.15, 0.5, zz); sg.add(post); }
        }
        const sign = textTexture(['STAIRS', !goesDown ? 'UP' : !goesUp ? 'DOWN' : 'UP · DOWN'], 256, 128, '#f2f2f2');
        if (sign) { const s2 = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.5), new THREE.MeshBasicMaterial({ map: sign, transparent: true })); s2.position.set(C * 0.45, 2.4, C * 0.2); s2.rotation.y = -Math.PI / 2; sg.add(s2); }
        const mark = new THREE.Mesh(new THREE.PlaneGeometry(C * 0.9, C * 0.9), new THREE.MeshBasicMaterial({ color: 0x1f8f4a, transparent: true, opacity: 0.18 })); mark.rotation.x = -Math.PI / 2; mark.position.set(cx, 0.015, cz); g.add(mark);
      }
      if (ch === 'E') {
        let dx = 0, dz = 1;
        for (const [ax, az] of [[0, 1], [0, -1], [-1, 0], [1, 0]]) if (cell(f, x + ax, y + az) === '#') { dx = ax; dz = az; break; }
        const eg = new THREE.Group(); eg.position.set(cx, 0, cz); eg.rotation.y = Math.atan2(-dx, -dz); g.add(eg); // local -z = into the shaft
        const fsh = roundRect(C * 0.98, WALL_H - 0.2, 0.05); { const hp = new THREE.Path(), hw = C * 0.4, hb = -(WALL_H - 0.2) / 2 + 0.02, ht = hb + 2.62; hp.moveTo(-hw, hb); hp.lineTo(-hw, ht); hp.lineTo(hw, ht); hp.lineTo(hw, hb); hp.lineTo(-hw, hb); fsh.holes.push(hp); }
        const frame = new THREE.Mesh(new THREE.ExtrudeGeometry(fsh, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2 }), M.elev);
        frame.position.set(0, (WALL_H - 0.2) / 2, -C * 0.5 + 0.02); eg.add(frame);
        const carIn = new THREE.Mesh(new THREE.PlaneGeometry(C * 0.8, 0.9), new THREE.MeshBasicMaterial({ color: 0xfff1d0 })); carIn.rotation.x = Math.PI / 2; carIn.position.set(0, 2.6, -C * 0.5 + 0.06); eg.add(carIn);
        const car = new THREE.Mesh(new THREE.PlaneGeometry(C * 0.8, 2.6), new THREE.MeshStandardMaterial({ color: 0xb59a6a, roughness: 0.4, metalness: 0.4, emissive: 0x2a2010 })); car.position.set(0, 1.3, -C * 0.5 + 0.025); eg.add(car); // car interior sits behind the closed leaves
        const carRail = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, C * 0.7, 8), M.elev); carRail.rotation.z = Math.PI / 2; carRail.position.set(0, 1.0, -C * 0.5 + 0.05); eg.add(carRail);
        const doors2 = [];
        for (const sd of [-1, 1]) { // each leaf: brushed panel, kick plate, rubber safety edge, wired vision slot, stiffener ribs
          const d = new THREE.Group(); d.position.set(sd * C * 0.2, 1.3, -C * 0.5 + 0.1); eg.add(d); doors2.push({ m: d, sd });
          d.add(new THREE.Mesh(elevKit.leaf, elevKit.brushed));
          const kp = new THREE.Mesh(elevKit.kick, M.elev); kp.position.set(0, -1.12, 0.028); d.add(kp);
          const ed = new THREE.Mesh(elevKit.edge, elevKit.rubber); ed.position.set(-sd * (C * 0.2 - 0.012), 0, 0.012); d.add(ed);
          const vf = new THREE.Mesh(elevKit.slotFrame, M.elev); vf.position.set(-sd * 0.22, 0.55, 0.028); d.add(vf);
          const vg = new THREE.Mesh(elevKit.slotGlass, elevKit.glass); vg.position.set(-sd * 0.22, 0.55, 0.03); d.add(vg);
          for (const ry of [-0.55, 0.05]) { const rb = new THREE.Mesh(elevKit.rib, M.elev); rb.position.set(0, ry, 0.028); d.add(rb); }
          mergeStatic(d);
        }
        const sill = new THREE.Mesh(elevKit.sill, M.metal); sill.position.set(0, 0.012, -C * 0.5 + 0.17); eg.add(sill);
        for (let k = -2; k <= 2; k++) { const gr = new THREE.Mesh(elevKit.groove, M.dark); gr.position.set(0, 0.026, -C * 0.5 + 0.17 + k * 0.022); eg.add(gr); }
        const hood = new THREE.Mesh(elevKit.hood, M.dark); hood.position.set(0, 2.95, -C * 0.5 + 0.18); eg.add(hood);
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 8), indicatorMats[f * 4 + zoneOf(x, y)]); lamp.position.set(0, 2.95, -C * 0.5 + 0.2); lamp.userData.elevLamp = true; eg.add(lamp);
        for (const ax of [-0.28, 0.28]) { const ar = new THREE.Mesh(elevKit.arrow, elevKit.arrowM); ar.position.set(ax, 2.95, -C * 0.5 + 0.215); if (ax > 0) ar.rotation.z = Math.PI; eg.add(ar); }
        const panel = new THREE.Mesh(elevKit.plate, elevKit.brushed); panel.position.set(C * 0.47, 1.3, -C * 0.5 + 0.22); eg.add(panel);
        for (const [sx2, sy2] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const sc2 = new THREE.Mesh(elevKit.screw, M.metal); sc2.position.set(C * 0.47 + sx2 * 0.065, 1.3 + sy2 * 0.18, -C * 0.5 + 0.236); eg.add(sc2); }
        const disp = new THREE.Mesh(elevKit.disp, elevKit.dispM); disp.position.set(C * 0.47, 1.47, -C * 0.5 + 0.237); eg.add(disp);
        const key = new THREE.Mesh(elevKit.bezel, M.dark); key.position.set(C * 0.47, 1.11, -C * 0.5 + 0.236); key.scale.setScalar(0.6); eg.add(key);
        for (const by of [1.36, 1.22]) {
          const bz = new THREE.Mesh(elevKit.bezel, elevKit.chrome); bz.position.set(C * 0.47, by, -C * 0.5 + 0.236); eg.add(bz);
          const bt = new THREE.Mesh(elevKit.button, elevKit.btnM); bt.position.set(C * 0.47, by, -C * 0.5 + 0.244); eg.add(bt);
          const ba = new THREE.Mesh(elevKit.arrow, elevKit.btnArrow); ba.scale.setScalar(0.35); ba.rotation.z = by > 1.3 ? -Math.PI / 2 : Math.PI / 2; ba.position.set(C * 0.47, by, -C * 0.5 + 0.2535); eg.add(ba);
        }
        elevDoors.push({ f, x: cx, z: cz, doors: doors2, open: 0 });
        const mark = new THREE.Mesh(new THREE.PlaneGeometry(C * 0.9, C * 0.9), new THREE.MeshBasicMaterial({ color: 0x2060a0, transparent: true, opacity: 0.18 })); mark.rotation.x = -Math.PI / 2; mark.position.set(cx, 0.015, cz); g.add(mark);
      }
    }
    // ceiling: steel I-beams across open spans and cable trays above corridors
    const ibShape = new THREE.Shape([[-0.12, 0], [0.12, 0], [0.12, 0.03], [0.02, 0.03], [0.02, 0.27], [0.12, 0.27], [0.12, 0.3], [-0.12, 0.3], [-0.12, 0.27], [-0.02, 0.27], [-0.02, 0.03], [-0.12, 0.03]].map(([a, b]) => new THREE.Vector2(a, b)));
    for (let y = 1; y < H - 1; y += 2) {
      let run = null;
      for (let x = 0; x <= W; x++) {
        const open = x < W && grid[f][y][x] !== '#' && grid[f][y][x] !== 'v';
        if (open && run === null) run = x;
        if (!open && run !== null) {
          const len = (x - run) * C;
          if (len > C * 2) {
            const geo = new THREE.ExtrudeGeometry(ibShape, { depth: len, bevelEnabled: false });
            const beam = new THREE.Mesh(geo, M.metal); beam.rotation.y = Math.PI / 2; beam.position.set(run * C, WALL_H - 0.3, (y + 0.5) * C); g.add(beam);
          }
          run = null;
        }
      }
    }
    const trayM = M.dark, cableMs = [new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.6 }), new THREE.MeshStandardMaterial({ color: 0x8a2a1a, roughness: 0.6 }), new THREE.MeshStandardMaterial({ color: 0x1e4e8a, roughness: 0.6 })];
    for (let x = 1; x < W - 1; x += 1) for (let y = 1; y < H - 1; y++) {
      if (grid[f][y][x] !== '.' || (x + y * 3 + f) % 5) continue;
      const horiz = cell(f, x, y - 1) === '#' && cell(f, x, y + 1) === '#', vert = cell(f, x - 1, y) === '#' && cell(f, x + 1, y) === '#';
      if (!horiz && !vert) continue;
      const tg = new THREE.Group(); tg.position.set((x + 0.5) * C, WALL_H - 0.45, (y + 0.5) * C); if (vert) tg.rotation.y = Math.PI / 2;
      for (const sd of [-1, 1]) { const rl = new THREE.Mesh(trayKit.rail, trayM); rl.position.z = sd * 0.2; rl.scale.z = -sd; tg.add(rl); }
      for (let k = 0; k < 8; k++) { const rg = new THREE.Mesh(trayKit.rung, trayM); rg.position.set(-C / 2 + 0.16 + k * (C - 0.32) / 7, 0.008, 0); tg.add(rg); }
      for (let k = 0; k < 5; k++) { const cb = new THREE.Mesh(trayKit.cable[k], cableMs[k % 3]); tg.add(cb); }
      for (const tx of [-C / 2 + 0.45, C / 2 - 0.45]) {
        const tie = new THREE.Mesh(trayKit.tie, trayM); tie.position.set(tx, 0.055, 0); tg.add(tie);
        const st = new THREE.Mesh(trayKit.strut, M.metal); st.position.set(tx + 0.2, -0.03, 0); tg.add(st);
        for (const sd of [-1, 1]) { const rod = new THREE.Mesh(trayKit.rod, M.metal); rod.position.set(tx + 0.2, 0.2, sd * 0.25); tg.add(rod); const nut = new THREE.Mesh(trayKit.nut, M.metal); nut.position.set(tx + 0.2, -0.005, sd * 0.25); tg.add(nut); }
      }
      g.add(tg);
    }
    // a few pipes along walls for texture
    const rr = rng(f * 99 + 5);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      if (grid[f][y][x] !== '#' || rr() > 0.22) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (cell(f, x + dx, y + dy) !== '.') continue;
        if (rr() < 0.25) { // fire extinguisher or life ring on the wall
          const wx = (x + 0.5 + dx * 0.53) * C, wz = (y + 0.5 + dy * 0.53) * C;
          if (mapDef.porthole && rr() < 0.5) {
            g.add(wallKit.ring(wx, wz, dx, dy)); kitSpots.push({ f, wx, wz, dx, dy, k: 'ring' });
          } else {
            g.add(wallKit.ext(wx, wz, dx, dy)); kitSpots.push({ f, wx, wz, dx, dy, k: 'ext' });
          }
        }
        const pm = rr() > 0.7 ? M.pipeRed : M.pipe, py = 2.6 + rr() * 0.6;
        const pg = new THREE.Group(); pg.position.set((x + 0.5 + dx * 0.56) * C, py, (y + 0.5 + dy * 0.56) * C); if (dy) pg.rotation.y = Math.PI / 2; g.add(pg);
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, C, 16), pm); p.rotation.z = Math.PI / 2; pg.add(p);
        for (const fx of [-C / 2 + 0.05, C / 2 - 0.05]) { const fl = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 18), M.metal); fl.rotation.z = Math.PI / 2; fl.position.x = fx; pg.add(fl); }
        const br = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.025, 6, 16, Math.PI), M.metal); br.position.set(0, 0, 0); br.rotation.y = Math.PI / 2; pg.add(br);
        if (rr() < 0.35) { const vw = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.022, 8, 20), M.pipeRed); vw.position.set(0, 0.3, 0); vw.rotation.x = Math.PI / 2; pg.add(vw); const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 8), M.metal); stem.position.y = 0.2; pg.add(stem); }
        break;
      }
    }
  }

  // alarm beacon parts, shared
  const beaconDome = new THREE.MeshStandardMaterial({ color: 0x5a3a0a, emissive: 0xff8a10, emissiveIntensity: 0, roughness: 0.2, transparent: true, opacity: 0.9 });
  const bb = new Uint8Array(32 * 8 * 4); for (let y = 0; y < 8; y++) for (let x = 0; x < 32; x++) { const i = (y * 32 + x) * 4, a = Math.pow(1 - x / 31, 1.5) * (1 - Math.abs(y - 3.5) / 4); bb[i] = 255; bb[i + 1] = 150; bb[i + 2] = 40; bb[i + 3] = a * 255; }
  const bbTex = new THREE.DataTexture(bb, 32, 8, THREE.RGBAFormat); bbTex.magFilter = THREE.LinearFilter; bbTex.needsUpdate = true;
  const beaconBeam = new THREE.MeshBasicMaterial({ map: bbTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, opacity: 0 });
  const beaconBeamGeo = new THREE.PlaneGeometry(2.4, 0.5); beaconBeamGeo.translate(1.2, 0, 0);
  const beacons = [], beaconGroups = [];
  const cutMat = new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  // doors
  for (const d of doors) {
    const g = new THREE.Group(); g.position.set((d.x + 0.5) * C, d.f * FH, (d.y + 0.5) * C);
    if (d.axis === 'z') g.rotation.y = Math.PI / 2;
    const frameT = new THREE.Mesh(new THREE.ExtrudeGeometry(roundRect(C, 0.34, 0.06), { depth: 0.6, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2 }), M.hazard); frameT.position.set(0, WALL_H - 0.17, -0.3); g.add(frameT);
    for (const sd of [-1, 1]) { // hydraulic pistons on the frame
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.2, 14), M.metal); cyl.position.set(sd * C * 0.44, WALL_H - 0.85, 0.34); g.add(cyl);
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.4, 10), M.elev); rod.position.set(sd * C * 0.44, WALL_H - 1.9, 0.34); g.add(rod); rod.userData.rod = true;
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 8), M.turbineBand); cap.position.set(sd * C * 0.44, WALL_H - 0.24, 0.34); g.add(cap);
    }
    const slab = new THREE.Group();
    const panel = new THREE.Mesh(new THREE.ExtrudeGeometry(roundRect(C * 0.96, WALL_H - 0.32, 0.08), { depth: 0.22, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 3 }), M.metal);
    panel.position.set(0, (WALL_H - 0.3) / 2, -0.11); slab.add(panel);
    for (let k = 0; k < 4; k++) for (const sd of [-1, 1]) { const rib = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, C * 0.8, 10), M.turbineBand); rib.rotation.z = Math.PI / 2; rib.position.set(0, 0.7 + k * 0.75, sd * 0.16); slab.add(rib); }
    for (const sd of [-1, 1]) { const stripe = new THREE.Mesh(new THREE.ExtrudeGeometry(roundRect(C * 0.94, 0.3, 0.05), { depth: 0.02, bevelEnabled: false }), M.hazard); stripe.position.set(0, 0.25, sd > 0 ? 0.15 : -0.17); slab.add(stripe); }
    const housing = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.dark); housing.rotation.x = Math.PI / 2; housing.position.set(0, 1.85, 0.17); slab.add(housing);
    const light = new THREE.Mesh(new THREE.SphereGeometry(0.08, 14, 10), new THREE.MeshBasicMaterial({ color: 0x33ff66 })); light.position.set(0, 1.85, 0.17); slab.add(light);
    const light2 = light.clone(); light2.material = light.material; light2.position.z = -0.17; slab.add(light2);
    g.add(slab);
    floors[d.f].parent.add(g); // world space
    // rotating alarm beacons above the door, one on each face
    for (const sd of [-1, 1]) {
      const bg = new THREE.Group(); bg.position.set(C * 0.5 + 0.2, WALL_H - 0.45, sd * (C / 2 + 0.1)); g.add(bg); const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 8), M.dark); arm.rotation.x = Math.PI / 2; arm.position.set(0, -0.04, -sd * 0.08); bg.add(arm);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.05, 16), M.dark); bg.add(foot);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), beaconDome); dome.position.y = 0.025; bg.add(dome);
      const spin = new THREE.Group(); spin.position.y = 0.06; bg.add(spin);
      for (const r of [0, Math.PI]) { const b = new THREE.Mesh(beaconBeamGeo, beaconBeam); b.rotation.y = r; spin.add(b); }
      beacons.push(spin); beaconGroups.push(bg);
    }
    // plasma-cut seam: a glowing line that creeps round the slab as Security cuts through
    const cutPts = [], cw = C * 0.42, ch2 = WALL_H - 0.6;
    for (const [a, b] of [[[-cw, 0.3], [-cw, ch2]], [[-cw, ch2], [cw, ch2]], [[cw, ch2], [cw, 0.3]]]) for (let k = 0; k <= 20; k++) cutPts.push(a[0] + (b[0] - a[0]) * k / 20, a[1] + (b[1] - a[1]) * k / 20);
    const cuts = [];
    for (const sd of [-1, 1]) {
      const path = new THREE.CurvePath(); const P = i => new THREE.Vector3(cutPts[i * 2], cutPts[i * 2 + 1], sd * 0.2);
      path.add(new THREE.LineCurve3(P(0), P(20))); path.add(new THREE.LineCurve3(P(21), P(41))); path.add(new THREE.LineCurve3(P(42), P(62)));
      const geo = new THREE.TubeGeometry(path, 60, 0.022, 5, false); geo.setDrawRange(0, 0); const tube = new THREE.Mesh(geo, cutMat); slab.add(tube); cuts.push(tube);
    }
    g.userData = { slab, light, door: d, floor: d.f, cuts, cutN: cutPts.length / 2, cutPts };
    doorMeshes.push(g);
  }
  // speakers
  speakers.forEach(sp => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.35, 0.45, 10), M.dark);
    m.rotation.x = Math.PI; m.position.set((sp.x + 0.5) * C, sp.f * FH + WALL_H - 0.3, (sp.y + 0.5) * C); scene.add(m); m.userData.floor = sp.f; floors[sp.f].userData.extra = (floors[sp.f].userData.extra || []).concat(m);
  });
  // breaker panels on walls
  const breakerLamps = [];
  breakers.forEach((b, z) => {
    const px = (b.x + 0.5 + (b.wx - b.x) * 0.45) * C, pz = (b.y + 0.5 + (b.wy - b.y) * 0.45) * C;
    const g = new THREE.Group(); g.position.set(px, b.f * FH, pz);
    // electrical cabinet on the wall: body, a door with hinges, a hazard label and vent slots, a rotary isolator
    // on the side, a status beacon on top and a conduit running up to the ceiling. Local +z faces into the room.
    const cab = new THREE.Group(); cab.rotation.y = Math.atan2(b.x - b.wx, b.y - b.wy); g.add(cab);
    const cabM = new THREE.MeshStandardMaterial({ color: 0x8a9096, roughness: 0.45, metalness: 0.55 });
    const p = new THREE.Mesh(rbGeo(1.0, 1.3, 0.22, 0.035, 2), cabM); p.position.y = 1.4; cab.add(p);
    const door = new THREE.Mesh(rbGeo(0.9, 1.18, 0.03, 0.02), cabM); door.position.set(0, 1.4, 0.115); cab.add(door);
    for (const y of [1.0, 1.8]) { const h = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.1, 8), M.dark); h.position.set(-0.46, y, 0.12); cab.add(h); }
    const label = new THREE.Mesh(rbGeo(0.42, 0.1, 0.006, 0.003), M.hazard); label.position.set(0, 1.86, 0.132); cab.add(label);
    for (let k = 0; k < 5; k++) { const sl = new THREE.Mesh(rbGeo(0.5, 0.018, 0.006, 0.003), M.dark); sl.position.set(0, 0.92 + k * 0.04, 0.132); cab.add(sl); }
    const latch = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.1, 3, 8), M.dark); latch.position.set(0.38, 1.4, 0.14); cab.add(latch);
    const lever = new THREE.Group(); lever.position.set(0.5, 1.45, 0); cab.add(lever);
    { const base = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.04, 16), M.dark); base.rotation.z = Math.PI / 2; base.position.x = 0.02; lever.add(base);
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.06, 12), M.hazard); knob.rotation.z = Math.PI / 2; knob.position.x = 0.06; lever.add(knob);
      const bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.13, 3, 8), M.hazard); bar.position.x = 0.08; lever.add(bar); }
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x33ff66 })); lamp.position.set(0, 2.07, 0.02); cab.add(lamp);
    const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.09, 0.03, 14), M.dark); lampBase.position.set(0, 2.06, 0.02); cab.add(lampBase);
    const cond = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, WALL_H - 2.05, 8), M.metal); cond.position.set(-0.32, 2.05 + (WALL_H - 2.05) / 2, -0.04); cab.add(cond);
    const gland = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.05, 10), M.dark); gland.position.set(-0.32, 2.07, -0.04); cab.add(gland);
    cab.traverse(o => { if (o.isMesh && o !== lamp) o.castShadow = !!quality.shadows; }); mergeStatic(cab, [lamp]);
    scene.add(g); breakerLamps[z] = lamp; g.userData.floor = b.f;
    floors[b.f].userData.extra = (floors[b.f].userData.extra || []).concat(g);
  });

  // lockers
  const lockerMeshes = [];
  const lockerMat = new THREE.MeshStandardMaterial({ color: 0x5f7f76, roughness: 0.55, metalness: 0.35, normalMap: tex.nPanel, normalScale: new THREE.Vector2(0.12, 0.12) }), lockerDark = new THREE.MeshLambertMaterial({ color: 0x0a0c0e });
  const lockerSteel = new THREE.MeshStandardMaterial({ color: 0xb0b8bd, roughness: 0.3, metalness: 0.8 }), lockerTag = new THREE.MeshLambertMaterial({ color: 0xd8c24a });
  const lockerBodyGeo = new THREE.ExtrudeGeometry(roundRect(0.95, 2.1, 0.05), { depth: 0.58, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2 });
  const lockerDoorGeo = new THREE.ExtrudeGeometry(roundRect(0.9, 2.0, 0.04), { depth: 0.03, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2 });
  const lockerKnuckle = new THREE.CylinderGeometry(0.018, 0.018, 0.12, 10), lockerHandle = new THREE.CapsuleGeometry(0.018, 0.18, 4, 10);
  lockers.forEach(l => {
    const g = new THREE.Group();
    const px = (l.x + 0.5 + (l.wx - l.x) * 0.33) * C, pz = (l.y + 0.5 + (l.wy - l.y) * 0.33) * C;
    g.position.set(px, l.f * FH, pz); g.rotation.y = Math.atan2(-(l.x - l.wx), -(l.y - l.wy)) + Math.PI; // front faces the room
    const body = new THREE.Mesh(lockerBodyGeo, lockerMat); body.position.set(0, 1.05, -0.31); g.add(body);
    const vents = new THREE.Mesh(rbGeo(0.7, 0.02, 0.5, 0.012), lockerDark); vents.position.set(0, 2.11, 0); g.add(vents);
    const inside = new THREE.Mesh(rbGeo(0.85, 1.95, 0.02, 0.012), lockerDark); inside.position.set(0, 1.05, 0.3); g.add(inside);
    const hinge = new THREE.Group(); hinge.position.set(-0.45, 0, 0.33); g.add(hinge);
    const door = new THREE.Mesh(lockerDoorGeo, lockerMat); door.position.set(0.45, 1.05, -0.02); hinge.add(door);
    for (const hy of [0.35, 1.75]) { const kn = new THREE.Mesh(lockerKnuckle, lockerDark); kn.position.set(0, hy, 0); hinge.add(kn); }
    for (let k = 0; k < 6; k++) { const sl = new THREE.Mesh(rbGeo(0.55, 0.035, 0.02, 0.012), lockerDark); sl.position.set(0.45, 1.55 + k * 0.08, 0.025); hinge.add(sl); }
    for (let k = 0; k < 3; k++) { const sl = new THREE.Mesh(rbGeo(0.55, 0.035, 0.02, 0.012), lockerDark); sl.position.set(0.45, 0.25 + k * 0.08, 0.025); hinge.add(sl); }
    const handle = new THREE.Mesh(lockerHandle, lockerSteel); handle.position.set(0.8, 1.05, 0.05); hinge.add(handle);
    const tag = new THREE.Mesh(rbGeo(0.18, 0.07, 0.01, 0.012), lockerTag); tag.position.set(0.45, 1.3, 0.025); hinge.add(tag);
    scene.add(g); g.userData = { floor: l.f, hinge, locker: l };
    mergeStatic(hinge); mergeStatic(g, [hinge]);
    floors[l.f].userData.extra = (floors[l.f].userData.extra || []).concat(g);
    lockerMeshes.push(g);
  });
  // windows onto the reservoir and spillway (Control Deck and Intake Gallery, north face)
  const nwav = valueNoise(128, 16, 21);
  const nightTex = dataTex(128, (x, yy) => {
    const y = 127 - yy, n = nwav;
    if (y < 64) { const cl = n(x * 0.5, y * 2) * 26, sky = 8 + y * 0.25 + cl, moon = Math.max(0, 1 - Math.hypot(x - 96, y - 22) / 9) * (120 - cl * 3), glow = Math.max(0, 1 - Math.hypot(x - 96, y - 22) / 40) * 30; return [sky + moon + glow * 0.6, sky + 6 + moon + glow * 0.7, sky + 22 + moon + glow]; }
    const wave = Math.sin(y * 1.7 + n(x, y) * 8) * 0.5 + 0.5, strip = Math.max(0, 1 - Math.abs(x - 96) / (6 + (y - 64) * 0.6)) * wave * 150;
    return [10 + strip, 22 + strip, 34 + strip * 1.1];
  });
  const winMat = new THREE.MeshBasicMaterial({ map: nightTex, color: 0x9fb2c8 });
  // rain streaks running down the glass
  const rd = new Uint8Array(64 * 128 * 4), rr2 = rng(77);
  for (let k = 0; k < 42; k++) { const x = Math.floor(rr2() * 64), y0 = Math.floor(rr2() * 128), len = 6 + Math.floor(rr2() * 22), a0 = 60 + rr2() * 150;
    for (let j = 0; j < len; j++) { const y = (y0 + j) % 128, i = (y * 64 + x) * 4; rd[i] = 200; rd[i + 1] = 215; rd[i + 2] = 235; rd[i + 3] = Math.max(rd[i + 3], a0 * (j / len)); } }
  for (let k = 0; k < 18; k++) { const x = Math.floor(rr2() * 63), y = Math.floor(rr2() * 127), i = (y * 64 + x) * 4; rd[i] = rd[i + 1] = rd[i + 2] = 255; rd[i + 3] = 220; rd[i + 4] = rd[i + 5] = rd[i + 6] = 230; rd[i + 7] = 160; }
  const rainTex = new THREE.DataTexture(rd, 64, 128, THREE.RGBAFormat); rainTex.wrapS = rainTex.wrapT = THREE.RepeatWrapping; rainTex.magFilter = THREE.LinearFilter; rainTex.needsUpdate = true;
  const rainTex2 = rainTex.clone(); rainTex2.needsUpdate = true; rainTex2.repeat.set(1.6, 1.3);
  const rainMat = new THREE.MeshBasicMaterial({ map: rainTex, transparent: true, depthWrite: false, opacity: 0.3, blending: THREE.AdditiveBlending });
  const rainMat2 = new THREE.MeshBasicMaterial({ map: rainTex2, transparent: true, depthWrite: false, opacity: 0.2, blending: THREE.AdditiveBlending });
  const addRain = (f, x, y, wdt, hgt, circle) => { for (const [mt, dz] of [[rainMat, 0.02], [rainMat2, 0.025]]) { const r = new THREE.Mesh(circle ? new THREE.CircleGeometry(0.42, 20) : new THREE.PlaneGeometry(wdt, hgt), mt); r.position.set(x, y, C + dz); r.renderOrder = 3; scene.add(r); floors[f].userData.extra = (floors[f].userData.extra || []).concat(r); } };
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x3d474f, roughness: 0.45, metalness: 0.55 });
  // window joinery: a moulded surround with the pane recessed in it, a centre mullion and transom, a sloped sill
  // with a drip lip, and bolt heads round the frame. Portholes get a bolted flange. Shared geometry, merged per window.
  const WW = C * 0.86, WH = 1.5;
  const surround = (() => { const o = roundRect(WW + 0.2, WH + 0.2, 0.08); o.holes.push(roundRect(WW, WH, 0.05)); const g = new THREE.ExtrudeGeometry(o, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.018, bevelSize: 0.018, bevelSegments: 3, curveSegments: 6 }); return g; })();
  const barGeo = (len) => { const g = new THREE.CapsuleGeometry(0.03, len - 0.06, 3, 8); g.scale(1, 1, 0.7); return g; };
  const mullGeo = barGeo(WH), tranGeo = barGeo(WW); tranGeo.rotateZ(Math.PI / 2);
  const sillGeo = (() => { const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(0, 0.05); sh.quadraticCurveTo(0.005, 0.07, 0.03, 0.068); sh.lineTo(0.2, 0.035); sh.quadraticCurveTo(0.225, 0.03, 0.225, 0.005); sh.lineTo(0.225, -0.03); sh.quadraticCurveTo(0.215, -0.04, 0.2, -0.03); sh.lineTo(0.195, 0); sh.lineTo(0, 0);
    const g = new THREE.ExtrudeGeometry(sh, { depth: WW + 0.3, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 4 }); g.translate(0, 0, -(WW + 0.3) / 2); g.rotateY(-Math.PI / 2); return g; })();
  const boltGeo = new THREE.SphereGeometry(0.016, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2); boltGeo.rotateX(Math.PI / 2);
  const flangeGeo = new THREE.TorusGeometry(0.585, 0.065, 6, 32);
  const glassSheen = new THREE.MeshBasicMaterial({ color: 0x9fb8d0, transparent: true, opacity: 0.08, depthWrite: false, blending: THREE.AdditiveBlending });
  for (const f of mapDef.windows) for (let x = 2; x < W - 2; x += mapDef.porthole ? 2 : 3) {
    if (grid[f][0][x] !== '#' || grid[f][1][x] === '#' || grid[f][1][x] === 'v') continue;
    if (mapDef.porthole) {
      const w = new THREE.Mesh(new THREE.CircleGeometry(0.42, 20), winMat); w.position.set((x + 0.5) * C, f * FH + 1.8, C + 0.01); scene.add(w);
      const ring = new THREE.Group(); ring.position.copy(w.position); ring.position.z += 0.03; scene.add(ring);
      ring.add(new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.07, 8, 24), frameMat));
      const fl = new THREE.Mesh(flangeGeo, frameMat); fl.scale.z = 0.3; fl.position.z = -0.025; ring.add(fl);
      for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2, b = new THREE.Mesh(boltGeo, M.metal); b.position.set(Math.cos(a) * 0.59, Math.sin(a) * 0.59, -0.01); ring.add(b); }
      mergeStatic(ring);
      floors[f].userData.extra = (floors[f].userData.extra || []).concat(w, ring); addRain(f, w.position.x, w.position.y, 0, 0, true);
      continue;
    }
    const w = new THREE.Mesh(new THREE.PlaneGeometry(C * 0.86, 1.5), winMat);
    w.position.set((x + 0.5) * C, f * FH + 1.9, C + 0.01); scene.add(w);
    const fr = new THREE.Group(); fr.position.set((x + 0.5) * C, f * FH + 1.9, C); scene.add(fr);
    const sr = new THREE.Mesh(surround, frameMat); sr.position.z = 0.005; fr.add(sr);
    const mu = new THREE.Mesh(mullGeo, frameMat); mu.position.z = 0.035; fr.add(mu);
    const tr = new THREE.Mesh(tranGeo, frameMat); tr.position.set(0, 0.18, 0.035); fr.add(tr);
    const sl = new THREE.Mesh(sillGeo, frameMat); sl.position.set(0, -WH / 2 - 0.1, 0); fr.add(sl);
    for (const bx of [-1, 1]) for (const by of [-1, -0.33, 0.33, 1]) { const b = new THREE.Mesh(boltGeo, M.metal); b.position.set(bx * (WW / 2 + 0.07), by * (WH / 2 + 0.02), 0.09); fr.add(b); }
    for (const bx of [-0.66, 0, 0.66]) { const b = new THREE.Mesh(boltGeo, M.metal); b.position.set(bx * WW / 2, WH / 2 + 0.07, 0.09); fr.add(b); }
    const sheen = new THREE.Mesh(new THREE.PlaneGeometry(WW, WH), glassSheen); sheen.position.z = 0.015; sheen.renderOrder = 4; fr.add(sheen);
    fr.traverse(o => { if (o.isMesh && o !== sheen) o.castShadow = false; }); mergeStatic(fr);
    floors[f].userData.extra = (floors[f].userData.extra || []).concat(w, fr); addRain(f, w.position.x, w.position.y, C * 0.86, 1.5, false);
  }

  // standing water: glossy, ripple-normal puddles that catch every light and flashlight
  const nRip = valueNoise(64, 8, 41);
  const rippleN = normalTex(64, (x, y) => nRip(x, y) * 0.6 + Math.sin((x + y) * 0.4) * 0.05, 1.4); rippleN.repeat.set(2, 2);
  const envD = new Uint8Array(64 * 32 * 4); // dim room with ceiling light strips, for reflections
  for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) { const i = (y * 64 + x) * 4, up = y < 16, strip = up && y > 4 && y < 9 && (x % 16) < 7 ? 1 : 0; const v = strip ? 255 : up ? 26 + y : 10; envD[i] = v; envD[i + 1] = v * (strip ? 0.97 : 1); envD[i + 2] = v * (strip ? 0.9 : 1.1); envD[i + 3] = 255; }
  const envTex = new THREE.DataTexture(envD, 64, 32, THREE.RGBAFormat); envTex.mapping = THREE.EquirectangularReflectionMapping; envTex.magFilter = THREE.LinearFilter; envTex.colorSpace = THREE.SRGBColorSpace; envTex.flipY = false; envTex.needsUpdate = true;
  const waterMat = new THREE.MeshStandardMaterial({ envMap: envTex, envMapIntensity: 1.1, color: 0x22313a, roughness: 0.08, metalness: 0.25, normalMap: rippleN, normalScale: new THREE.Vector2(0.35, 0.35), transparent: true, opacity: 0.72, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  patchWater(waterMat); const puddleMeshes = [];
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x9fc4dc, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending });
  const ringGeo = new THREE.RingGeometry(0.9, 1, 28);
  const dripRings = [], ripplePool = [];
  const pr = rng(91);
  for (const pd of puddles) {
    const sh = new THREE.Shape(), n = 22, ph = pr() * 6;
    for (let k = 0; k <= n; k++) { const a = k / n * Math.PI * 2, rad = pd.r * (0.78 + 0.16 * Math.sin(a * 3 + ph) + 0.08 * Math.sin(a * 5 + ph * 2)); const x = Math.cos(a) * rad, y = Math.sin(a) * rad * 0.8; k ? sh.lineTo(x, y) : sh.moveTo(x, y); }
    const m = new THREE.Mesh(new THREE.ShapeGeometry(sh), waterMat); m.rotation.x = -Math.PI / 2; m.rotation.z = pr() * 6; m.position.set(pd.x, pd.f * FH + 0.014, pd.z); m.receiveShadow = true; m.renderOrder = 2; scene.add(m); puddleMeshes.push(m);
    floors[pd.f].userData.extra = (floors[pd.f].userData.extra || []).concat(m);
    if (pd.drip) for (let k = 0; k < 2; k++) { const rg = new THREE.Mesh(ringGeo, ringMat.clone()); rg.rotation.x = -Math.PI / 2; rg.position.set(pd.x, pd.f * FH + 0.02, pd.z); rg.userData.ph = k * 0.5; scene.add(rg); floors[pd.f].userData.extra.push(rg); dripRings.push(rg); }
  }
  for (let k = 0; k < 8; k++) { const rg = new THREE.Mesh(ringGeo, ringMat.clone()); rg.rotation.x = -Math.PI / 2; rg.visible = false; rg.userData.t = 1; scene.add(rg); ripplePool.push(rg); }
  let rippleI = 0;

  // CCTV cameras: wall bracket, pan head, housing with sun hood, lens and status LED
  const camMeshes = [];
  const camBody = new THREE.MeshStandardMaterial({ color: 0xd8dade, roughness: 0.35, metalness: 0.3 });
  for (const c of cameras) {
    const mount = new THREE.Group(); mount.position.set(c.x, c.f * FH + WALL_H - 0.45, c.z); mount.scale.setScalar(1.45); scene.add(mount); floors[c.f].userData.extra = (floors[c.f].userData.extra || []).concat(mount);
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 14), M.dark); plate.position.y = 0.3; mount.add(plate);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.3, 8), M.dark); pole.position.y = 0.15; mount.add(pole);
    const pan = new THREE.Group(); mount.add(pan);
    const tilt = new THREE.Group(); tilt.rotation.x = -0.35; pan.add(tilt);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.26, 6, 14), camBody); body.rotation.x = Math.PI / 2; tilt.add(body);
    const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.34, 16, 1, true, -Math.PI * 0.6, Math.PI * 1.2), camBody); hood.rotation.x = Math.PI / 2; hood.rotation.y = Math.PI; hood.position.set(0, 0.02, -0.04); tilt.add(hood);
    const lensRim = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.012, 8, 18), M.dark); lensRim.position.z = -0.2; tilt.add(lensRim);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.048, 18), new THREE.MeshStandardMaterial({ color: 0x0a0d12, roughness: 0.05, metalness: 0.9 })); lens.position.z = -0.205; lens.rotation.y = Math.PI; tilt.add(lens);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2020 })); led.position.set(0.05, 0.05, -0.17); tilt.add(led);
    mount.traverse(o => { if (o.isMesh) o.castShadow = !!quality.shadows; });
    camMeshes.push({ c, pan, led });
  }

  // zone lights: four point lights moved to whichever floor the player is on
  const zoneLights = [];
  for (let q = 0; q < 4; q++) {
    const l = new THREE.PointLight(0xffe7c2, 30, 34, 1.1); scene.add(l); zoneLights.push(l);
  }
  const hemi = new THREE.HemisphereLight(0x8899aa, 0x223344, 0.18); scene.add(hemi);
  // lightning: a cold light from the windowed north face
  const bolt = new THREE.DirectionalLight(0xc4d8ff, 0); bolt.position.set(W * C / 2, 30, -40); bolt.target.position.set(W * C / 2, 0, H * C / 2); scene.add(bolt); scene.add(bolt.target);
  const storm = { next: 6 + Math.random() * 10, flash: 0, seq: [] };

  // flashlight pool (4 spots + visible beams with drifting dust)
  const dustTex = (() => { const n = valueNoise(64, 8, 77), r = rng(5); return dataTex(64, (x, y) => { const v = 120 + n(x, y) * 110 + (r() > 0.985 ? 120 : 0); return [Math.min(255, v), Math.min(255, v), Math.min(255, v)]; }); })();
  dustTex.colorSpace = THREE.NoColorSpace;
  const spots = [];
  for (let i = 0; i < 4; i++) {
    const s = new THREE.SpotLight(0xfff6e0, 0, 18, 0.42, 0.45, 1.2);
    s.target = new THREE.Object3D(); scene.add(s, s.target);
    if (i < 2 && quality && quality.shadows) { s.castShadow = true; s.shadow.mapSize.set(512, 512); s.shadow.camera.near = 0.2; s.shadow.camera.far = 20; s.shadow.bias = -0.0008; s.shadow.normalBias = 0.02; s.shadow.radius = 4; s.shadow.blurSamples = 12; if (quality.hi) s.shadow.mapSize.set(1024, 1024); }
    const beamGeo = new THREE.ConeGeometry(1.4, 9, 20, 1, true); beamGeo.translate(0, -4.5, 0); beamGeo.rotateX(-Math.PI / 2);
    const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ map: dustTex, color: 0xfff1c8, transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    beam.visible = false; scene.add(beam);
    spots.push({ light: s, beam });
  }

  let activeFloor = -1;
  // batch static geometry: far fewer draw calls on phones and Quest
  floors.forEach((fg, fi) => {
    const keep = [...elevDoors.filter(e => e.f === fi).flatMap(e => e.doors.map(d => d.m)), ...grilles.filter(v => v.f === fi).map(v => v.flap),
      ...fg.children.filter(c => c.userData.spin).flatMap(c => [c.userData.spin, c.userData.wheel].filter(Boolean))];
    mergeStatic(fg, keep);
  });
  for (const dg of doorMeshes) { const u = dg.userData; mergeStatic(u.slab); mergeStatic(dg, [u.slab, ...dg.children.filter(c => c.userData.rod), ...beaconGroups]); }
  return {
    zoneWarm, slams, floors, doorMeshes, zoneLights, zoneCenters, spots, hemi, M, box, puddleMeshes, bolt, breakerLamps, lockerMeshes, kitSpots, fixtures: fixtureList,
    updateLockers(dt) {
      for (const m of lockerMeshes) { const l = m.userData.locker, h = m.userData.hinge; h.rotation.y += ((l.open ? -1.7 : 0) - h.rotation.y) * Math.min(1, dt * 8); }
    },
    setActiveFloor(f) {
      if (f === activeFloor) return; activeFloor = f;
      floors.forEach((g, i) => { g.visible = i === f; (g.userData.extra || []).forEach(m => m.visible = i === f); });
      doorMeshes.forEach(d => d.visible = d.userData.floor === f);
      for (let q = 0; q < 4; q++) { const c = zoneCenters[f * 4 + q]; zoneLights[q].position.set(c.x, f * FH + WALL_H - 0.4, c.z); }
    },
    updateZones(zones, f, time, nv) {
      for (let z = 0; z < zones.length; z++) {
        const st = zones[z], zw = zoneWarm[z];
        let flick = st.flicker > 0 ? (Math.sin(time * 60 + z) > 0 ? 1 : 0.2) : 1;
        // fluorescent start-up: tubes strike one after another with a stutter; a cut leaves an orange afterglow
        if (zw) {
          if (st.power === 'on' && zw.prev !== 'on') zw.w0 = time; if (st.power !== 'on' && zw.prev === 'on') zw.c0 = time; zw.prev = st.power;
          const fm = fixMeshes[z], n = fm ? fm.count : 0, warming = st.power === 'on' && time - zw.w0 < n * 0.11 + 0.9;
          if (fm && (warming || zw.dirty)) { let lit = 0; for (let i = 0; i < n; i++) { const tI = zw.w0 + i * 0.11 + ((i * 7919) % 13) / 13 * 0.25, dtI = time - tI; let v = 1; if (warming) v = dtI < 0 ? 0.04 : dtI < 0.4 ? (Math.random() > 0.45 ? 1 : 0.1) : 1; lit += v; tmpC.setScalar(v); fm.setColorAt(i, tmpC); } fm.instanceColor.needsUpdate = true; zw.dirty = warming; if (warming) flick *= n ? lit / n : 1; }
          zw.warmK = warming ? flick : 1;
        }
        const cool = zw && st.power !== 'on' ? Math.max(0, 1 - (time - zw.c0) / 0.7) : 0;
        if (st.power === 'on') zoneMats[z].color.setHex(0xfff3d6).multiplyScalar(flick); else zoneMats[z].color.setRGB(0.07 + 0.9 * cool * cool, 0.07 + 0.45 * cool * cool, 0.07 + 0.1 * cool * cool);
        if (shaftMats[z]) { shaftMats[z].uniforms.col.value.setHex(st.power === 'on' ? 0xffe2b0 : 0xff2a14); shaftMats[z].uniforms.k.value = (st.power === 'on' ? 0.2 : st.power === 'emer' ? 0.07 * (0.7 + 0.3 * Math.sin(time * 3 + z)) : 0) * flick * (nv ? 0.3 : 1); }
        if (haloMats[z]) { haloMats[z].color.setHex(st.power === 'on' ? 0xffe9c0 : st.power === 'emer' ? 0x7a0d05 : 0x000000); haloMats[z].opacity = (st.power === 'on' ? 0.55 : 0.35) * flick; }
        emerMats[z].color.setHex(st.power === 'emer' ? (Math.sin(time * 3 + z) > -0.6 ? 0xff2a1a : 0x661008) : 0x220000);
        if (breakerLamps[z]) breakerLamps[z].material.color.setHex(st.power === 'on' ? 0x33ff66 : st.power === 'emer' ? 0xff9922 : 0xff2222);
      }
      for (let q = 0; q < 4; q++) {
        const st = zones[f * 4 + q], l = zoneLights[q];
        const flick = st.flicker > 0 ? (Math.random() > 0.5 ? 1 : 0.1) : 1;
        if (st.power === 'on') { l.color.setHex(0xffe7c2); l.intensity = 38 * flick * (zoneWarm[f * 4 + q] ? zoneWarm[f * 4 + q].warmK ?? 1 : 1); }
        else if (st.power === 'emer') { l.color.setHex(0xff2a14); l.intensity = 9 * (0.8 + 0.2 * Math.sin(time * 3 + q)); }
        else { l.intensity = 0; }
      }
      hemi.intensity = nv ? 2.2 : 0.14;
      hemi.color.setHex(nv ? 0x66ff88 : 0x8899aa); hemi.groundColor.setHex(nv ? 0x225533 : 0x223344);
    },
    // returns a distance (0 close .. 2 far) on the frame a strike lands, otherwise -1
    storm(dt, pf) {
      rainTex.offset.y += dt * 1.1; rainTex2.offset.y += dt * 0.7; rainTex2.offset.x = Math.sin(time0 += dt) * 0.02;
      let strike = -1; storm.next -= dt;
      if (storm.next <= 0) { storm.next = 14 + Math.random() * 22; const d = Math.random() * 2; strike = d; let tt = 0; storm.seq = []; const n = 2 + Math.floor(Math.random() * 3); for (let k = 0; k < n; k++) { storm.seq.push([tt, (1 - d * 0.35) * (k === 0 ? 1 : 0.4 + Math.random() * 0.6)]); tt += 0.05 + Math.random() * 0.14; } storm.t = 0; }
      if (storm.seq.length) { storm.t += dt; let fl = 0; for (const [t0, a] of storm.seq) { const k = storm.t - t0; if (k >= 0 && k < 0.12) fl = Math.max(fl, a * (1 - k / 0.12)); } storm.flash = fl; if (storm.t > 1) storm.seq = []; } else storm.flash = 0;
      const onWin = mapDef.windows.includes(pf);
      bolt.intensity = storm.flash * (onWin ? 3.2 : 0.5);
      const c = 1 + storm.flash * 4; winMat.color.setRGB(0.62 * c, 0.7 * c, 0.78 * c);
      return strike;
    },
    ripple(x, y, z, size = 0.5) { const rg = ripplePool[rippleI++ % ripplePool.length]; rg.position.set(x, y + 0.02, z); rg.userData.t = 0; rg.userData.size = size; rg.visible = true; },
    water(dt) {
      rippleN.offset.x += dt * 0.03; rippleN.offset.y += dt * 0.017;
      for (const rg of dripRings) { const k = (rg.userData.ph = (rg.userData.ph + dt * 0.7) % 1); rg.scale.setScalar(0.05 + k * 0.6); rg.material.opacity = 0.35 * (1 - k); }
      for (const rg of ripplePool) if (rg.visible) { const k = (rg.userData.t += dt * 1.3); rg.scale.setScalar(0.05 + k * rg.userData.size); rg.material.opacity = 0.45 * Math.max(0, 1 - k); if (k >= 1) rg.visible = false; }
    },
    updateVents(dt, px, pz, pf) {
      for (const v of grilles) { const want = v.f === pf && Math.hypot(px - v.x, pz - v.z) < 1.3 ? 1 : 0; v.open += (want - v.open) * Math.min(1, dt * 7); v.flap.rotation.x = -v.open * 1.25; }
    },
    cutPoint(dm) { const u = dm.userData, n = Math.max(0, Math.floor(Math.min(1, u.door.cut) * u.cutN) - 1); const v = new THREE.Vector3(u.cutPts[n * 2], u.cutPts[n * 2 + 1], 0.22); return u.slab.localToWorld(v); },
    alarm(dt, on, t) {
      beaconDome.emissiveIntensity += ((on ? 2.2 : 0) - beaconDome.emissiveIntensity) * Math.min(1, dt * 6);
      beaconBeam.opacity += ((on ? 0.55 : 0) - beaconBeam.opacity) * Math.min(1, dt * 6);
      const vis = beaconBeam.opacity > 0.01; for (const bg of beaconGroups) bg.visible = vis; if (vis) for (const s of beacons) s.rotation.y += dt * 6;
    },
    updateCams(t) {
      for (const k of camMeshes) { const c = k.c; k.pan.rotation.y = c.yaw ?? c.yaw0; k.led.material.color.setHex(!c.live ? 0x220404 : c.track ? 0xff1010 : (Math.sin(t * 4 + c.ph) > 0.7 ? 0xff3030 : 0x401010)); }
    },
    updateElevators(dt, px, pz, pf, locked) {
      for (const e of elevDoors) {
        const want = !locked && e.f === pf && Math.hypot(px - e.x, pz - e.z) < 3.4 ? 1 : 0;
        e.open += (want - e.open) * Math.min(1, dt * 3);
        for (const d of e.doors) { d.m.position.x = d.sd * C * (0.2 + 0.18 * e.open); d.m.scale.x = 1 - 0.9 * e.open; }
      }
    },
    beamDust(t) { dustTex.offset.set(t * 0.02, t * 0.05); },
    updateDoors(dt) {
      slams.length = 0;
      for (const g of doorMeshes) {
        const d = g.userData.door, target = d.state === 'locked' ? 0 : 1;
        if (target === 0) { d.vel = (d.vel || 0) + dt * 14; d.open = Math.max(0, d.open - d.vel * dt); if (d.open === 0 && d.vel > 1) { if (d.vel > 3) slams.push(d); d.vel = d.vel > 3 ? -0.9 : 0; } }
        else { d.vel = 0; d.open += (target - d.open) * Math.min(1, dt * 2.2); }
        g.userData.slab.position.y = d.open * (WALL_H - 0.45);
        g.children.forEach(c => { if (c.userData.rod) { c.scale.y = 0.15 + (1 - d.open) * 0.85; c.position.y = WALL_H - 1.2 - (1 - d.open) * 0.7 - 0.1; } });
        g.userData.light.material.color.setHex(d.state === 'locked' ? 0xff2222 : d.state === 'breached' ? 0x555555 : 0x33ff66);
        if (d.state === 'breached') { g.userData.slab.rotation.z = 0.12; g.userData.slab.position.y = WALL_H - 0.6; }
        const n = d.state === 'locked' && d.cut > 0 ? Math.floor(Math.min(1, d.cut) * g.userData.cutN) : 0;
        if (d.state !== 'locked') d.cut = 0;
        g.userData.cuts.forEach(l => l.geometry.setDrawRange(0, Math.floor(l.geometry.index.count * (n / g.userData.cutN) / 3) * 3));
      }
    },
  };
}

// ---------- characters ----------
export function makeGuardMesh(idx) {
  const g = new THREE.Group();
  const L = c => new THREE.MeshLambertMaterial({ color: c });
  const suit = L([0x3d5266, 0x4a5868, 0x3b4c60, 0x505c6a][idx % 4]), vest = L(0x1d252c), pouch = L(0x2a333b);
  const skin = L([0xc69a7a, 0x8d5f43, 0xe0b896, 0x6b4630][idx % 4]), helmet = L(0x161b20), boot = L(0x111316), glove = L(0x1a1d20);
  const refl = new THREE.MeshLambertMaterial({ color: 0xc8d0c0, emissive: 0x1a1d18 });
  const hi = new THREE.MeshBasicMaterial({ color: [0xff5533, 0x33aaff, 0xffcc22, 0x55ff88][idx % 4] });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cap = (r, len) => new THREE.CapsuleGeometry(r, len, 4, 10);
  const mesh = (geo, mat, x, y, z, parent) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  const part = (mat, sx, sy, sz, x, y, z, parent) => { const m = mesh(box, mat, x, y, z, parent); m.scale.set(sx, sy, sz); return m; };
  const hip = new THREE.Group(); hip.position.y = 0.95; g.add(hip);
  part(vest, 0.42, 0.14, 0.26, 0, 0.02, 0, hip); // belt
  part(pouch, 0.1, 0.1, 0.08, 0.17, 0.0, -0.13, hip); part(pouch, 0.1, 0.1, 0.08, -0.17, 0.0, -0.13, hip);
  const legs = [-0.12, 0.12].map(x => {
    const leg = new THREE.Group(); leg.position.set(x, 0, 0); hip.add(leg);
    mesh(cap(0.095, 0.62), suit, 0, -0.42, 0, leg);
    const knee = part(pouch, 0.15, 0.12, 0.05, 0, -0.45, -0.09, leg); knee.rotation.x = 0.1;
    part(boot, 0.15, 0.16, 0.28, 0, -0.86, -0.04, leg);
    return leg;
  });
  const torso = new THREE.Group(); torso.position.y = 0.95; g.add(torso);
  mesh(cap(0.2, 0.32), suit, 0, 0.34, 0, torso).scale.set(1.15, 1, 0.75);
  part(vest, 0.48, 0.44, 0.33, 0, 0.36, 0, torso);
  part(refl, 0.5, 0.045, 0.35, 0, 0.24, 0, torso); part(refl, 0.5, 0.045, 0.35, 0, 0.44, 0, torso);
  for (const x of [-0.13, 0, 0.13]) part(pouch, 0.11, 0.13, 0.06, x, 0.22, -0.18, torso);
  part(hi, 0.1, 0.05, 0.02, 0.15, 0.53, -0.17, torso);
  part(vest, 0.08, 0.15, 0.06, -0.16, 0.5, -0.18, torso); // radio
  part(helmet, 0.012, 0.22, 0.012, -0.18, 0.66, -0.18, torso); // antenna
  part(L(0x2e3b2e), 0.34, 0.38, 0.14, 0, 0.36, 0.22, torso); // back pack
  const head = new THREE.Group(); head.position.y = 0.72; torso.add(head);
  mesh(cap(0.12, 0.08), skin, 0, 0.12, 0, head);
  const helm = mesh(new THREE.SphereGeometry(0.155, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), helmet, 0, 0.17, 0.01, head);
  part(helmet, 0.3, 0.03, 0.34, 0, 0.17, 0.01, head);
  part(new THREE.MeshBasicMaterial({ color: 0x0b0e10 }), 0.2, 0.06, 0.04, 0, 0.13, -0.12, head); // glasses / visor strip
  const arms = [-0.29, 0.29].map(x => {
    const arm = new THREE.Group(); arm.position.set(x, 0.6, 0); torso.add(arm);
    mesh(cap(0.075, 0.42), suit, 0, -0.3, 0, arm);
    mesh(new THREE.SphereGeometry(0.07, 8, 6), glove, 0, -0.6, 0, arm);
    return arm;
  });
  const [armL, armR] = arms, [legL, legR] = legs;
  const torch = new THREE.Group(); torch.position.set(0, -0.6, -0.06); armR.add(torch);
  mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.26, 10), helmet, 0, 0, -0.1, torch).rotation.x = Math.PI / 2;
  const lens = mesh(new THREE.CircleGeometry(0.04, 12), new THREE.MeshBasicMaterial({ color: 0x333333 }), 0, 0, -0.235, torch); lens.rotation.y = Math.PI;
  armR.rotation.x = -1.2;
  g.userData = { legL, legR, armL, armR, torso, head, lens, torch, phase: Math.random() * 6 };
  return g;
}
export function makeOperatorMesh() {
  const g = new THREE.Group();
  const suit = new THREE.MeshLambertMaterial({ color: 0x0d0f12 });
  const strap = new THREE.MeshLambertMaterial({ color: 0x22262b });
  const eye = new THREE.MeshBasicMaterial({ color: 0x55ff77 });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const part = (mat, sx, sy, sz, x, y, z, parent = g) => { const m = new THREE.Mesh(box, mat); m.scale.set(sx, sy, sz); m.position.set(x, y, z); parent.add(m); return m; };
  const hip = new THREE.Group(); hip.position.y = 0.9; g.add(hip);
  const legL = new THREE.Group(); legL.position.x = -0.12; hip.add(legL); part(suit, 0.18, 0.88, 0.2, 0, -0.44, 0, legL);
  const legR = new THREE.Group(); legR.position.x = 0.12; hip.add(legR); part(suit, 0.18, 0.88, 0.2, 0, -0.44, 0, legR);
  const torso = new THREE.Group(); torso.position.y = 0.9; g.add(torso);
  part(suit, 0.44, 0.6, 0.26, 0, 0.3, 0, torso); part(strap, 0.46, 0.08, 0.28, 0, 0.12, 0, torso); part(strap, 0.3, 0.4, 0.14, 0, 0.32, 0.18, torso);
  const head = new THREE.Group(); head.position.y = 0.74; torso.add(head);
  part(suit, 0.25, 0.28, 0.26, 0, 0.12, 0, head);
  part(strap, 0.22, 0.08, 0.1, 0, 0.16, -0.14, head);
  part(eye, 0.06, 0.05, 0.04, -0.06, 0.16, -0.2, head); part(eye, 0.06, 0.05, 0.04, 0.06, 0.16, -0.2, head);
  const armL = new THREE.Group(); armL.position.set(-0.3, 0.58, 0); torso.add(armL); part(suit, 0.14, 0.6, 0.15, 0, -0.3, 0, armL);
  const armR = new THREE.Group(); armR.position.set(0.3, 0.58, 0); torso.add(armR); part(suit, 0.14, 0.6, 0.15, 0, -0.3, 0, armR);
  g.userData = { legL, legR, armL, armR, torso, head, phase: 0 };
  return g;
}
export function animateBody(m, speed, dt, crouch = 0, down = 0) {
  const u = m.userData; u.phase += dt * speed * 3.2;
  const s = Math.min(1, speed / 2.5) * 0.7;
  u.legL.rotation.x = Math.sin(u.phase) * s; u.legR.rotation.x = -Math.sin(u.phase) * s;
  u.armL.rotation.x = -Math.sin(u.phase) * s * 0.8;
  if (!u.torch) u.armR.rotation.x = Math.sin(u.phase) * s * 0.8;
  u.torso.position.y = (u.torch ? 0.95 : 0.9) - crouch * 0.35 + Math.abs(Math.sin(u.phase)) * 0.03 * s;
  u.torso.rotation.x = crouch * 0.35;
  if (down) { m.rotation.x = -Math.PI / 2 * Math.min(1, down); m.position.y += 0.15 * Math.min(1, down); }
}

// shock traps + steam puffs
export function makeTrapMesh(ghost = false) {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0x2a3036, roughness: 0.45, metalness: 0.7 });
  const copper = new THREE.MeshStandardMaterial({ color: 0xc27a3e, roughness: 0.35, metalness: 0.85 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x111316, roughness: 0.9 });
  const base = new THREE.Mesh(new THREE.LatheGeometry([[0, 0], [0.27, 0], [0.3, 0.02], [0.29, 0.05], [0.2, 0.07], [0.12, 0.1], [0.1, 0.13], [0, 0.135]].map(p => new THREE.Vector2(p[0], p[1])), 28), metal);
  const cable = new THREE.Mesh(new THREE.TorusGeometry(0.235, 0.014, 8, 36), rubber); cable.rotation.x = Math.PI / 2; cable.position.y = 0.06;
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), new THREE.MeshBasicMaterial({ color: 0x33ccff })); led.position.y = 0.14;
  g.add(base, cable, led);
  const tips = [];
  for (let k = 0; k < 4; k++) {
    const a = k / 4 * Math.PI * 2 + Math.PI / 4, arm = new THREE.Group(); arm.position.set(Math.cos(a) * 0.16, 0.07, Math.sin(a) * 0.16); arm.rotation.y = -a; g.add(arm);
    const prong = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.16, 8), copper); prong.rotation.z = -0.7; prong.position.set(0.05, 0.06, 0); arm.add(prong);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), copper); tip.position.set(0.105, 0.12, 0); arm.add(tip); tips.push(tip);
  }
  const arcMat = new THREE.LineBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  const arcs = tips.map(() => { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(7 * 3), 3)); const l = new THREE.Line(geo, arcMat); l.frustumCulled = false; g.add(l); return l; });
  if (ghost) g.traverse(o => { if (o.material) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.45; o.material.depthWrite = false; if (o.material.color) o.material.color.lerp(new THREE.Color(0x66ddff), 0.5); } });
  const tmp = new THREE.Vector3();
  g.userData = { led, arcs, tips, update(t, armed, ok) {
    if (ghost) { led.material.color.setHex(ok ? 0x55ff88 : 0xff4433); arcs.forEach(l => l.visible = false); return; }
    led.material.color.setHex(armed ? 0xffaa22 : (Math.sin(t * 6) > 0 ? 0x33ccff : 0x0a3344));
    arcs.forEach((l, i) => {
      l.visible = !armed && Math.random() < 0.18; if (!l.visible) return;
      const p = l.geometry.attributes.position.array, a = tips[i].position, arm = tips[i].parent; tmp.copy(a).applyEuler(arm.rotation).add(arm.position);
      for (let k = 0; k < 7; k++) { const u = k / 6, j = k && k < 6 ? 0.03 : 0; p[k * 3] = tmp.x * (1 - u) + (Math.random() - 0.5) * j; p[k * 3 + 1] = tmp.y * (1 - u) + 0.14 * u + (Math.random() - 0.5) * j; p[k * 3 + 2] = tmp.z * (1 - u) + (Math.random() - 0.5) * j; }
      l.geometry.attributes.position.needsUpdate = true;
    });
  } };
  return g;
}
export function makeDecoyMesh() {
  const g = new THREE.Group();
  const shell = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.08, 6, 12), new THREE.MeshStandardMaterial({ color: 0x3b4148, roughness: 0.5, metalness: 0.5 })); shell.rotation.z = Math.PI / 2; shell.position.y = 0.04; g.add(shell);
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.037, 0.006, 6, 16), new THREE.MeshStandardMaterial({ color: 0xe0a020, roughness: 0.6 })); band.rotation.y = Math.PI / 2; band.position.y = 0.04; g.add(band);
  const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.14, 5), new THREE.MeshStandardMaterial({ color: 0x111111 })); ant.position.set(0.05, 0.1, 0); ant.rotation.z = -0.3; g.add(ant);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3322 })); led.position.set(-0.02, 0.078, 0); g.add(led);
  g.userData.led = led; return g;
}
export function makeSteam(scene) {
  // billowy cloud texture (layered noise in a soft disc)
  const tex = (() => {
    const s = 64, data = new Uint8Array(s * s * 4), n1 = valueNoise(64, 6, 5), n2 = valueNoise(64, 16, 9);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const d = Math.hypot(x - 32, y - 32) / 32, base = Math.max(0, 1 - d), cl = n1(x, y) * 0.65 + n2(x, y) * 0.35, a = Math.max(0, base * base * (0.45 + cl * 0.9)); const i = (y * s + x) * 4; data[i] = data[i + 1] = data[i + 2] = 240; data[i + 3] = Math.min(255, Math.floor(a * 255)); }
    const t = new THREE.DataTexture(data, s, s, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
  })();
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.35, depthWrite: false });
  const puffs = [];
  for (let i = 0; i < 110; i++) { const s = new THREE.Sprite(mat.clone()); s.visible = false; scene.add(s); puffs.push({ s, life: 0 }); }
  const tint = new THREE.Color();
  return {
    // a soft cloud drifting up, tinted by the light it sits in
    emit(x, y, z, col = 0xe8eef2) {
      const p = puffs.find(p => p.life <= 0); if (!p) return;
      p.life = p.max = 2.5 + Math.random(); p.s.visible = true; p.s.position.set(x + (Math.random() - 0.5) * 2, y, z + (Math.random() - 0.5) * 2);
      p.v = new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.4 + Math.random() * 0.5, (Math.random() - 0.5) * 0.8); p.s.scale.setScalar(1.5); p.spin = (Math.random() - 0.5) * 0.8; p.drag = 0;
      p.s.material.rotation = Math.random() * 6; p.s.material.color.copy(tint.setHex(col)); p.peak = 0.35;
    },
    // a hard jet out of a burst pipe that slows and balloons
    jet(x, y, z, dx, dz, col = 0xe8eef2) {
      const p = puffs.find(p => p.life <= 0); if (!p) return;
      p.life = p.max = 1.6 + Math.random() * 0.6; p.s.visible = true; p.s.position.set(x, y, z);
      const sp = 4 + Math.random() * 2; p.v = new THREE.Vector3(dx * sp + (Math.random() - 0.5) * 0.8, 0.3 + Math.random() * 0.4, dz * sp + (Math.random() - 0.5) * 0.8); p.s.scale.setScalar(0.35); p.spin = (Math.random() - 0.5) * 2; p.drag = 2.2;
      p.s.material.rotation = Math.random() * 6; p.s.material.color.copy(tint.setHex(col)); p.peak = 0.5;
    },
    update(dt) {
      for (const p of puffs) if (p.life > 0) {
        p.life -= dt; if (p.drag) { p.v.x *= Math.exp(-p.drag * dt); p.v.z *= Math.exp(-p.drag * dt); p.v.y += dt * 0.5; }
        p.s.position.addScaledVector(p.v, dt); p.s.scale.multiplyScalar(1 + dt * (p.drag ? 1.4 : 0.6)); p.s.material.rotation += p.spin * dt;
        const age = 1 - p.life / p.max; p.s.material.opacity = Math.max(0, Math.min(p.peak, age * 4 * p.peak, p.life * 0.25));
        if (p.life <= 0) p.s.visible = false;
      }
    },
  };
}

export function makeSparks(scene) {
  const N = 240, pos = new Float32Array(N * 3), vel = new Float32Array(N * 3), life = new Float32Array(N);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ color: 0xffc860, size: 0.07, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; scene.add(pts);
  let next = 0;
  for (let i = 0; i < N; i++) pos[i * 3 + 1] = -999;
  return {
    burst(x, y, z, n = 30) {
      for (let k = 0; k < n; k++) {
        const i = next; next = (next + 1) % N;
        pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
        vel[i * 3] = (Math.random() - 0.5) * 4; vel[i * 3 + 1] = Math.random() * 2; vel[i * 3 + 2] = (Math.random() - 0.5) * 4; life[i] = 0.6 + Math.random() * 0.8;
      }
    },
    update(dt) {
      for (let i = 0; i < N; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt; vel[i * 3 + 1] -= 9 * dt;
        pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
        if (life[i] <= 0) pos[i * 3 + 1] = -999;
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}

// leaking pipes: thin falling water streams with splash rings on the Turbine Hall floor
export function makeLeaks(scene, spots) {
  const group = new THREE.Group(); scene.add(group);
  const N = 60, geo = new THREE.BufferGeometry(), pos = new Float32Array(N * 3), seeds = [];
  for (let i = 0; i < N; i++) { const s = spots[i % spots.length]; seeds.push({ s, t: Math.random() }); }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x9cc8e8, size: 0.05, transparent: true, opacity: 0.8, depthWrite: false })); pts.frustumCulled = false; group.add(pts);
  return {
    group,
    update(dt) {
      seeds.forEach((d, i) => { d.t = (d.t + dt * 1.4) % 1; const y = d.s.y0 + 3.2 - d.t * d.t * 3.2; pos[i * 3] = d.s.x + Math.sin(i) * 0.03; pos[i * 3 + 1] = y; pos[i * 3 + 2] = d.s.z + Math.cos(i) * 0.03; });
      geo.attributes.position.needsUpdate = true;
    },
  };
}

export function makeDust(scene) {
  const N = 160, pos = new Float32Array(N * 3), vel = new Float32Array(N * 3), life = new Float32Array(N), max = new Float32Array(N), alpha = new Float32Array(N), size = new Float32Array(N);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1)); geo.setAttribute('psize', new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: glowTex() }, scale: { value: 500 } }, transparent: true, depthWrite: false,
    vertexShader: 'attribute float alpha; attribute float psize; varying float vA; uniform float scale; void main(){ vA = alpha; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = psize * scale / max(0.1, -mv.z); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform sampler2D map; varying float vA; void main(){ vec4 c = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vec3(0.55,0.52,0.47), c.a * vA); }',
  });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; scene.add(pts);
  let next = 0; for (let i = 0; i < N; i++) pos[i * 3 + 1] = -999;
  return {
    puff(x, y, z, n = 14, spread = 1, strength = 0.5) {
      for (let k = 0; k < n; k++) {
        const i = next; next = (next + 1) % N; const a = Math.random() * Math.PI * 2, r = Math.random() * spread;
        pos[i * 3] = x + Math.cos(a) * r * 0.4; pos[i * 3 + 1] = y + Math.random() * 0.15; pos[i * 3 + 2] = z + Math.sin(a) * r * 0.4;
        vel[i * 3] = Math.cos(a) * (0.6 + Math.random()) * spread; vel[i * 3 + 1] = 0.15 + Math.random() * 0.5; vel[i * 3 + 2] = Math.sin(a) * (0.6 + Math.random()) * spread;
        max[i] = life[i] = 1.2 + Math.random() * 1.2; alpha[i] = strength; size[i] = 0.25 + Math.random() * 0.3;
      }
    },
    update(dt) {
      for (let i = 0; i < N; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt; const k = life[i] / max[i];
        vel[i * 3] *= Math.pow(0.2, dt); vel[i * 3 + 2] *= Math.pow(0.2, dt); vel[i * 3 + 1] *= Math.pow(0.5, dt);
        pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
        size[i] += dt * 0.5; alpha[i] = Math.max(0, alpha[i] * (k < 0.5 ? 0.97 : 1)) * (k > 0 ? 1 : 0);
        if (life[i] <= 0) { pos[i * 3 + 1] = -999; alpha[i] = 0; }
      }
      geo.attributes.position.needsUpdate = true; geo.attributes.alpha.needsUpdate = true; geo.attributes.psize.needsUpdate = true;
    },
  };
}

// wet footprints: a small pool of boot-print decals that dry out over time
export function makePrints(scene) {
  const sh = new THREE.Shape(); // boot sole outline
  sh.moveTo(0, -0.14); sh.quadraticCurveTo(0.05, -0.14, 0.05, -0.07); sh.lineTo(0.045, -0.01); sh.quadraticCurveTo(0.06, 0.06, 0.04, 0.12); sh.quadraticCurveTo(0, 0.16, -0.04, 0.12); sh.quadraticCurveTo(-0.06, 0.06, -0.045, -0.01); sh.lineTo(-0.05, -0.07); sh.quadraticCurveTo(-0.05, -0.14, 0, -0.14);
  const geo = new THREE.ShapeGeometry(sh, 6); geo.rotateX(-Math.PI / 2);
  const pool = Array.from({ length: 40 }, () => { const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x030405, roughness: 0.08, metalness: 0.3, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, side: THREE.DoubleSide })); m.visible = false; m.renderOrder = 2; scene.add(m); return m; });
  return {
    update(prints, f, now) {
      pool.forEach((m, i) => { const p = prints[prints.length - 1 - i]; if (!p || p.f !== f) { m.visible = false; return; }
        const age = now - p.t; m.visible = age < 25; m.position.set(p.x, f * FH + 0.013, p.z); m.rotation.y = p.yaw; m.scale.set(p.left ? -1.25 : 1.25, 1, 1.25);
        m.material.opacity = Math.max(0, 0.95 * (0.45 + 0.55 * p.wet) * Math.min(1, (1 - age / 25) * 1.6)); });
    },
  };
}

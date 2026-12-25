import * as THREE from 'three';
import { W, H, C, FH, WALL_H, FLOORS, cell, doors, zoneName, toCell, cellCenter, elevator, breakers, doorAt, speakers, lockers, loadMap, mapDef, MAP_IDS, los, puddleAt, ladders, cameras } from './map.js';
import { makeHuman, animateHuman } from './characters.js';
import { buildWorld, makeTrapMesh, makeDecoyMesh, makeSteam, makeSparks, makeLeaks, makeDust, makePrints } from './world.js';
import { createGame } from './game.js';
import { createTablet } from './tablet.js';
import { audio } from './audio.js';
import { net, CALLS } from './net.js';
import { FX, initFX, buildAO, Post, Mirror } from './fx.js';
import { grid } from './map.js';

const $ = id => document.getElementById(id);
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const ang = a => Math.atan2(Math.sin(a), Math.cos(a));
// graphics tier: desktop gets everything; phones and the Quest headset get lighter versions so frame rate holds
const isQuest = /OculusBrowser|Quest|Pacific/i.test(navigator.userAgent || '');
const fxTier = (() => { try { const q = new URLSearchParams(window.location.search).get('gfx'); if (q === 'high' || q === 'low' || q === 'vr') return q; } catch (e) { } return isQuest ? 'vr' : isTouch ? 'low' : 'high'; })();
initFX(fxTier);

// ---------- renderer ----------
const renderer = new THREE.WebGLRenderer({ antialias: !isTouch, powerPreference: 'high-performance' });
let pixelRatio = Math.min(devicePixelRatio || 1, isTouch ? 1.25 : 1.75);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
renderer.xr.enabled = true;
const quality = { shadows: fxTier === 'high', hi: fxTier === 'high' };
renderer.shadowMap.enabled = quality.shadows; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('view').appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x020304);
scene.fog = new THREE.FogExp2(0x020304, 0.03);
const camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, 0.05, 120);
const rig = new THREE.Group(); rig.add(camera); scene.add(rig);
const post = new Post(renderer), mirror = fxTier === 'high' ? new Mirror(renderer) : null;
// soft directional key light: a broad overhead wash on the player's floor that casts soft shadows of people, props and walls (desktop)
const keyL = new THREE.DirectionalLight(0xffe0b8, 0); scene.add(keyL, keyL.target);
if (quality.shadows) { keyL.castShadow = true; const sc = keyL.shadow.camera; keyL.shadow.mapSize.set(2048, 2048); sc.left = sc.bottom = -13; sc.right = sc.top = 13; sc.near = 0.05; sc.far = 7; sc.updateProjectionMatrix(); keyL.shadow.bias = -0.0006; keyL.shadow.normalBias = 0.03; }
let keyK = 0, aoMap = null, waterT = 0; window.__ucfx = { mirror, post, FX, keyL };
function afterWorld() { aoMap = buildAO(grid, W, H, FLOORS, C, (f, x, y) => x < 0 || y < 0 || x >= W || y >= H || !grid[f] || grid[f][y][x] === '#'); waterT = 0; }
function updateFX(dt, t, p, zst) {
  FX.time.value = t;
  // key light follows the player, snapped to shadow texels so edges don't shimmer
  const want = !zst ? 0.35 : zst.power === 'on' ? 0.55 : zst.power === 'emer' ? 0.1 : 0.03; keyK += (want - keyK) * Math.min(1, dt * 3); keyL.intensity = keyK;
  keyL.color.setHex(zst && zst.power === 'emer' ? 0xff6a4a : 0xffe0b8);
  const fy = p.f * FH, snap = 26 / 2048, cx = Math.round(p.x / snap) * snap, cz = Math.round(p.z / snap) * snap;
  keyL.position.set(cx + 0.9, fy + 3.3, cz + 0.6); keyL.target.position.set(cx, fy, cz); keyL.target.updateMatrixWorld();
  // caustics: the nearest pools of standing water on this floor throw rippling light onto the floor and walls around them
  waterT -= dt; if (waterT <= 0) { waterT = 0.5; const near = (world.puddleMeshes || []).filter(m => Math.abs(m.position.y - fy) < 1).map(m => [m, Math.hypot(m.position.x - p.x, m.position.z - p.z)]).sort((a, b) => a[1] - b[1]).slice(0, 8);
    FX.water.value.forEach((v, i) => { const n = near[i]; if (n) { const m = n[0], g = m.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); v.set(m.position.x, m.position.y, m.position.z, g.boundingSphere.radius * 1.9); } else v.set(0, -99, 0, 0); }); }
}
const onResize = () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
// keep the sideways field of view sensible on very wide (landscape phone) and very tall (portrait) screens
function baseFov() { const a = camera.aspect || 1.6, d = Math.PI / 180, h = 2 * Math.atan(Math.tan(37 * d) * a) / d; if (h > 108) return 2 * Math.atan(Math.tan(54 * d) / a) / d; if (h < 72) return Math.min(100, 2 * Math.atan(Math.tan(36 * d) / a) / d); return 74; }
addEventListener('resize', onResize);
addEventListener('orientationchange', () => { setTimeout(onResize, 120); setTimeout(onResize, 500); }); // iOS reports the new size a moment late

let worldRoot = new THREE.Group(); scene.add(worldRoot);
let world = buildWorld(worldRoot, quality); afterWorld();
// image-based reflections: a soft industrial interior (strip lights overhead, dim panelled walls, a dark floor),
// prefiltered once so metal, floor plates, visors and gear pick up sheen; it dims when a room loses power
const envRT = (() => {
  try {
    const w = 128, h = 64, d = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const e = y / (h - 1), az = x / w, i = (y * w + x) * 4; let r, g, b;
      if (e > 0.74) { const strip = Math.pow(Math.max(0, Math.cos(az * Math.PI * 2 * 6)), 40) * (e > 0.8 && e < 0.93 ? 1 : 0); const c = 18 + strip * 237; r = c; g = c * 0.97; b = c * 0.9; }
      else if (e > 0.42) { const panel = (x % 16 < 1 ? 0.6 : 1) * (0.8 + 0.2 * Math.sin(az * 40)); const c = 46 * panel + (e > 0.66 ? 22 : 0); r = c * 0.95; g = c; b = c * 1.05; if (Math.abs(az - 0.31) < 0.012 && Math.abs(e - 0.6) < 0.03) { r = 30; g = 200; b = 90; } if (Math.abs(az - 0.77) < 0.01 && Math.abs(e - 0.55) < 0.025) { r = 200; g = 90; b = 30; } }
      else { const c = 10 + 8 * e; r = g = b = c; }
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
    }
    const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
    const pm = new THREE.PMREMGenerator(renderer); const rt = pm.fromEquirectangular(t); pm.dispose(); t.dispose(); return rt;
  } catch (e) { return null; }
})();
if (envRT) scene.environment = envRT.texture;
const envMats = []; const envSeen = new WeakSet(); let envK = 1, envScanT = 0;
function envScan() { // register new materials with a strength that suits them: shiny metal most, cloth and skin least
  scene.traverse(o => { const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const m of ms) { if (!m || envSeen.has(m)) continue; envSeen.add(m); if (!m.isMeshStandardMaterial || m.envMap) continue; const base = m.metalness >= 0.5 ? 1.2 : m.metalness >= 0.25 ? 0.8 : m.roughness < 0.5 ? 0.5 : 0.22; envMats.push([m, base]); m.envMapIntensity = base * envK; } });
}
const steam = makeSteam(scene);
const sparks = makeSparks(scene);
const dust = makeDust(scene);
const prints = makePrints(scene);
audio.setOcclusion((x, z, f) => G && !los(f, G.player.x, G.player.z, x, z));
const leakSpots = () => mapDef.leaks.filter(([x, y]) => cell(0, x, y) === '.').map(([x, y]) => ({ x: cellCenter(x) + 0.6, z: cellCenter(y) - 0.4, y0: 0 }));
let leaks = makeLeaks(worldRoot, leakSpots());
function setMap(id) {
  if (id === mapDef.id) return;
  loadMap(id);
  scene.remove(worldRoot); worldRoot.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  worldRoot = new THREE.Group(); scene.add(worldRoot);
  world = buildWorld(worldRoot, quality); afterWorld(); leaks = makeLeaks(worldRoot, leakSpots()); envMats.length = 0;
  try { localStorage.setItem('uc-map', id); } catch (e) { }
  menuMapText();
}
function menuMapText() {
  document.querySelectorAll('[data-map]').forEach(b => b.classList.toggle('on', b.dataset.map === mapDef.id));
  $('kicker').textContent = { ship: 'MV Grey Heron · North Atlantic · 03:40 AM', rig: 'Blackwater Platform · 140 miles offshore · 01:55 AM', dam: 'Kestrel Falls Hydro Station · 02:14 AM' }[mapDef.id];
}
const pingMesh = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.55, 24), new THREE.MeshBasicMaterial({ color: 0x4aa8ff, transparent: true, opacity: 0.8, depthWrite: false })); pingMesh.rotation.x = -Math.PI / 2; pingMesh.visible = false; scene.add(pingMesh);
const hands = new THREE.Group(); camera.add(hands);
{
  // fabric weave normal map for sleeves and gloves
  const weave = (() => { const n = 64, d = new Uint8Array(n * n * 4); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = (y * n + x) * 4, a = Math.sin(x * 1.6) * (y % 4 < 2 ? 1 : -1), b2 = Math.sin(y * 1.6) * (x % 4 < 2 ? 1 : -1); d[i] = 128 + a * 40; d[i + 1] = 128 + b2 * 40; d[i + 2] = 230; d[i + 3] = 255; } const tx = new THREE.DataTexture(d, n, n); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(9, 9); tx.needsUpdate = true; return tx; })();
  const glove = new THREE.MeshStandardMaterial({ color: 0x1b1e22, roughness: 0.72, normalMap: weave, normalScale: new THREE.Vector2(0.35, 0.35) });
  const leather = new THREE.MeshStandardMaterial({ color: 0x24282c, roughness: 0.45, metalness: 0.05 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x101316, roughness: 0.95, normalMap: weave, normalScale: new THREE.Vector2(0.35, 0.35) });
  const cuffM = new THREE.MeshStandardMaterial({ color: 0x23282d, roughness: 0.6 });
  const armor = new THREE.MeshStandardMaterial({ color: 0x2c3237, roughness: 0.35, metalness: 0.35 });
  const reflM = new THREE.MeshStandardMaterial({ color: 0xd8ded0, roughness: 0.4, emissive: 0x2a2d26 });
  const mk = (geo, mat, x, y, z, p) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); p.add(m); return m; };
  const cap = (r, l, rs = 12) => new THREE.CapsuleGeometry(r, l, 6, rs);
  const lathe = (pts, seg = 20) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg);
  const rrect = (w, h, r) => { const sh = new THREE.Shape(), x = -w / 2, y = -h / 2; sh.moveTo(x + r, y); sh.lineTo(x + w - r, y); sh.quadraticCurveTo(x + w, y, x + w, y + r); sh.lineTo(x + w, y + h - r); sh.quadraticCurveTo(x + w, y + h, x + w - r, y + h); sh.lineTo(x + r, y + h); sh.quadraticCurveTo(x, y + h, x, y + h - r); sh.lineTo(x, y + r); sh.quadraticCurveTo(x, y, x + r, y); return sh; };
  // sleeve: one lathed tube with the cloth folds pushed into it. The folds run on a slant and break up round
  // the arm (they never close into rings), crowd together where the sleeve bunches at the glove, and a seam runs
  // along the underside. Lathe y runs from the elbow (-0.13) to the wrist end (+0.16).
  const sleeveCache = {};
  const sleeveGeo = (side) => sleeveCache[side] || (sleeveCache[side] = (() => {
    const prof = [[-0.13, 0.03], [-0.1, 0.04], [0.0, 0.044], [0.1, 0.046], [0.16, 0.048]], pts = [new THREE.Vector2(0, -0.131)];
    for (let i = 0; i <= 40; i++) { const y = -0.128 + i * (0.288 / 40); let r = 0.03; for (let k = 0; k < prof.length - 1; k++) if (y >= prof[k][0] && y <= prof[k + 1][0]) { const t = (y - prof[k][0]) / (prof[k + 1][0] - prof[k][0]); r = prof[k][1] + (prof[k + 1][1] - prof[k][1]) * t * t * (3 - 2 * t); } pts.push(new THREE.Vector2(r, y)); }
    pts.push(new THREE.Vector2(0, 0.17));
    const g = new THREE.LatheGeometry(pts, 36), q = g.attributes.position;
    for (let i = 0; i < q.count; i++) { const x = q.getX(i), y = q.getY(i), z = q.getZ(i), r = Math.hypot(x, z); if (r < 1e-4) continue;
      const a = Math.atan2(x, z) * side, near = Math.max(0, Math.min(1, (y + 0.06) / 0.2));
      const fold = Math.sin(y * 70 + 1.6 * Math.sin(a * 2 + 0.7) + a * 0.9) * (0.55 + 0.45 * Math.sin(a * 3 + y * 20)), crease = Math.sin(y * 150 + a * 2.3) * 0.25;
      const seam = -0.0018 * Math.exp(-Math.pow((Math.abs(a) - Math.PI) / 0.06, 2) * 1) ;
      const d = (0.0024 + 0.0072 * near) * (fold + crease * near) + seam;
      q.setX(i, x * (1 + d / r)); q.setZ(i, z * (1 + d / r)); }
    g.computeVertexNormals(); return g; })());
  // one gloved hand and forearm: a sleeve with folds, a cuff, a padded palm with knuckle armour,
  // four fingers of three joints each and a two-joint thumb. fingers come back for animation.
  function makeHand(side) {
    const H = new THREE.Group();
    const fore = mk(sleeveGeo(side), sleeve, 0, 0, 0.17, H); fore.rotation.x = -Math.PI / 2; fore.scale.set(1, 1, 0.82);
    const cuff = mk(new THREE.CylinderGeometry(0.039, 0.036, 0.034, 18, 1, true), cuffM, 0, 0, 0.045, H); cuff.rotation.x = Math.PI / 2; cuff.material.side = THREE.DoubleSide; cuff.scale.set(1, 1, 0.84);
    const band = mk(new THREE.TorusGeometry(0.038, 0.003, 4, 20), reflM, 0, 0, 0.034, H); band.scale.set(1, 0.84, 1); band.visible = false;
    const wrist = mk(cap(0.03, 0.03), glove, 0, 0, 0.018, H); wrist.rotation.x = Math.PI / 2; wrist.scale.set(1.12, 1, 0.75);
    // palm: sculpted, broad and squared at the knuckles, narrower at the wrist, a flat back, a padded palm
    // (underneath, -y) with a thumb mound, and a leather patch moulded over the palm pad
    const palmGeo = (inflate) => { const g = new THREE.SphereGeometry(1, 24, 16), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const r0 = Math.hypot(x, y), r1 = Math.pow(Math.max(0, 1 - Math.abs(z) ** 4), 0.25); if (r0 > 1e-5) { x *= r1 / r0; y *= r1 / r0; }
        const w = 0.036 * (0.82 + 0.18 * (1 - (z + 1) / 2)), under = y < 0;
        let yy = y * (under ? 0.0145 : 0.0105) * (1 - 0.25 * Math.abs(x) ** 3);
        if (under) yy += 0.006 * Math.exp(-(((x * side + 0.55) / 0.35) ** 2) - (((z - 0.15) / 0.55) ** 2)) * y; // thumb mound
        p.setXYZ(i, x * w * inflate, yy * inflate, z * 0.04 * inflate); }
      g.computeVertexNormals(); return g; };
    mk(palmGeo(1), glove, 0, 0.0, -0.03, H);
    { const pad = mk(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45), leather, 0, -0.004, -0.032, H); pad.scale.set(0.027, 0.0125, 0.03); }
    // knuckle armour: a moulded plate and four studs
    // knuckle guard: a rounded bar across the knuckle row with a raised bump over each knuckle, and a moulded
    // shell hugging the back of the hand (both curved, so nothing reads as a flat plate)
    const kn = mk(cap(0.0085, 0.05, 8), armor, 0, 0.011, -0.06, H); kn.rotation.z = Math.PI / 2; kn.scale.set(0.75, 1, 1.25);
    for (let k = 0; k < 4; k++) mk(new THREE.SphereGeometry(0.0078, 10, 8), armor, (k - 1.5) * 0.0185 * side, 0.0155, -0.061 + Math.abs(k - 1.5) * 0.003, H).scale.set(1, 0.65, 1.1);
    const back = mk(new THREE.SphereGeometry(1, 18, 8, 0, Math.PI * 2, 0, Math.PI * 0.32), armor, 0, 0.004, -0.028, H); back.scale.set(0.029, 0.014, 0.024);
    const fingers = [];
    for (let k = 0; k < 4; k++) {
      const len = [0.042, 0.048, 0.045, 0.035][k], r = [0.0092, 0.0096, 0.0092, 0.0082][k];
      let par = new THREE.Group(); par.position.set((k - 1.5) * 0.0185 * side, 0.002, -0.068 + Math.abs(k - 1.5) * 0.004); par.rotation.y = (k - 1.5) * 0.05 * side; H.add(par);
      const segs = [par];
      mk(new THREE.SphereGeometry(r * 1.15, 10, 8), glove, 0, 0, 0, par);
      for (let j = 0; j < 3; j++) {
        const L = len * [0.45, 0.3, 0.25][j], rr = r * (1 - j * 0.1);
        mk(cap(rr, L, 8), glove, 0, 0, -L / 2 - 0.003, par).rotation.x = Math.PI / 2;
        if (j === 0) mk(new THREE.SphereGeometry(rr * 0.9, 8, 6), armor, 0, rr * 0.75, -L * 0.45, par).scale.set(1, 0.5, 1.4);
        if (j < 2) { const nx = new THREE.Group(); nx.position.z = -L - 0.006; par.add(nx); mk(new THREE.SphereGeometry(rr * 0.95, 8, 6), glove, 0, 0, 0, nx); par = nx; segs.push(par); }
      }
      fingers.push(segs);
    }
    const tb = new THREE.Group(); tb.position.set(-0.034 * side, -0.008, -0.022); tb.rotation.set(-0.3, 0.75 * side, 0.2 * side); H.add(tb);
    mk(new THREE.SphereGeometry(0.014, 10, 8), glove, 0, 0, 0, tb).scale.set(1, 0.8, 1.3);
    mk(cap(0.0105, 0.024, 8), glove, 0, 0, -0.018, tb).rotation.x = Math.PI / 2;
    const tb2 = new THREE.Group(); tb2.position.z = -0.034; tb.add(tb2);
    mk(cap(0.0095, 0.018, 8), glove, 0, 0, -0.012, tb2).rotation.x = Math.PI / 2;
    H.userData = { fingers, tb, tb2, band, curl: 0.4 };
    return H;
  }
  function curlHand(H, curl, spread = 0, dt = 1) {
    const u = H.userData; u.curl += (curl - u.curl) * Math.min(1, dt);
    u.fingers.forEach((segs, k) => segs.forEach((g, j) => { g.rotation.x = -u.curl * [1.0, 1.25, 0.95][j] * (1 + (k - 1.5) * 0.05); if (j === 0) g.rotation.y = (k - 1.5) * (0.05 + spread * 0.12) * (H.userData.side || 1); }));
    u.tb.rotation.x = -0.3 - u.curl * 0.45; u.tb2.rotation.x = -u.curl * 0.8;
  }
  // left: holds the grid tablet, with a wrist unit on the forearm (Operator)
  const L = new THREE.Group(); L.position.set(-0.2, -0.25, -0.4); L.rotation.set(0.55, 0.3, 0.1); hands.add(L);
  const lh = makeHand(-1); lh.rotation.z = -0.4; lh.userData.side = -1; L.add(lh);
  const wu = new THREE.Group(); wu.position.set(0, 0.043, 0.12); lh.add(wu);
  mk(new THREE.ExtrudeGeometry(rrect(0.05, 0.075, 0.01), { depth: 0.008, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2 }), armor, 0, 0, 0, wu).rotation.x = -Math.PI / 2;
  const wuTex = (() => { const w = 32, h = 48, d = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, gridl = x % 8 === 0 || y % 8 === 0, edge = x < 2 || y < 2 || x > w - 3 || y > h - 3, bar = y > h - 9 && y < h - 4 && x > 4 && x < 4 + ((x * 7) % 3 + 18), blip = Math.hypot(x - 20, y - 18) < 2.5, ring = Math.abs(Math.hypot(x - 16, y - 22) - 11) < 0.7; const v = blip ? 255 : bar ? 170 : ring ? 120 : gridl ? 70 : edge ? 90 : 30; d[i] = v * 0.4; d[i + 1] = v; d[i + 2] = v * 0.55; d[i + 3] = 255; } const tx = new THREE.DataTexture(d, w, h); tx.needsUpdate = true; return tx; })();
  const wuScr = mk(new THREE.PlaneGeometry(0.04, 0.058), new THREE.MeshBasicMaterial({ color: 0xffffff, map: wuTex }), 0, 0.0125, 0, wu); wuScr.rotation.x = -Math.PI / 2;
  for (const z of [-0.025, 0.025]) { const st = mk(new THREE.TorusGeometry(0.046, 0.005, 4, 22), cuffM, 0, -0.03, z, wu); st.scale.set(1, 0.85, 1); }
  const shape = rrect(0.17, 0.11, 0.012);
  const padGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.01, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 3 });
  const pad = mk(padGeo, new THREE.MeshStandardMaterial({ color: 0x2a3036, roughness: 0.45, metalness: 0.3 }), 0.07, 0.035, -0.05, L); pad.rotation.x = -0.95;
  const screenMat = new THREE.MeshBasicMaterial({ color: 0x9aa6a0 });
  const scr = mk(new THREE.PlaneGeometry(0.152, 0.092), screenMat, 0.07, 0.0405 + 0.012 * Math.sin(0.95), -0.05 + 0.012 * Math.cos(0.95) * -1, L); scr.rotation.x = -0.95;
  { // rugged case: rubber corner bumpers, a raised bezel round the screen, side keys, a hand strap on the back
    const padG = new THREE.Group(); padG.position.copy(pad.position); padG.rotation.copy(pad.rotation); L.add(padG); pad.userData.caseG = padG;
    const rub = new THREE.MeshStandardMaterial({ color: 0x15181b, roughness: 0.9 });
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const b = mk(new THREE.SphereGeometry(0.016, 14, 10), rub, sx * 0.08, sy * 0.05, 0.0055, padG); b.scale.set(1, 1, 0.62); }
    const bz = rrect(0.168, 0.106, 0.01); bz.holes.push(rrect(0.154, 0.094, 0.006));
    mk(new THREE.ExtrudeGeometry(bz, { depth: 0.0025, bevelEnabled: true, bevelThickness: 0.001, bevelSize: 0.001, bevelSegments: 2 }), rub, 0, 0, 0.0125, padG);
    for (const y of [0.022, 0, -0.022]) { const k = mk(cap(0.0035, 0.009, 6), rub, 0.0875, y, 0.005, padG); }
    const strap = mk(new THREE.ExtrudeGeometry(rrect(0.11, 0.026, 0.008), { depth: 0.004, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2 }), new THREE.MeshStandardMaterial({ color: 0x1e2226, roughness: 0.95 }), 0, 0, -0.009, padG);
    const ant = mk(cap(0.0045, 0.018, 8), rub, -0.06, 0.062, 0.005, padG); ant.rotation.z = 0.05;
  }
  // right: free hand (Operator) or flashlight (Security)
  const R = new THREE.Group(); R.position.set(0.22, -0.25, -0.38); R.rotation.set(-0.45, -0.25, -0.1); hands.add(R);
  const rh2 = makeHand(1); rh2.rotation.z = 0.3; rh2.userData.side = 1; R.add(rh2);
  const torchR = new THREE.Group(); torchR.position.set(0, 0.01, -0.06); R.add(torchR);
  // flashlight: knurled body, tail switch, wide head with a bezel and a reflector behind the lens
  const alu = new THREE.MeshStandardMaterial({ color: 0x1d2226, roughness: 0.4, metalness: 0.6 });
  const tpts = [[0, 0.1], [0.017, 0.1], [0.019, 0.094]]; for (let k = 0; k < 12; k++) { const y = 0.085 - k * 0.009; tpts.push([0.0205, y + 0.003], [0.0185, y]); } tpts.push([0.019, -0.03], [0.026, -0.06], [0.029, -0.095], [0.029, -0.1], [0.024, -0.1]);
  const tb = mk(lathe(tpts, 18), alu, 0, 0, -0.05, torchR); tb.rotation.x = Math.PI / 2;
  const tl = mk(new THREE.CircleGeometry(0.024, 18), new THREE.MeshBasicMaterial({ color: 0xfff3d0 }), 0, 0, -0.151, torchR); tl.rotation.y = Math.PI;
  mk(new THREE.TorusGeometry(0.0265, 0.003, 5, 20), new THREE.MeshStandardMaterial({ color: 0x3a4046, roughness: 0.3, metalness: 0.8 }), 0, 0, -0.151, torchR);
  mk(new THREE.CylinderGeometry(0.008, 0.008, 0.008, 10), new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.8 }), 0, 0, 0.052, torchR).rotation.x = Math.PI / 2;
  const clip = mk(cap(0.0032, 0.064, 6), alu, 0, 0.0215, 0.0, torchR); clip.rotation.x = Math.PI / 2; clip.scale.set(1.5, 1, 0.45); // pocket clip
  { // head detail: a polished reflector bowl around a small LED, a toothed strike bezel, a rubber tail boot and a lanyard ring
    tl.scale.setScalar(0.42);
    const refl = mk(lathe([[0.0098, -0.087], [0.016, -0.094], [0.0235, -0.1]], 22), new THREE.MeshStandardMaterial({ color: 0xd8dde2, roughness: 0.12, metalness: 1, side: THREE.DoubleSide }), 0, 0, -0.0505, torchR); refl.rotation.x = Math.PI / 2;
    const lensRing = mk(new THREE.RingGeometry(0.0236, 0.0262, 22), new THREE.MeshStandardMaterial({ color: 0x0c0e10, roughness: 0.4 }), 0, 0, -0.1508, torchR); lensRing.rotation.y = Math.PI;
    const bezM = new THREE.MeshStandardMaterial({ color: 0x2b3137, roughness: 0.35, metalness: 0.8 });
    for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2, t = mk(cap(0.0028, 0.005, 6), bezM, Math.cos(a) * 0.0268, Math.sin(a) * 0.0268, -0.1535, torchR); t.rotation.x = Math.PI / 2; t.scale.set(1.5, 1, 0.8); t.rotation.z = a; }
    const boot = mk(new THREE.SphereGeometry(0.0105, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x0b0c0d, roughness: 0.85 }), 0, 0, 0.055, torchR); boot.rotation.x = Math.PI / 2; boot.scale.set(1, 0.7, 1);
    const lan = mk(new THREE.TorusGeometry(0.008, 0.0016, 5, 14), alu, 0, -0.017, 0.054, torchR); lan.rotation.y = Math.PI / 2;
  }
  // Security's handheld radio, raised in the left hand when calling out to the team
  const radioFP = new THREE.Group(); radioFP.position.set(0.006, 0.03, -0.055); radioFP.rotation.set(-0.15, 0, 0.35); L.add(radioFP); radioFP.visible = false;
  { const body = new THREE.MeshStandardMaterial({ color: 0x1c2024, roughness: 0.55, metalness: 0.1 }), rub = new THREE.MeshStandardMaterial({ color: 0x0f1113, roughness: 0.9 });
    const bg = new THREE.ExtrudeGeometry(rrect(0.05, 0.105, 0.013), { depth: 0.02, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 4, curveSegments: 6 }); bg.translate(0, 0, -0.01);
    mk(bg, body, 0, 0, 0, radioFP);
    const ant = mk(new THREE.CylinderGeometry(0.0052, 0.0068, 0.062, 10), rub, -0.014, 0.083, 0, radioFP); mk(new THREE.SphereGeometry(0.0062, 10, 8), rub, 0, 0.032, 0, ant);
    const knob = mk(new THREE.CylinderGeometry(0.0062, 0.0062, 0.012, 14), rub, 0.012, 0.064, 0, radioFP);
    for (let k = 0; k < 5; k++) { const g = mk(cap(0.0014, 0.026, 4), rub, 0, 0.022 - k * 0.0075, 0.0163, radioFP); g.rotation.z = Math.PI / 2; } // speaker grille
    const scrR = mk(new THREE.PlaneGeometry(0.03, 0.014), new THREE.MeshBasicMaterial({ color: 0x5fa77a }), 0, -0.022, 0.0164, radioFP);
    const ptt = mk(cap(0.004, 0.02, 6), rub, -0.031, 0.01, 0, radioFP); ptt.scale.set(1, 1, 0.8); // push-to-talk bar on the side
    radioFP.userData.scr = scrR; }
  hands.userData = { makeHand, rrect, L, R, lh, rh: rh2, curlHand, sleeve, glove, screenMat, wuScr, wu, torchR, pad, scr, radioFP, lastYaw: 0, lastPitch: 0, swayX: 0, swayY: 0 };
}
hands.visible = false;
const fade = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), new THREE.MeshBasicMaterial({ color: 0, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false }));
fade.renderOrder = 999; camera.add(fade);

// ---------- state ----------
let selfBody = null, trapAim = false, alarmKT = 0, steamJets = {}, lensWet = 0;
const trapGhost = makeTrapMesh(true); trapGhost.visible = false; scene.add(trapGhost);
let fpCallT = -9, fpTapT = -9; const radioQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.25, 0.45, -0.12)); // when the Security player last called out on the radio
let G = null, tablet = null, guardMeshes = [], opMesh = null, trapMeshes = [], decoyMeshes = [], difficulty = 'normal';
let look = { yaw: 0, pitch: 0 }, inVR = false, paused = false, lastHud = 0;
const settings = { sens: 1, invert: false, vol: 1 };
try { Object.assign(settings, JSON.parse(localStorage.getItem('uc-settings') || '{}')); difficulty = localStorage.getItem('uc-diff') || 'normal'; } catch (e) { }
audio.setVolume(settings.vol);
const saveSettings = () => { try { localStorage.setItem('uc-settings', JSON.stringify(settings)); } catch (e) { } };

function sfx(name, a, b, c, d, e) {
  if (!audio.ready) return;
  switch (name) {
    case 'step': audio.step(a, b, c, d, e); break;
    case 'pstep': audio.playerStep(d, e); break;
    case 'ladder': audio.ladder(a, b, c); break;
    case 'klaxon': break; // the alarm loop sounds it
    case 'alarmoff': audio.alarmoff(); break;
    case 'splash': if (G && c === G.player.f) world.ripple(a, c * FH, b, 0.5 + d * 0.3); audio.splash(a, b, c, d); break;
    case 'radio': audio.radio(); break;
    case 'clunk': { if (typeof a === 'number' && a < 12 && b === undefined) { const zc = world.zoneCenters[a]; audio.clunk(zc.x, zc.z, Math.floor(a / 4)); } else audio.clunk(); break; }
    case 'door': audio.door(cellCenter(a.x), cellCenter(a.y), a.f); break;
    case 'hiss': { const zc = world.zoneCenters[a]; audio.hiss(zc.x, zc.z, Math.floor(a / 4)); break; }
    case 'pa': audio.paSteps(a, b, c); break;
    case 'zap': audio.zap(a, b, c); if (G && c === G.player.f && Math.hypot(a - G.player.x, b - G.player.z) < 6) rumble(0.6, 0.5, 220); break;
    case 'takedown': audio.takedown(); rumble(0.8, 0.9, 380); break;
    case 'decoy': audio.decoy(a, b, c); break;
    case 'locker': audio.locker(cellCenter(a.x), cellCenter(a.y), a.f); break;
    case 'beep': audio.beep(); break;
    case 'ui': audio.ui(); break;
    case 'spotted': audio.spotted(); rumble(0.3, 0.7, 260); break;
    case 'generator': audio.generator(); break;
    case 'win': audio.beep(1.5); break;
    case 'lose': audio.alarm(); break;
  }
}

// ---------- game setup ----------
function clearActors() {
  guardMeshes.forEach(m => scene.remove(m)); guardMeshes = [];
  if (opMesh) scene.remove(opMesh); opMesh = null;
  if (selfBody) scene.remove(selfBody); selfBody = null;
  trapMeshes.forEach(m => scene.remove(m)); trapMeshes = [];
  decoyMeshes.forEach(m => scene.remove(m)); decoyMeshes = [];
  trapGhost.visible = false; trapAim = false;
}
function startGame(mode, vr = false, netOpts = null) {
  if (cine && cine.guard) cine.guard.visible = false;
  camera.position.set(0, 1.6, 0); camera.rotation.set(0, 0, 0); $("fade").style.opacity = "0";
  slide = null; moveSm = { x: 0, z: 0 }; vault = null; steamJets = {}; lensWet = 0;
  audio.start(); audio.rain(true);
  clearActors();
  if (!netOpts && net.role) net.leave();
  G = createGame(mode, difficulty, {
    sfx,
    say: t => { if (mode === 'operator' || inVR) audio.say(t); },
    tablet: open => onTablet(open),
    end: o => setTimeout(() => showEnd(o), 1400),
    fx: (kind, z) => { if (kind === 'cut') { const fl = world.fixtures[z] || []; for (let i = 0; i < 4 && fl.length; i++) { const p = fl[Math.floor(Math.random() * fl.length)]; sparks.burst(p.x, p.y, p.z, 24); if (i === 0) audio.sparks(p.x, p.z, Math.floor(z / 4)); } } },
  });
  if (netOpts && netOpts.client) { // online Security player: the host runs the facility
    G.op.ai = null; G.guards[0].isPlayer = false; G.player = G.guards[netOpts.slot]; G.player.isPlayer = true; G.netClient = true; G.mySlot = netOpts.slot; G.hostSeen = 0;
  }
  if (netOpts && netOpts.host) G.netHost = true;
  if (mode === 'operator') { const act = G.opAction; G.opAction = (...a) => { const r = act(...a); if (r !== false) fpTapT = clock.elapsedTime; return r; }; } // the free hand reaches over and taps the tablet when a power is used
  tablet = createTablet(G); if (hands.userData.tex) { hands.userData.tex.dispose(); hands.userData.tex = null; }
  { const hu = hands.userData, secm = mode === 'security'; hu.sleeve.color.setHex(secm ? ({ ship: 0xc8621e, rig: 0xa3261c }[mapDef.id] || 0x34495c) : 0x101316); hu.glove.color.setHex(secm ? 0x1a1c1f : 0x1b1e22); hu.wu.visible = !secm; hu.rh.userData.band.visible = hu.lh.userData.band.visible = secm; }
  G.guards.forEach((g, i) => { const m = makeHuman({ kind: 'guard', idx: i, uniform: mapDef.id, blobK: quality.shadows ? 0.6 : 1 }); if (g.isPlayer) m.visible = false; scene.add(m); guardMeshes.push(m); });
  if (mode === 'security') { opMesh = makeHuman({ kind: 'op', blobK: quality.shadows ? 0.6 : 1 }); scene.add(opMesh); }
  // your own body, so you see your legs and cast a shadow (head and arms are left to the first-person hands)
  selfBody = makeHuman({ kind: mode === 'operator' ? 'op' : 'guard', idx: 0, uniform: mapDef.id, blobK: quality.shadows ? 0.5 : 0.9 }); selfBody.userData.neck.visible = false; selfBody.userData.arms.forEach(A => A.shoulder.visible = false);
  selfBody.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
  selfBody.userData.spine.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.colorWrite = false; o.material.depthWrite = false; } }); // torso only casts a shadow
  scene.add(selfBody);
  const p = G.player;
  look.yaw = mode === 'operator' ? Math.PI * 0.5 : Math.PI; look.pitch = 0;
  if (mode === 'security') { p.flashOn = true; p.flashBat = 100; p.flashOut = 1; p.smackT = 0; }
  tablet.floor = p.f; tablet.zone = p.f * 4;
  $('menu').hidden = true; $('end').hidden = true; $('help').hidden = true; $('hud').hidden = false;
  $('touch').hidden = !isTouch || vr;
  document.body.dataset.mode = mode;
  paused = false;
  G.say('Dispatch', mode === 'operator' ? `Power fluctuations aboard ${mapDef.short}. All units, sweep every deck.` : `Intruder reported aboard ${mapDef.short}. Sweep and secure. Backup generator is spooling up.`, false);
  let tutDone = false; try { tutDone = localStorage.getItem('uc-tut') === '1'; } catch (e) { }
  tutI = mode === 'operator' && !tutDone ? 0 : -1;
  precompileFloors();
  if (vr) enterVR(); else if (!isTouch) lockPointer();
  hint(mode === 'operator'
    ? (isTouch ? 'Tap TABLET to cut power, seal doors and fake footsteps. Sneak behind guards and tap ACT.' : 'TAB opens the grid tablet. Sneak behind a guard and press E. Q drops a shock trap, N night vision.')
    : (isTouch ? 'Find the intruder with your flashlight, then get close and tap ACT to grab them.' : 'F flashlight. Find the intruder, get close and press E to grab. Hold E at a breaker to restore power.'), 7);
}
function showEnd(o) {
  audio.rain(false); document.body.classList.remove('alarm'); lensCv.style.opacity = '0'; lensWet = 0;
  if (!G || G.over !== o) return;
  if (document.pointerLockElement) document.exitPointerLock();
  $('end').hidden = false; $('hud').hidden = true; $('touch').hidden = true;
  $('endTitle').textContent = o.win ? (G.mode === 'operator' ? 'Facility taken' : 'Facility secured') : (G.mode === 'operator' ? 'Captured' : 'Mission failed');
  $('endTitle').className = o.win ? 'win' : 'lose';
  $('endReason').textContent = o.reason;
  const tl = Math.floor(G.time), mm = Math.floor(tl / 60), ss = tl % 60;
  $('endStats').innerHTML = [
    ['Time', `${mm}:${String(ss).padStart(2, '0')}`],
    ['Guards down', `${G.guards.filter(g => g.down).length} of ${G.guards.length}`],
    ['Times spotted', G.stats.spotted],
    ['Difficulty', difficulty[0].toUpperCase() + difficulty.slice(1)],
  ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  const S = G.stats, aw = [];
  if (G.mode === 'operator') {
    if (o.win && S.spotted === 0) aw.push(['Ghost', 'Never spotted once']);
    if (S.cuts >= 6) aw.push(['Lights out', `Cut power ${S.cuts} times`]);
    if (S.sealed >= 4) aw.push(['Locksmith', `Sealed ${S.sealed} blast doors`]);
    if (S.trapped >= 2) aw.push(['Live wire', `${S.trapped} guards hit by traps`]);
    if (S.lures + S.decoys >= 5) aw.push(['Ventriloquist', `${S.lures + S.decoys} fake noises`]);
    if (S.lockers >= 2) aw.push(['Closet case', `Hid in lockers ${S.lockers} times`]);
    if (o.win && !(S.camSpotted > 0)) aw.push(['Blind spot', 'Never caught on camera']);
    if (S.ladders >= 3) aw.push(['Monkey bars', `Climbed ladders ${S.ladders} times`]);
    if (S.stashed >= 1) aw.push(['Tidy', `Stashed ${S.stashed} ${S.stashed > 1 ? 'bodies' : 'body'} in lockers`]);
    if (o.win && G.time < G.genTime * 0.5) aw.push(['Clean sweep', 'Finished with half the clock left']);
  } else if (o.win) aw.push([G.op.hidden || o.reason.includes('locker') ? 'Hide and seek' : 'Hands on', o.reason.includes('generator') ? 'Held the line until power came back' : 'Caught the intruder yourself']);
  let best = null;
  try {
    const key = `uc-best-${G.mode}-${difficulty}`;
    if (o.win) { const prev = +localStorage.getItem(key) || 0; if (!prev || G.time < prev) { localStorage.setItem(key, G.time); aw.push(['New best', 'Fastest win on this difficulty']); } best = Math.min(prev || 1e9, G.time); }
    else { const prev = +localStorage.getItem(key) || 0; if (prev) best = prev; }
  } catch (e) { }
  if (best && G.mode === 'operator') { const b = Math.floor(best); $('endStats').innerHTML += `<div><span>Best win</span><b>${Math.floor(b / 60)}:${String(b % 60).padStart(2, '0')}</b></div>`; }
  $('awards').innerHTML = aw.map(([t, d]) => `<div><b>${t}</b><span>${d}</span></div>`).join('');
  if (inVR) { vrEndT = 6; }
}
let vrEndT = 0;
function toMenu() {
  if (net.role) { net.leave(); $('netStart').hidden = true; $('netStatus').textContent = ''; }
  if (G) G.over = G.over || { win: false, reason: 'quit' };
  G = null; clearActors();
  $('menu').hidden = false; $('end').hidden = true; $('hud').hidden = true; $('touch').hidden = true; $('tabletWrap').hidden = true;
  if (document.pointerLockElement) document.exitPointerLock();
}

// ---------- pause ----------
function setPause(v) {
  if (!G || G.over || inVR) return;
  paused = v; $('pause').hidden = !v;
  if (v && document.pointerLockElement) document.exitPointerLock();
  if (!v && !isTouch && !G.tabletOpen) lockPointer();
}
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && G && !G.over && !G.tabletOpen && !isTouch && !inVR) setPause(true); });

// ---------- input ----------
const keys = {}, edge = {};
const press = k => { edge[k] = true; };
addEventListener('keydown', e => {
  if (e.repeat) return;
  const k = e.code; keys[k] = true;
  if (!G || G.over) return;
  if (k === 'Tab' || k === 'KeyT') { e.preventDefault(); press('tablet'); }
  if (k === 'KeyE') press('act');
  if (k === 'Space') press('vault');
  if (k === 'KeyQ') press('trap');
  if (k === 'KeyG') press('decoy');
  if (/^Digit[1-4]$/.test(k) && !G.tabletOpen && G.mode === 'security') { const ci = +k.slice(5) - 1; fpCallT = clock.elapsedTime; if (G.netClient) net.act('call', { ci }); G.say('You', CALLS[ci], false); }
  if (k === 'KeyN' || k === 'KeyF') press('aux');
  if (k === 'KeyC' || k === 'ControlLeft') press('crouch');
  if (k === 'KeyR') press('down');
  if (k === 'Escape' && G.tabletOpen) G.toggleTablet(false);
  else if (k === 'KeyP' || (k === 'Escape' && !document.pointerLockElement && !isTouch)) setPause(!paused);
  if (G.tabletOpen && tablet) {
    if (k === 'ArrowUp') { tablet.nav(0, -1); e.preventDefault(); }
    if (k === 'ArrowDown') { tablet.nav(0, 1); e.preventDefault(); }
    if (k === 'ArrowLeft') tablet.nav(-1, 0);
    if (k === 'ArrowRight') tablet.nav(1, 0);
    if (k === 'Enter') tablet.activate();
    if (/^Digit[1-3]$/.test(k)) tablet.press({ id: 'floor' + (+k.slice(5) - 1) });
    if (k === 'Equal' || k === 'NumpadAdd' || k === 'KeyZ') tablet.setZoom(tablet.zoom * 1.5);
    if (k === 'Minus' || k === 'NumpadSubtract' || k === 'KeyX') tablet.setZoom(tablet.zoom / 1.5);
  }
});
addEventListener('keyup', e => { keys[e.code] = false; });
function lockPointer() { const el = renderer.domElement; try { const p = el.requestPointerLock && el.requestPointerLock(); if (p && p.catch) p.catch(() => { }); } catch (e) { } }
renderer.domElement.addEventListener('click', () => { audio.start(); if (G && !G.over && !isTouch && !G.tabletOpen && !document.pointerLockElement) lockPointer(); });
addEventListener('mousemove', e => {
  if (document.pointerLockElement !== renderer.domElement || !G) return;
  look.yaw -= e.movementX * 0.0022 * settings.sens;
  look.pitch -= e.movementY * 0.0022 * settings.sens * (settings.invert ? -1 : 1);
  look.pitch = Math.max(-1.45, Math.min(1.45, look.pitch));
});
addEventListener('mousedown', e => { if (document.pointerLockElement === renderer.domElement && e.button === 0) press('act'); if (document.pointerLockElement === renderer.domElement && e.button === 2) press('aux'); });
addEventListener('contextmenu', e => { if (G) e.preventDefault(); });

// touch: left stick, right-side drag to look, buttons
const stick = { id: null, x: 0, y: 0, ox: 0, oy: 0 }, lookTouch = { id: null, x: 0, y: 0 };
const touchBtnHeld = {};
const tz = $('touch');
tz.addEventListener('touchstart', e => {
  audio.start();
  for (const t of e.changedTouches) {
    const b = t.target.closest('[data-b]');
    if (b) { const n = b.dataset.b; touchBtnHeld[n] = true; press(n); b.classList.add('on'); if (n === 'sprint') { touchBtnHeld.sprintToggle = !touchBtnHeld.sprintToggle; b.classList.toggle('lit', touchBtnHeld.sprintToggle); } continue; }
    if (t.clientX < innerWidth * 0.42 && stick.id === null) { stick.id = t.identifier; stick.ox = t.clientX; stick.oy = t.clientY; stick.x = stick.y = 0; showStick(t.clientX, t.clientY, 0, 0); }
    else if (lookTouch.id === null) { lookTouch.id = t.identifier; lookTouch.x = t.clientX; lookTouch.y = t.clientY; }
  }
  e.preventDefault();
}, { passive: false });
tz.addEventListener('touchmove', e => {
  for (const t of e.changedTouches) {
    if (t.identifier === stick.id) { let dx = t.clientX - stick.ox, dy = t.clientY - stick.oy; const l = Math.hypot(dx, dy), m = 60; if (l > m) { dx *= m / l; dy *= m / l; } stick.x = dx / m; stick.y = dy / m; showStick(stick.ox, stick.oy, dx, dy); }
    if (t.identifier === lookTouch.id) { look.yaw -= (t.clientX - lookTouch.x) * 0.0055 * settings.sens; look.pitch -= (t.clientY - lookTouch.y) * 0.0045 * settings.sens * (settings.invert ? -1 : 1); look.pitch = Math.max(-1.4, Math.min(1.4, look.pitch)); lookTouch.x = t.clientX; lookTouch.y = t.clientY; }
  }
  e.preventDefault();
}, { passive: false });
const endTouch = e => {
  for (const t of e.changedTouches) {
    if (t.identifier === stick.id) { stick.id = null; stick.x = stick.y = 0; $('stick').hidden = true; }
    if (t.identifier === lookTouch.id) lookTouch.id = null;
    const b = t.target.closest && t.target.closest('[data-b]'); if (b) { touchBtnHeld[b.dataset.b] = false; b.classList.remove('on'); }
  }
};
tz.addEventListener('touchend', endTouch); tz.addEventListener('touchcancel', endTouch);
function showStick(x, y, dx, dy) { const s = $('stick'); s.hidden = false; s.style.left = x + 'px'; s.style.top = y + 'px'; $('knob').style.transform = `translate(${dx}px,${dy}px)`; }

// tablet overlay clicks
// tap a button; on the map: drag to pan, pinch or wheel to zoom, tap to pick
const tPtr = new Map(); let tPinch = null, tDragged = false;
const tCoords = (e) => { const r = $('tabletCanvasHost').getBoundingClientRect(); return [(e.clientX - r.left) / r.width * 960, (e.clientY - r.top) / r.height * 600]; };
$('tabletCanvasHost').addEventListener('pointerdown', e => {
  if (!tablet) return;
  const [x, y] = tCoords(e); e.preventDefault();
  try { e.currentTarget.setPointerCapture(e.pointerId); } catch (er) { }
  if (!tablet.inMap(x, y)) { tablet.click(x, y); return; }
  tPtr.set(e.pointerId, { x, y, x0: x, y0: y }); tDragged = false;
  if (tPtr.size === 2) { const [a, b] = [...tPtr.values()]; tPinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: tablet.zoom }; tDragged = true; }
});
$('tabletCanvasHost').addEventListener('pointermove', e => {
  if (!tablet || !tPtr.has(e.pointerId)) return;
  const [x, y] = tCoords(e), p = tPtr.get(e.pointerId);
  if (tPtr.size >= 2 && tPinch) { p.x = x; p.y = y; const [a, b] = [...tPtr.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); tablet.setZoom(tPinch.z * d / Math.max(20, tPinch.d), (a.x + b.x) / 2, (a.y + b.y) / 2); return; }
  if (Math.hypot(x - p.x0, y - p.y0) > 10) tDragged = true;
  if (tDragged && tablet.zoom > 1) tablet.pan(-(x - p.x), -(y - p.y));
  p.x = x; p.y = y;
});
const tUp = e => {
  if (!tablet || !tPtr.has(e.pointerId)) return;
  const p = tPtr.get(e.pointerId); tPtr.delete(e.pointerId);
  if (tPtr.size < 2) tPinch = null;
  if (!tDragged && tPtr.size === 0) tablet.click(p.x0, p.y0);
};
$('tabletCanvasHost').addEventListener('pointerup', tUp); $('tabletCanvasHost').addEventListener('pointercancel', e => { tPtr.delete(e.pointerId); tPinch = null; });
$('tabletCanvasHost').addEventListener('wheel', e => { if (!tablet) return; const [x, y] = tCoords(e); if (tablet.inMap(x, y)) { tablet.setZoom(tablet.zoom * (e.deltaY < 0 ? 1.25 : 0.8), x, y); e.preventDefault(); } }, { passive: false });
function onTablet(open) {
  if (inVR) { vrTablet.visible = open; return; }
  $('tabletWrap').hidden = !open;
  if (open) { tablet.floor = G.player.f; tablet.zone = G.zoneAt(G.player.f, G.player.x, G.player.z); tablet.dirty = true; if (document.pointerLockElement) document.exitPointerLock(); }
  else if (!isTouch && G && !G.over) lockPointer();
}

// gamepad
let padPrev = [], padUsed = false;
// rumble on the controller, the VR controllers and (Android) the phone
let lastPad = null;
function rumble(weak, strong, ms) {
  try { const a = lastPad && lastPad.vibrationActuator; if (a && a.playEffect) a.playEffect('dual-rumble', { duration: ms, weakMagnitude: weak, strongMagnitude: strong }); } catch (e) { }
  try { if (inVR) for (const c of controllers) { const h = c.userData.src && c.userData.src.gamepad && c.userData.src.gamepad.hapticActuators; if (h && h[0]) h[0].pulse(Math.max(weak, strong), ms); } } catch (e) { }
  try { if (isTouch && !padUsed && navigator.vibrate) navigator.vibrate(Math.min(400, ms * 0.6)); } catch (e) { }
}
function pollPad() {
  const out = { mx: 0, my: 0, lx: 0, ly: 0, sprint: false };
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const p = [...pads].find(p => p && p.connected && p.mapping === 'standard') || [...pads].find(p => p && p.connected);
  if (!p) return out;
  lastPad = p;
  const dz = v => Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84;
  out.mx = dz(p.axes[0] || 0); out.my = dz(p.axes[1] || 0); out.lx = dz(p.axes[2] || 0); out.ly = dz(p.axes[3] || 0);
  const b = i => p.buttons[i] && p.buttons[i].pressed, was = i => padPrev[i];
  const e = i => b(i) && !was(i);
  if (p.buttons.some(x => x.pressed) || Math.abs(out.mx) + Math.abs(out.lx) > 0) { padUsed = true; audio.start(); }
  out.sprint = b(7) || b(10) || b(5);
  if (b(6)) { out.lean = out.mx < -0.3 ? -1 : out.mx > 0.3 ? 1 : 0; out.mx = 0; } // hold LT and push the stick sideways to lean
  if (G && G.tabletOpen) {
    if (e(12)) tablet.nav(0, -1); if (e(13)) tablet.nav(0, 1); if (e(14)) tablet.nav(-1, 0); if (e(15)) tablet.nav(1, 0);
    if (e(0)) tablet.activate(); if (e(1) || e(3)) G.toggleTablet(false);
    if (e(4)) tablet.press({ id: 'floor' + Math.max(0, tablet.floor - 1) }); if (e(5)) tablet.press({ id: 'floor' + Math.min(2, tablet.floor + 1) });
    if (e(7)) tablet.setZoom(tablet.zoom * 1.5); if (e(6)) tablet.setZoom(tablet.zoom / 1.5);
    if (tablet.zoom > 1 && Math.abs(out.lx) + Math.abs(out.ly) > 0) tablet.pan(out.lx * 14, out.ly * 14); // right stick pans the zoomed map
    out.lx = out.ly = 0;
  } else {
    if (e(0)) press('act'); if (e(1)) press('crouch'); if (e(2)) press('trap'); if (e(3)) press('tablet'); if (e(4)) press('aux');
    if (e(12)) press('act'); if (e(13)) press('down'); if (e(14)) press('decoy'); if (e(11)) press('vault');
  }
  if (e(9) && G && G.over) toMenu(); else if (e(9) && G) setPause(!paused);
  padPrev = p.buttons.map(x => x.pressed);
  return out;
}

// ---------- VR ----------
const vrTablet = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.25), new THREE.MeshBasicMaterial({ transparent: false }));
vrTablet.visible = false;
const vrHudCanvas = document.createElement('canvas'); vrHudCanvas.width = 512; vrHudCanvas.height = 128;
const vrHudTex = new THREE.CanvasTexture(vrHudCanvas); vrHudTex.colorSpace = THREE.SRGBColorSpace;
const vrHud = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.125), new THREE.MeshBasicMaterial({ map: vrHudTex, transparent: true, depthTest: false }));
vrHud.position.set(0, -0.3, -0.85); vrHud.rotation.x = -0.3; vrHud.renderOrder = 998; vrHud.visible = false; camera.add(vrHud);
const controllers = [0, 1].map(i => {
  const c = renderer.xr.getController(i); rig.add(c);
  c.addEventListener('connected', e => { c.userData.hand = e.data.handedness; c.userData.src = e.data; });
  c.addEventListener('disconnected', () => { c.userData.src = null; });
  const grip = renderer.xr.getControllerGrip(i); rig.add(grip);
  // a gloved hand with a sleeve, wrapped round the controller; fingers follow trigger and grip
  const side = i === 0 ? -1 : 1, H = hands.userData.makeHand(side); H.userData.side = side;
  const hw = new THREE.Group(); hw.add(H); H.position.set(0, -0.01, 0.06); H.rotation.set(0.25, 0, side * -Math.PI / 2 * 0.85); grip.add(hw);
  c.userData.handModel = H; c.userData.handWrap = hw; c.userData.grip = grip;
  c.addEventListener('connected', e => { // the model is built for one side: mirror it if the controller is the other hand
    const want = e.data.handedness === 'left' ? -1 : 1; hw.scale.x = want !== side ? -1 : 1;
  });
  const ray = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1.5)]), new THREE.LineBasicMaterial({ color: 0x7ff0ff, transparent: true, opacity: 0.6 }));
  ray.visible = false; c.add(ray); c.userData.ray = ray; c.userData.prev = [];
  return c;
});
let vrTex = null, snapCd = 0, vrPrevRig = null, vrPrevYaw = 0;
const vrTorch = (() => { // the flashlight held in the right hand in VR (Security)
  const g = new THREE.Group(), alu = new THREE.MeshStandardMaterial({ color: 0x1d2226, roughness: 0.4, metalness: 0.6 });
  const pts = [[0, 0.1], [0.017, 0.1], [0.019, 0.094]]; for (let k = 0; k < 12; k++) { const y = 0.085 - k * 0.009; pts.push([0.0205, y + 0.003], [0.0185, y]); } pts.push([0.019, -0.03], [0.026, -0.06], [0.029, -0.095], [0.029, -0.1], [0.024, -0.1]);
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), 18), alu); body.rotation.x = Math.PI / 2; g.add(body);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.024, 18), new THREE.MeshBasicMaterial({ color: 0xfff3d0 })); lens.position.z = -0.101; lens.rotation.y = Math.PI; g.add(lens); g.userData.lens = lens;
  g.position.set(0, -0.02, -0.03); g.visible = false; return g;
})();
const vrTabFrame = (() => { // a rugged case round the VR tablet screen
  const sh = hands.userData.rrect(0.43, 0.28, 0.025), g = new THREE.ExtrudeGeometry(sh, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.005, bevelSegments: 3 }); g.translate(0, 0, -0.0205);
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2a3036, roughness: 0.45, metalness: 0.3 })); return m;
})();
async function enterVR() {
  if (!navigator.xr) return;
  try {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
    renderer.xr.setReferenceSpaceType('local-floor');
    await renderer.xr.setSession(session);
    inVR = true; vrHud.visible = true; $('touch').hidden = true; $('tabletWrap').hidden = true; rig.rotation.set(0, look.yaw, 0); vrPrevRig = null;
    session.addEventListener('end', () => { inVR = false; vrHud.visible = false; vrTablet.visible = false; vrTorch.visible = false; camera.position.set(0, 1.6, 0); camera.rotation.set(0, 0, 0); rig.rotation.set(0, 0, 0); vrPrevRig = null; });
  } catch (e) { hint('Could not start VR: ' + e.message, 4); }
}
function vrInput(dt) {
  const out = { mx: 0, my: 0, sprint: false };
  if (!inVR) return out;
  for (const c of controllers) {
    const src = c.userData.src; if (!src || !src.gamepad) continue;
    const gp = src.gamepad, b = i => gp.buttons[i] && gp.buttons[i].pressed, e = i => b(i) && !c.userData.prev[i];
    const ax = gp.axes[2] || 0, ay = gp.axes[3] || 0;
    if (src.handedness === 'left') {
      out.mx = Math.abs(ax) > 0.15 ? ax : 0; out.my = Math.abs(ay) > 0.15 ? ay : 0;
      if (e(0)) press('aux'); if (e(1) || e(5)) press('tablet'); if (e(4)) press('trap');
      if (b(3)) out.sprint = true;
    } else {
      // snap turn and stairs on the right stick
      snapCd -= dt;
      if (Math.abs(ax) > 0.7 && snapCd <= 0) { rig.rotation.y -= Math.sign(ax) * Math.PI / 6; snapCd = 0.35; }
      if (Math.abs(ax) < 0.3 && Math.abs(ay) < 0.3) snapCd = 0;
      if (ay < -0.75 && snapCd <= 0) { press('act'); snapCd = 0.6; }
      if (ay > 0.75 && snapCd <= 0) { press('down'); snapCd = 0.6; }
      if (b(1)) out.sprint = true;
      if (e(3)) press('decoy');
      if (e(4)) press('crouch'); if (e(5)) press(G && G.mode === 'operator' ? 'trap' : 'aux');
      // tablet pointer
      const ray = c.userData.ray; ray.visible = vrTablet.visible;
      let hit = null;
      if (vrTablet.visible) {
        const rc = new THREE.Raycaster(); const m = new THREE.Matrix4().extractRotation(c.matrixWorld);
        rc.ray.origin.setFromMatrixPosition(c.matrixWorld); rc.ray.direction.set(0, 0, -1).applyMatrix4(m);
        const hits = rc.intersectObject(vrTablet); if (hits.length) hit = hits[0].uv;
      }
      if (hit && tablet) {
        const x = hit.x * 960, y = (1 - hit.y) * 600;
        const bi = tablet.buttons.findIndex(bb => x >= bb.x && y >= bb.y && x <= bb.x + bb.w && y <= bb.y + bb.h && !bb.zoneBtn);
        if (bi !== tablet.focus) { tablet.focus = bi; tablet.dirty = true; }
        if (e(0)) tablet.click(x, y);
      } else if (e(0)) press('act');
    }
    c.userData.prev = gp.buttons.map(x => x.pressed);
    const H = c.userData.handModel; if (H) { // index finger on the trigger, the rest on the grip
      const trig = gp.buttons[0] ? gp.buttons[0].value || (gp.buttons[0].pressed ? 1 : 0) : 0, sq = gp.buttons[1] ? gp.buttons[1].value || (gp.buttons[1].pressed ? 1 : 0) : 0;
      const holding = src.handedness === 'right' && vrTorch.visible;
      hands.userData.curlHand(H, holding ? 1.1 : 0.45 + sq * 0.75, 0, Math.min(1, dt * 14));
      const idx = H.userData.fingers[0]; idx.forEach((g, j) => { g.rotation.x = -(holding ? 0.5 + trig * 0.6 : 0.25 + trig * 1.0) * [1.0, 1.25, 0.95][j]; });
    }
  }
  vrTorch.visible = inVR && !!G && G.mode === 'security' && !G.player.down;
  if (vrTorch.visible) vrTorch.userData.lens.material.color.setScalar(0.13 + 0.87 * (G.player.flashOn ? (G.player.flashOut ?? 1) : 0));
  return out;
}
for (const c of controllers) c.addEventListener('connected', e => { if (e.data.handedness === 'left') { c.add(vrTablet); vrTablet.position.set(0.02, 0.05, -0.12); vrTablet.rotation.set(-1.0, 0, 0); if (!vrTabFrame.parent) vrTablet.add(vrTabFrame); } else c.userData.grip.add(vrTorch); });

// ---------- first-run tutorial (Operator) ----------
const TUT = [
  { text: () => `Open the grid tablet (${isTouch ? 'TABLET' : padUsed ? 'Y' : inVR ? 'left grip' : 'Tab'})`, done: () => G.tabletOpen },
  { text: () => 'Cut the power in any room', done: () => G.stats.cuts > 0 },
  { text: () => 'Close the tablet and find a guard. They patrol the upper levels: take the stairs', done: () => !G.tabletOpen && G.op.f > 0 },
  { text: () => `Sneak up behind a guard and take them down (${isTouch ? 'ACT' : padUsed ? 'A' : 'E'})`, done: () => G.stats.takedowns > 0 },
];
let tutI = -1;
function tutorialTick() {
  if (!G || G.mode !== 'operator' || tutI < 0) { $('tut').hidden = true; return; }
  while (tutI < TUT.length && TUT[tutI].done()) { tutI++; audio.beep(1.3); }
  if (tutI >= TUT.length) { tutI = -1; $('tut').hidden = true; try { localStorage.setItem('uc-tut', '1'); } catch (e) { } hint('Nice work. Take down all four before the generator comes back.', 4); return; }
  $('tut').hidden = false; $('tutStep').textContent = `${tutI + 1} of ${TUT.length}`; $('tutText').textContent = TUT[tutI].text();
}

// ---------- HUD ----------
const COMPASS = ['N', '·', 'NE', '·', 'E', '·', 'SE', '·', 'S', '·', 'SW', '·', 'W', '·', 'NW', '·'];
{ const st = document.getElementById('cstrip'); st.innerHTML = [0, 1, 2].map(() => COMPASS.map(c => `<span class="${c.length && c !== '·' ? 'c' : ''}">${c}</span>`).join('')).join(''); }
let hintT = 0;
function hint(text, sec = 3) { $('hint').textContent = text; $('hint').classList.add('show'); hintT = sec; }
function updateHud(dt) {
  const p = G.player, o = G.op;
  const tl = Math.max(0, G.genTime - G.time), mm = Math.floor(tl / 60), ss = Math.floor(tl % 60);
  $('timer').textContent = G.genOnline ? 'ONLINE' : `${mm}:${String(ss).padStart(2, '0')}`;
  $('timer').classList.toggle('urgent', tl < 30);
  { // yaw 0 faces north (-z); heading grows clockwise
    const hd = ((-look.yaw / (Math.PI * 2)) % 1 + 1) % 1, cw = $('compass').clientWidth || 360;
    $('cstrip').style.transform = `translateX(${cw / 2 - 22.5 - (16 + hd * 16) * 45}px)`; $('cfloor').textContent = 'L' + (p.f + 1);
  }
  $('guardsLeft').innerHTML = G.guards.map((g, i) => `<i class="${g.down ? 'down' : g.state === 'chase' ? 'chase' : ''}${g === G.player ? ' you' : ''}${g.remote ? ' human' : ''}" title="${g.name}"></i>`).join('');
  $('energy').style.width = G.energy + '%';
  $('nvbar').style.width = (G.mode === 'operator' ? o.nvBat : 100) + '%';
  if (G.mode === 'security') { const bb = $('batbar'); bb.style.width = (p.flashBat ?? 100) + '%'; bb.style.background = (p.flashBat ?? 100) < 25 ? '#ff6a3a' : '#ffe08a'; }
  $('stam').style.width = (o.stam ?? 100) + '%'; $('stam').style.background = o.winded ? '#ff8a3d' : '#e8eef2';
  $('traps').textContent = G.mode === 'operator' ? `TRAPS ${G.trapStock} · DECOYS ${G.decoyStock}` : (p.flashOn ? 'LIGHT ON' : 'LIGHT OFF');
  if (G.mode === 'operator') {
    const lt = G.lightAt(o.f, o.x, o.z), st = G.zones[G.zoneAt(o.f, o.x, o.z)];
    let vis = o.hidden ? 0 : o.inVent ? 0.05 : lt * (o.crouch ? 0.6 : 1) * (o.speed > 2.5 ? 1.25 : 1);
    if (st.steam > 0) vis *= 0.25; if (o.peek) vis *= 0.6; if (o.glare > 0.05) vis = Math.max(vis, 0.9);
    vis = Math.min(1, vis);
    $('vis').style.width = (vis * 100) + '%'; $('vis').style.background = vis > 0.6 ? '#ff5544' : vis > 0.25 ? '#ffb020' : '#5cff7a';
  }
  $('zone').textContent = zoneName(G.zoneAt(p.f, p.x, p.z)) + (G.mode === 'operator' && o.inVent ? ' · in vent' : '');
  // detection meter
  const det = G.mode === 'operator' ? o.maxDetect : G.player.detect;
  const dm = $('detect'); dm.style.setProperty('--d', Math.min(1, det)); dm.classList.toggle('hot', det >= 1); dm.hidden = det < 0.03;
  if (G.mode === 'operator') $('detArrow').style.transform = `rotate(${-ang(o.detectDir - look.yaw)}rad)`;
  $('detArrow').hidden = G.mode !== 'operator';
  // radio
  const now = G.time;
  $('radio').innerHTML = G.radio.filter(r => now - r.t < 9).map(r => `<div><b>${r.who}</b> ${escapeHtml(r.text)}</div>`).join('');
  $('prompt').textContent = currentPrompt || ''; $('prompt').hidden = !currentPrompt;
  if (hintT > 0) { hintT -= dt; if (hintT <= 0) $('hint').classList.remove('show'); }
  $('clickhint').hidden = isTouch || inVR || padUsed || !!document.pointerLockElement || G.tabletOpen || !!G.over;
  document.body.classList.toggle('nv', G.mode === 'operator' && o.nv);
  document.body.classList.toggle('alarm', (G.alarm || 0) > 0);
  document.body.classList.toggle('hidden', G.mode === 'operator' && !!o.hidden);
  $('glare').style.opacity = G.mode === 'operator' ? Math.min(0.85, (o.glare || 0) * 1.6 * (o.nv ? 1.6 : 1)) : 0;
  const inSteam = G.zones[G.zoneAt(p.f, p.x, p.z)].steam > 0;
  document.body.classList.toggle('steamy', inSteam);
  lensWet = Math.max(0, Math.min(1, lensWet + (inSteam ? 0.016 * 0.9 : -0.016 * 0.12)));
  drawLens(lensWet);
}
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function drawVrHud() {
  const g = vrHudCanvas.getContext('2d'); g.clearRect(0, 0, 512, 128);
  g.fillStyle = 'rgba(5,8,10,0.6)'; g.fillRect(0, 0, 512, 128);
  const tl = Math.max(0, G.genTime - G.time);
  g.fillStyle = tl < 30 ? '#ff5544' : '#e8eef2'; g.font = '700 34px Arial Narrow, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'top';
  g.fillText(`${Math.floor(tl / 60)}:${String(Math.floor(tl % 60)).padStart(2, '0')}`, 12, 8);
  g.fillStyle = '#d8c24a'; g.fillText(`DOWN ${G.guards.filter(x => x.down).length}/${G.guards.length}`, 140, 8);
  const det = G.mode === 'operator' ? G.op.maxDetect : G.player.detect;
  g.fillStyle = '#222'; g.fillRect(340, 18, 160, 18); g.fillStyle = det >= 1 ? '#ff3b30' : '#ffb020'; g.fillRect(340, 18, 160 * Math.min(1, det), 18);
  g.fillStyle = '#e8eef2'; g.font = '600 26px Arial Narrow, sans-serif'; const hintTx = $('hint').classList.contains('show') ? $('hint').textContent : '', tutTx = !$('tut').hidden ? $('tutText').textContent : '';
  const endTx = G.over ? `${G.over.win ? (G.mode === 'operator' ? 'Facility taken' : 'Facility secured') : (G.mode === 'operator' ? 'Captured' : 'Mission failed')}. Leaving VR soon` : '';
  g.fillText(endTx || currentPrompt || hintTx || tutTx || (G.radio.length ? G.radio[G.radio.length - 1].text : ''), 12, 66, 488);
  vrHudTex.needsUpdate = true;
}

// ---------- per-frame player control ----------
let moveSm = { x: 0, z: 0 }, slide = null;
let currentPrompt = '', stairPush = 0, stairRelease = false, holdT = 0, holdKind = null, crouchToggle = false, vault = null, vaultPush = 0, lean = 0, currentVaultHint = false;
const fwd = new THREE.Vector3();
// condensation on the lens after walking through steam: beads that slowly evaporate
const lensCv = document.createElement('canvas'); lensCv.id = 'lens'; lensCv.width = 480; lensCv.height = 270; Object.assign(lensCv.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', opacity: '0', zIndex: '1' }); document.body.appendChild(lensCv);
const lensDrops = Array.from({ length: 90 }, () => ({ x: Math.random() * 480, y: Math.random() * 270, r: 1.5 + Math.random() * 5, th: Math.random() }));
let lensDrawn = -1;
function drawLens(w) {
  const show = w > 0.02 && !inVR && G && G.mode && !$('hud').hidden; lensCv.style.opacity = show ? Math.min(0.9, w * 1.2).toFixed(2) : '0';
  if (!show || Math.abs(w - lensDrawn) < 0.05) return; lensDrawn = w;
  const g = lensCv.getContext('2d'); if (!g) return; g.clearRect(0, 0, 480, 270);
  g.fillStyle = 'rgba(225,232,236,0.10)'; g.fillRect(0, 0, 480, 270);
  for (const d of lensDrops) { if (d.th > w) continue; const gr = g.createRadialGradient(d.x - d.r * 0.3, d.y - d.r * 0.3, 0, d.x, d.y, d.r); gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.6, 'rgba(200,215,225,0.18)'); gr.addColorStop(1, 'rgba(40,50,60,0.25)'); g.fillStyle = gr; g.beginPath(); g.arc(d.x, d.y, d.r, 0, 7); g.fill(); }
}
function controlPlayer(dt, pad, vri) {
  const p = G.player, op = G.mode === 'operator';
  if (inVR) { // yaw follows the headset
    camera.getWorldDirection(fwd); look.yaw = Math.atan2(-fwd.x, -fwd.z); look.pitch = Math.asin(Math.max(-1, Math.min(1, fwd.y)));
  } else {
    // response curve: fine control near centre, full speed at the edge, with a little extra turn at full lock
    const curve = v => Math.sign(v) * Math.pow(Math.abs(v), 1.7) * (Math.abs(v) > 0.95 ? 1.35 : 1);
    pad.lx = curve(pad.lx); pad.ly = curve(pad.ly);
    look.yaw -= pad.lx * dt * 2.6 * settings.sens;
    look.pitch -= pad.ly * dt * 2.0 * settings.sens * (settings.invert ? -1 : 1); look.pitch = Math.max(-1.45, Math.min(1.45, look.pitch));
    if (keys.ArrowLeft && !G.tabletOpen) look.yaw += dt * 2.2; if (keys.ArrowRight && !G.tabletOpen) look.yaw -= dt * 2.2;
  }
  let mx = 0, my = 0;
  if (keys.KeyW || (keys.ArrowUp && !G.tabletOpen)) my -= 1; if (keys.KeyS || (keys.ArrowDown && !G.tabletOpen)) my += 1; if (keys.KeyA) mx -= 1; if (keys.KeyD) mx += 1;
  mx += pad.mx + stick.x + vri.mx; my += pad.my + stick.y + vri.my;
  const sprint = keys.ShiftLeft || keys.ShiftRight || pad.sprint || touchBtnHeld.sprintToggle || vri.sprint;
  if (edge.crouch) crouchToggle = !crouchToggle;
  const cy = Math.cos(look.yaw), sy = Math.sin(look.yaw);
  // world move vector (yaw 0 faces -z)
  let wx = mx * cy + my * sy, wz = -mx * sy + my * cy;
  const rawWx = wx, rawWz = wz; // unsmoothed, for stairs and ladders
  // ease into and out of motion (VR stays instant for comfort)
  if (!inVR) { const k = Math.min(1, dt * (Math.hypot(wx, wz) > Math.hypot(moveSm.x, moveSm.z) ? 9 : 13)); moveSm.x += (wx - moveSm.x) * k; moveSm.z += (wz - moveSm.z) * k; wx = moveSm.x; wz = moveSm.z; }
  // crouch while sprinting: slide
  if (edge.crouch && crouchToggle && sprint && (p.speed || 0) > 3.8 && !slide && !p.drag && !p.transit && !vault && !p.inVent) {
    const l = Math.hypot(wx, wz) || 1; slide = { t: 0, dx: wx / l, dz: wz / l, v: 6.6 }; dust.puff(p.x + wx / l * 0.8, p.f * FH + 0.05, p.z + wz / l * 0.8, 10, 0.9, 0.35); sfx('pstep', 0, 0, 0, 1.2, true); if (op) G.noise(p.x, p.z, p.f, 4, 'step', null);
  }
  const realCrouch = inVR && camera.position.y < 1.15;
  if (op && p.hidden) { const base = G.lockerPos(p.hidden).yaw; const off = ang(look.yaw - base); if (!inVR) look.yaw = base + Math.max(-0.5, Math.min(0.5, off)); }
  // vaulting over crates: push into one (or press Space / L3) and you climb over it
  if (vault) {
    vault.t += dt / vault.dur; const k = Math.min(1, vault.t), e = k * k * (3 - 2 * k);
    p.x = vault.x0 + (vault.x1 - vault.x0) * e; p.z = vault.z0 + (vault.z1 - vault.z0) * e; p.speed = 2.5;
    if (k >= 1) { vault = null; shake = 0.15; sfx('pstep', 0, 0, 0, 1.4, true); dust.puff(p.x, p.f * FH + 0.05, p.z, 8, 0.8, 0.35); }
  } else if (!p.transit && !p.down && !p.hidden && !(p.lock > 0) && !(p.stun > 0)) {
    const len = Math.hypot(wx, wz), dx = len > 0.3 ? wx / len : -Math.sin(look.yaw), dz = len > 0.3 ? wz / len : -Math.cos(look.yaw);
    const ax = toCell(p.x + dx * 1.0), az = toCell(p.z + dz * 1.0);
    if (cell(p.f, ax, az) === 'c') {
      const sx = Math.abs(dx) > 0.5 ? Math.sign(dx) : 0, sz = Math.abs(dz) > 0.5 ? Math.sign(dz) : 0;
      const bx = cellCenter(ax + sx) + (sx ? -sx * 0.6 : (p.x - cellCenter(toCell(p.x)))), bz = cellCenter(az + sz) + (sz ? -sz * 0.6 : (p.z - cellCenter(toCell(p.z))));
      const free = !'#TcKDv'.includes(cell(p.f, toCell(bx), toCell(bz))) && cell(p.f, toCell(bx), toCell(bz)) !== undefined;
      if (free) {
        currentVaultHint = true;
        vaultPush = len > 0.5 ? vaultPush + dt : 0;
        if (edge.vault || vaultPush > 0.35) { vault = { t: 0, dur: 0.6, x0: p.x, z0: p.z, x1: bx, z1: bz }; vaultPush = 0; if (op) G.noise(p.x, p.z, p.f, 5, 'step', null); }
      }
    } else vaultPush = 0;
  }
  // leaning around corners (Z / X, or physically in VR)
  const leanWant = G.tabletOpen ? 0 : keys.KeyZ ? -1 : keys.KeyX ? 1 : (pad.lean || 0);
  lean += (leanWant - lean) * Math.min(1, dt * 7);
  p.peek = Math.abs(lean) > 0.5 && (p.speed || 0) < 0.4; // only your head shows round the corner
  if (slide) {
    slide.t += dt; slide.v *= Math.pow(0.18, dt); const s = slide.v;
    const bx = p.x, bz = p.z; G.collide(p, p.x + slide.dx * s * dt, p.z + slide.dz * s * dt, op ? 'op' : 'sec');
    p.speed = s; p.crouch = true; p.yaw = look.yaw; if (!op) p.lookYaw = look.yaw;
    if (slide.t > 0.75 || Math.hypot(p.x - bx, p.z - bz) < s * dt * 0.3 || p.transit || p.down || p.hidden) { slide = null; moveSm.x = moveSm.z = 0; }
  }
  else if (vault) { /* movement handled by the vault */ }
  else if (op) {
    p.yaw = look.yaw; p.crouch = crouchToggle || realCrouch;
    G.moveOp(dt, wx, wz, sprint && !p.crouch);
  } else {
    p.yaw = look.yaw; p.lookYaw = look.yaw; p.crouch = crouchToggle || realCrouch;
    if (!p.transit && !(p.stun > 0) && !p.down) {
      const len = Math.hypot(wx, wz);
      if (len > 0.05) {
        const s = (p.crouch ? 1.6 : sprint ? 4.8 : 2.8) * Math.min(1, len);
        G.collide(p, p.x + wx / Math.max(1, len) * s * dt, p.z + wz / Math.max(1, len) * s * dt, 'sec');
        p.speed = s; p.stepT += dt * s; if (p.stepT > 1.7) { p.stepT = 0; sfx('pstep', 0, 0, 0, sprint ? 1.3 : 0.7); if (puddleAt(p.f, p.x, p.z)) sfx('splash', p.x, p.z, p.f, sprint ? 1.3 : 0.8); }
      } else p.speed = 0;
    }
    if (p.transit) { p.transit.t -= dt; if (p.transit.t <= 0) { p.f = p.transit.f; p.transit = null; } }
  }
  // context actions
  currentPrompt = currentVaultHint && !vault ? `${isTouch ? 'Push forward' : 'Space'}: vault over` : ''; currentVaultHint = false;
  const here = G.cellOf(p);
  if (Math.hypot(rawWx, rawWz) < 0.3) stairRelease = false;
  const onStairs = (here === 'S' || here === 'E' || (here === 'L' && op)) && !p.transit;
  if (onStairs) {
    const canUp = p.f < FLOORS - 1, canDown = p.f > 0;
    // walk into the stairs or the ladder to climb; look down (or push toward the stairwell opening) to go down
    let climbDir = 0;
    if (here === 'S' || here === 'L') {
      const cx = toCell(p.x), cz = toCell(p.z); let ux = 0, uz = -1;
      if (here === 'L') { const L = ladders.find(l => l.x === cx && l.y === cz); if (L) { ux = L.wx; uz = L.wy; } }
      else for (const [ax, az] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) if (cell(p.f, cx + ax, cz + az) === '#') { ux = ax; uz = az; break; }
      const ml = Math.hypot(rawWx, rawWz);
      if (ml > 0.45) {
        const nx = rawWx / ml, nz = rawWz / ml, into = nx * ux + nz * uz, side = here === 'S' ? nx * uz - nz * ux : 0; // side > 0: toward the stairwell opening
        if (into > 0.6) climbDir = (look.pitch < -0.35 || !canUp) ? -1 : 1;
        else if (side > 0.7 && canDown) climbDir = -1;
      }
      if (ml < 0.3) stairRelease = false; // after a climb, let go of the stick before the next one
      if (!stairRelease && climbDir && ((climbDir > 0 && canUp) || (climbDir < 0 && canDown))) { stairPush += dt; } else stairPush = 0;
      if (stairPush > 0.28) { stairPush = 0; if (G.useStairs(p, climbDir) === true) stairRelease = true; }
    } else { stairPush = 0; stairRelease = false; }
    const walkTx = here === 'E' ? null : (canUp && canDown ? 'push in to go up, look down to go down' : canUp ? 'push in to go up' : 'push in to go down');
    currentPrompt = here === 'E' && elevator.locked ? 'Elevator locked out' : walkTx ? `${here === 'S' ? 'Stairs' : 'Ladder'}: ${walkTx}` : `Elevator: ${canUp ? (isTouch ? '▲ up' : inVR ? 'stick up' : 'E up') : ''} ${canDown ? (isTouch ? '▼ down' : inVR ? 'stick down' : 'R down') : ''}`;
    $('btnUp').hidden = !canUp; $('btnDown').hidden = !canDown;
    if (edge.up || (edge.act && canUp)) { const r = G.useStairs(p, 1); if (r === 'locked') hint('The Operator locked the elevator. Use the stairs.', 2); edge.act = false; }
    else if ((edge.down) && canDown) { const r = G.useStairs(p, -1); if (r === 'locked') hint('The elevator is locked out.', 2); }
  } else { $('btnUp').hidden = true; $('btnDown').hidden = true; }

  if (op) {
    // takedown prompt
    const target = G.guards.find(g => !g.down && g.f === p.f && !g.transit && Math.hypot(g.x - p.x, g.z - p.z) < 1.8 &&
      (g.stun > 0 || (Math.abs(ang(Math.atan2(-(p.x - g.x), -(p.z - g.z)) - g.yaw)) > 1.35 && g.state !== 'chase' && g.detect < 1)));
    if (target) currentPrompt = `${isTouch ? 'ACT' : inVR ? 'Trigger' : 'E'}: take down ${target.name}`;
    const nearL = !p.hidden && G.lockerNear(p);
    const AK = isTouch ? 'ACT' : inVR ? 'Trigger' : 'E';
    const body = !target && !p.drag && !p.hidden && !p.inVent && G.bodyNear(p);
    if (!target && p.hidden) currentPrompt = `${AK}: leave the locker`;
    else if (p.drag) currentPrompt = nearL && !nearL.occupied && !nearL.body ? `${AK}: stuff ${p.drag.name} in the locker` : `${AK}: let go of ${p.drag.name}`;
    else if (body) currentPrompt = `${AK}: drag ${body.name}`;
    else if (!target && nearL && !nearL.occupied && !nearL.body) currentPrompt = `${AK}: hide in locker`;
    if (edge.act && !onStairs && p.drag) {
      const st = G.stashBody(); if (st) hint(`${st.name} is out of sight. A guard who checks that locker will find the body.`, 2.5); else G.dropDrag();
    } else if (edge.act && !onStairs && body) {
      if (G.startDrag()) hint('Dragging. Stash the body in a locker or leave it in the dark.', 2.5);
    } else if (edge.act && !onStairs) {
      if (p.hidden) G.exitLocker();
      else { const r = G.tryTakedown(); if (r) { hint(`${r.name} is down.`, 2); shake = 0.4; setTimeout(() => dust.puff(r.x, r.f * FH + 0.05, r.z, 12, 1, 0.45), 700); } else if (nearL) { const e = G.enterLocker(); if (e === 'seen') hint('Not while they can see you.', 1.5); else if (e) { look.yaw = p.yaw; look.pitch = 0; hint('Hidden. Guards may check lockers near where they lost you.', 3); } } }
    }
    // traps: hold to aim (a ghost shows where it lands), release to set; a quick press sets it just ahead
    const trapHeld = !!(keys.KeyQ || touchBtnHeld.trap);
    const tAx = p.x - Math.sin(look.yaw) * 1.2, tAz = p.z - Math.cos(look.yaw) * 1.2;
    if (edge.trap && trapHeld) trapAim = true;
    const placeNow = (edge.trap && !trapHeld) || (trapAim && !trapHeld);
    trapGhost.visible = trapAim && trapHeld && G.trapStock > 0 && !p.inVent;
    if (trapGhost.visible) { const ok = G.trapSpotOk(tAx, tAz); trapGhost.position.set(ok ? tAx : p.x, p.f * FH, ok ? tAz : p.z); trapGhost.userData.update(0, false, ok); }
    if (placeNow) { trapAim = false; if (G.placeTrap(tAx, tAz)) hint('Shock trap set.', 1.5); else hint(G.trapStock <= 0 ? 'No traps left. One recharges every 45 seconds.' : 'Cannot place a trap here.', 1.5); }
    if (edge.aux) { if (p.nvBat > 5) { p.nv = !p.nv; sfx('beep'); } }
    if (edge.decoy) { if (G.throwDecoy(look.yaw)) hint('Decoy thrown. It starts beeping in a few seconds.', 2); else hint(G.decoyStock <= 0 ? 'No decoys left. One recharges every 50 seconds.' : 'Cannot throw from here.', 1.5); }
    if (p.inVent && !currentPrompt) currentPrompt = 'Crawling through a vent. Guards cannot follow.';
  } else {
    // flashlight battery: drains while on, recharges while off; low charge flickers until you smack it
    if (p.flashBat === undefined) { p.flashBat = 100; p.flashOut = 1; p.smackT = 0; }
    p.flashBat = Math.max(0, Math.min(100, p.flashBat + (p.flashOn ? -dt * 1.1 : dt * 2.6))); p.smackT = Math.max(0, p.smackT - dt); p.smackAnim = Math.max(0, (p.smackAnim || 0) - dt);
    let want = p.flashOn ? 1 : 0;
    if (p.flashOn && p.flashBat <= 0) { want = 0; if (!p.deadHint) { p.deadHint = true; hint('Your flashlight died. Switch it off for a bit to recharge it.', 3); } }
    else if (p.flashOn && p.flashBat < 25 && p.smackT <= 0) { p.flick = (p.flick || 0) - dt; if (p.flick <= 0) { p.flick = 0.04 + Math.random() * 0.25; p.flickV = Math.random() < (0.3 + (25 - p.flashBat) / 40) ? 0.08 + Math.random() * 0.3 : 1; } want = p.flickV ?? 1; if (!p.lowHint) { p.lowHint = true; hint(`Battery low. Press ${isTouch ? 'LIGHT' : 'F'} to smack the flashlight steady.`, 3); } }
    if (p.flashBat > 30) { p.lowHint = false; p.deadHint = false; }
    p.flashOut += (want - p.flashOut) * Math.min(1, dt * 30); p.flash = p.flashOut > 0.35;
    if (edge.aux) {
      if (p.flashOn && p.flashBat > 0 && p.flashBat < 25 && p.smackT <= 0) { p.smackT = 6; p.smackAnim = 0.3; shake = Math.max(shake, 0.12); sfx('ui'); hint('Smacked it. The light steadies for now.', 1.5); }
      else { p.flashOn = !p.flashOn; sfx('ui'); }
    }
    if (edge.trap) { if (G.ping(look.yaw)) { if (G.netClient && G.pingMark) net.act('ping', { pt: [G.pingMark.x, G.pingMark.z, G.pingMark.f] }); sfx('radio'); hint('Teammates are on their way to your mark.', 2); } }
    // grab the intruder
    const o = G.op, d = o.f === p.f && !o.transit ? Math.hypot(o.x - p.x, o.z - p.z) : 99;
    const facing = Math.abs(ang(Math.atan2(-(o.x - p.x), -(o.z - p.z)) - look.yaw)) < 0.8;
    let holdWant = null;
    if (d < 2 && facing && !o.down && !o.inVent && G.sight({ ...p, yaw: look.yaw, flash: p.flashOn }, o, false, false, look.yaw) > 0) {
      currentPrompt = `${isTouch ? 'ACT' : 'E'}: GRAB THE INTRUDER`;
      if (edge.act) { if (G.netClient) { net.act('grab'); hint('Grabbing…', 1); } else { o.down = true; G.end(true, 'You grabbed the intruder. The facility is secure.'); } }
    } else if (G.lockerNear(p, 1.6)) {
      const l = G.lockerNear(p, 1.6);
      currentPrompt = `${isTouch ? 'ACT' : 'E'}: open the locker`;
      if (edge.act && G.netClient) { net.act('locker', { lk: lockers.indexOf(l) }); sfx('locker', l); }
      else if (edge.act) { l.open = 1; sfx('locker', l); if (o.hidden === l) { o.down = true; G.end(true, 'You found the intruder hiding in a locker.'); } else G.later(1.2, () => { l.open = 0; }); }
    } else {
      // breaker or door breach
      const z = G.zoneAt(p.f, p.x, p.z), b = breakers[z];
      if (b && b.f === p.f && toCell(p.x) === b.x && toCell(p.z) === b.y && G.zones[z].power !== 'on' && !G.genOnline) { holdWant = 'breaker'; currentPrompt = `Hold ${isTouch ? 'ACT' : 'E'}: reset breaker`; }
      const fx = toCell(p.x - Math.sin(look.yaw) * 1.4), fz = toCell(p.z - Math.cos(look.yaw) * 1.4);
      const dd = cell(p.f, fx, fz) === 'D' ? doorAt(p.f, fx, fz) : null;
      if (dd && dd.state === 'locked') { holdWant = 'breach'; currentPrompt = `Hold ${isTouch ? 'ACT' : 'E'}: cut through the blast door`; p._door = dd; }
    }
    const held = keys.KeyE || touchBtnHeld.act || (padPrev[0]) || (inVR && controllers.some(c => c.userData.src && c.userData.src.handedness === 'right' && c.userData.src.gamepad && c.userData.src.gamepad.buttons[0].pressed));
    if (holdWant && held) {
      if (holdKind !== holdWant) { holdKind = holdWant; holdT = 0; }
      holdT += dt; const need = holdWant === 'breaker' ? 2 : 3.5;
      if (holdWant === 'breach' && p._door) { p._door.cut = Math.max(p._door.cut || 0, holdT / need); p._door.cutT = G.time; }
      currentPrompt += ` ${Math.min(100, Math.floor(holdT / need * 100))}%`;
      if (holdT >= need) {
        if (holdWant === 'breaker' && G.netClient) net.act('breaker', { bz: G.zoneAt(p.f, p.x, p.z) });
        else if (holdWant === 'breach' && G.netClient) net.act('breach', { bd: doors.indexOf(p._door) });
        else if (holdWant === 'breaker') { const z = G.zoneAt(p.f, p.x, p.z); G.zones[z].power = 'on'; G.zones[z].flicker = 0.5; sfx('clunk', z); G.say('You', `Breaker reset. ${zoneName(z)} is back up.`, false); }
        else { p._door.state = 'breached'; sfx('door', p._door); G.say('You', 'Blast door breached.', false); }
        holdT = 0; holdKind = null;
      }
    } else { holdT = 0; holdKind = null; }
  }
  if (edge.tablet) G.toggleTablet();
}

// ---------- render sync ----------
let shake = 0;
const tmpV = new THREE.Vector3();
let specI = 0;
const camFx = { ph: 0, px: 0, pz: 0, roll: 0 };
function specTarget() {
  if (!G.netClient || !G.player.down) return null;
  const alive = G.guards.filter(g => !g.down && g !== G.player); if (!alive.length) return null;
  return alive[((specI % alive.length) + alive.length) % alive.length];
}
function syncScene(dt, t) {
  const spec = specTarget();
  const p = G.player, f = spec ? spec.f : p.f;
  world.setActiveFloor(f);
  world.updateZones(G.zones, f, t, G.mode === 'operator' && G.op.nv);
  world.updateDoors(dt); world.updateLockers(dt); sparks.update(dt); dust.update(dt); world.water(dt); prints.update(G.prints || [], f, G.time); world.updateVents(dt, G.op.x, G.op.z, G.op.f); world.alarm(dt, G.alarm > 0, t);
  if (G.netClient) cameras.forEach(c => { c.yaw = c.yaw0 + Math.sin(G.time * 0.45 + c.ph) * 0.62; c.live = G.zones[c.zone].power === 'on'; });
  world.updateCams(t);
  if (G.alarm > 0) { alarmKT = (alarmKT || 0) - dt; if (alarmKT <= 0) { alarmKT = 4; audio.klaxon(); } } else alarmKT = 0;
  for (const dm of world.doorMeshes) { const d = dm.userData.door; if (d.f === p.f && d.state === 'locked' && d.cut > 0 && G.time - (d.cutT || 0) < 0.3 && Math.random() < 0.7) { const cp = world.cutPoint(dm); sparks.burst(cp.x, cp.y, cp.z, 3); } }
  for (const d of world.slams) if (d.f === p.f) { const dx = cellCenter(d.x), dz = cellCenter(d.y); dust.puff(dx, f * FH + 0.05, dz, 18, 1.3, 0.55); sparks.burst(dx, f * FH + 0.1, dz, 10); const near = Math.hypot(dx - p.x, dz - p.z); if (near < 12) { shake = Math.max(shake, 0.3 * (1 - near / 12)); rumble(0.2, 0.6 * (1 - near / 12), 300); } } world.beamDust(t); world.updateElevators(dt, p.x, p.z, p.f, elevator.locked);
  { const sk = world.storm(dt, p.f); if (sk >= 0) setTimeout(() => { if (G && !G.over) audio.thunder(sk); }, (0.3 + sk * 1.3) * 1000); }
  leaks.group.visible = f === 0; if (f === 0) leaks.update(dt);
  // camera
  const crouch = G.mode === 'operator' ? (p.crouch || p.inVent) : p.crouch;
  const eye = p.hidden ? 1.55 : p.inVent ? 0.7 : slide ? 0.82 : crouch ? 1.0 : 1.62;
  // step-synced head bob: dip on each footfall, sway side to side, lean into strafes, FOV kick when sprinting
  const spd = p.speed || 0, mv = Math.min(1, spd / 3);
  camFx.ph += dt * (spd > 0.05 ? 4 + spd * 1.7 : 0);
  const bob = -Math.abs(Math.sin(camFx.ph)) * 0.045 * mv + 0.02 * mv;
  const vx = (p.x - camFx.px) / Math.max(dt, 1e-3), vz = (p.z - camFx.pz) / Math.max(dt, 1e-3); camFx.px = p.x; camFx.pz = p.z;
  const side = vx * Math.cos(look.yaw) - vz * Math.sin(look.yaw);
  camFx.roll += ((Math.abs(side) < 20 ? -side * 0.006 : 0) + Math.sin(camFx.ph) * 0.006 * mv - camFx.roll) * Math.min(1, dt * 6);
  const fov = baseFov() + (spd > 4 ? 7 : 0) + (slide ? 4 : 0) + (p.crouch && !slide ? -2 : 0);
  if (slide) camFx.roll += (0.07 - camFx.roll) * Math.min(1, dt * 8);
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 5); camera.updateProjectionMatrix(); }
  if (inVR) {
    // room-scale: stepping in real life moves you too, but walls stop you; the view stays centred on your body
    const ry = rig.rotation.y, rc0 = Math.cos(ry), rs0 = Math.sin(ry), hx = camera.position.x * rc0 + camera.position.z * rs0, hz = -camera.position.x * rs0 + camera.position.z * rc0;
    if (vrPrevRig && Math.abs(ang(ry - vrPrevYaw)) < 1e-4 && !p.transit && !p.down && !p.hidden && !(p.lock > 0) && !(p.stun > 0) && !vault && !(G.mode === 'operator' && G.op.lock > 0)) {
      const ddx = hx - vrPrevRig.hx, ddz = hz - vrPrevRig.hz; if (Math.hypot(ddx, ddz) > 1e-4 && Math.hypot(ddx, ddz) < 0.5) G.collide(p, p.x + ddx, p.z + ddz, G.mode === 'operator' ? 'op' : 'sec');
    }
    rig.position.set(p.x - hx, f * FH, p.z - hz); vrPrevRig = { hx, hz }; vrPrevYaw = ry;
    if (p.inVent) rig.position.y -= Math.max(0, camera.position.y - 0.7); // squeeze into the duct
  } else {
    rig.position.set(spec ? spec.x : p.x, f * FH, spec ? spec.z : p.z); rig.rotation.set(0, 0, 0);
    if (!spec && Math.abs(lean) > 0.01) { // lean out, but not through walls
      const lx = Math.cos(look.yaw) * lean * 0.62, lz = -Math.sin(look.yaw) * lean * 0.62;
      if (!'#TKv'.includes(cell(p.f, toCell(p.x + lx * 1.4), toCell(p.z + lz * 1.4)))) { rig.position.x += lx; rig.position.z += lz; }
    }
    if (vault) { const k = Math.min(1, vault.t); camFx.vaultLift = Math.sin(k * Math.PI) * 0.55; } else camFx.vaultLift = (camFx.vaultLift || 0) * 0.8;
    if (G.mode === 'operator' && G.op.lock > 0 && G.op.tdTarget) { // takedown: turn toward the guard and drop down with them
      const tg = G.op.tdTarget; look.yaw += ang(Math.atan2(-(tg.x - p.x), -(tg.z - p.z)) - look.yaw) * Math.min(1, dt * 10); look.pitch += (-0.45 - look.pitch) * Math.min(1, dt * 6);
      camFx.tdDip = Math.sin(Math.min(1, G.op.lock / 1.1) * Math.PI) * 0.35;
    } else camFx.tdDip = 0;
    if (spec) { look.yaw += ang(spec.yaw + (spec.lookOff || 0) - look.yaw) * Math.min(1, dt * 4); look.pitch *= 0.9; rig.position.x += Math.sin(look.yaw) * 1.6; rig.position.z += Math.cos(look.yaw) * 1.6; }
    const trs = p.transit && p.transit.f !== undefined && p.transit.f !== p.f ? Math.sign(p.transit.f - p.f) * (1 - p.transit.t / p.transit.total) * (p.transit.ladder ? FH * 0.85 : 1.6) : 0;
    if (p.transit && p.transit.ladder && !inVR) { const L = ladders.find(l => l.x === toCell(p.x) && l.y === toCell(p.z)); if (L) { const wy = Math.atan2(-L.wx, -L.wy); look.yaw += ang(wy - look.yaw) * Math.min(1, dt * 6); look.pitch += ((p.transit.f > p.f ? 0.5 : -0.35) - look.pitch) * Math.min(1, dt * 3); } }
    camera.position.y += ((spec ? 2.1 : eye + bob + trs + (camFx.vaultLift || 0) - (camFx.tdDip || 0)) - camera.position.y) * Math.min(1, dt * 10);
    const sway = mapDef.id === 'ship' ? Math.sin(t * 0.55) * 0.018 : 0, heave = mapDef.id === 'ship' ? Math.sin(t * 0.37 + 1) * 0.01 : 0;
    camera.rotation.set(look.pitch + heave + (Math.random() - 0.5) * shake * 0.05, look.yaw, sway + camFx.roll - lean * 0.18, 'YXZ');
    shake = Math.max(0, shake - dt);
  }
  hands.visible = !inVR && !p.hidden && !(G.netClient && p.down) && !p.down;
  if (hands.visible) {
    const sp = Math.min(1, (p.speed || 0) / 3), u = hands.userData, opm = G.mode === 'operator';
    const callK = !opm ? Math.max(0, Math.min(1, (t - fpCallT) / 0.25, (fpCallT + 1.9 - t) / 0.35)) : 0; // radio up to the mouth while calling out
    u.pad.visible = u.scr.visible = opm; u.L.visible = opm || callK > 0; u.torchR.visible = !opm; u.radioFP.visible = callK > 0;
    // lag behind the view when turning, bob with steps
    const dy = ang(look.yaw - u.lastYaw), dp = look.pitch - u.lastPitch; u.lastYaw = look.yaw; u.lastPitch = look.pitch;
    u.swayX += (Math.max(-0.05, Math.min(0.05, dy * 0.6)) - u.swayX) * Math.min(1, dt * 10);
    u.swayY += (Math.max(-0.04, Math.min(0.04, -dp * 0.5)) - u.swayY) * Math.min(1, dt * 10);
    const stepPh = t * (6 + (p.speed || 0) * 1.6);
    hands.position.set(u.swayX + Math.sin(stepPh * 0.5) * 0.008 * sp, u.swayY - Math.abs(Math.sin(stepPh * 0.5)) * 0.012 * sp - (p.crouch ? 0.01 : 0), 0);
    hands.rotation.z = u.swayX * 1.5;
    u.L.position.y = -0.25 + (G.tabletOpen ? 0.07 : 0);
    const lk = opm ? G.op.lock : 0;
    const lkk = lk > 0 && G.op.tdTarget ? Math.sin(Math.min(1, lk / 1.1) * Math.PI) : 0;
    u.R.position.set(0.22 - 0.16 * lkk, -0.25 + 0.12 * lkk, -0.38 - 0.12 * lkk); u.R.rotation.set(-0.45 + 0.5 * lkk, -0.25 - 0.9 * lkk, -0.1 + 0.4 * lkk);
    if (lkk > 0) { u.pad.visible = u.scr.visible = false; u.L.position.set(-0.2 + 0.12 * lkk, -0.25 + 0.14 * lkk, -0.4 - 0.08 * lkk); u.L.rotation.set(0.55 - 0.4 * lkk, 0.3 + 0.8 * lkk, 0.1); }
    if (opm && p.transit && p.transit.ladder) { // climbing: hands take the rungs in turn
      u.pad.visible = u.scr.visible = false; const k = 1 - p.transit.t / p.transit.total, cph = k * Math.PI * 6;
      u.L.position.set(-0.16, -0.16 + Math.sin(cph) * 0.08, -0.36); u.L.rotation.set(0.25, 0.3, 0.1);
      u.R.position.set(0.16, -0.16 - Math.sin(cph) * 0.08, -0.36); u.R.rotation.set(-0.3, -0.25, -0.1);
    } else if (opm && p.inVent) { // crawling: both palms reach forward in turn
      u.pad.visible = u.scr.visible = false; const cph = t * (3 + (p.speed || 0) * 2.2), mvv = Math.min(1, (p.speed || 0) / 1.2);
      u.L.position.set(-0.2, -0.36 + Math.max(0, Math.sin(cph)) * 0.05 * mvv, -0.42 - Math.sin(cph) * 0.12 * mvv); u.L.rotation.set(-1.9, 0.15, 0.2);
      u.R.position.set(0.2, -0.36 + Math.max(0, -Math.sin(cph)) * 0.05 * mvv, -0.42 + Math.sin(cph) * 0.12 * mvv); u.R.rotation.set(-1.9, -0.15, -0.2);
    } else if (opm && !(G.op.lock > 0 && G.op.tdTarget)) { u.L.position.x = -0.2; u.L.position.z = -0.4; u.L.rotation.set(0.55, 0.3, 0.1); u.R.rotation.set(-0.45, -0.25, -0.1); }
    if (!opm) { const sm = p.smackAnim > 0 ? Math.sin(p.smackAnim / 0.3 * Math.PI) : 0; u.R.position.set(0.2, -0.22 - sm * 0.05, -0.36); u.R.rotation.set(0.05 + sm * 0.4, -0.05, -0.1); u.torchR.children[1].material.color.setScalar(0.13 + 0.87 * (p.flashOn ? (p.flashOut ?? 1) : 0)); u.torchR.children[1].material.color.b *= 0.82; }
    else u.R.rotation.set(-0.45, -0.25, -0.1);
    const tapK = opm && !(lkk > 0) && !(p.transit && p.transit.ladder) && !p.inVent ? Math.max(0, Math.min(1, (t - fpTapT) / 0.18, (fpTapT + 0.75 - t) / 0.3)) : 0;
    if (tapK > 0) { const e = tapK * tapK * (3 - 2 * tapK), poke = Math.max(0, Math.sin((t - fpTapT) * 18)) * 0.012 * e; // reach across, index finger out, a quick press on the screen
      const TP = [-0.27, 0.1, -0.07]; u.R.position.set(0.22 + TP[0] * e, -0.25 + TP[1] * e - poke, -0.38 + TP[2] * e); u.R.rotation.set(-0.45 + 0.25 * e, -0.25 + 1.35 * e, -0.1 + 0.15 * e); }
    if (callK > 0) { const e = callK * callK * (3 - 2 * callK); u.L.position.set(-0.24 + 0.11 * e, -0.5 + 0.37 * e, -0.36 + 0.05 * e); u.L.rotation.set(0.4 + 0.75 * e, 0.25 + 0.15 * e, 0.1 + 0.25 * e); u.radioFP.userData.scr.material.color.setHex(Math.sin(t * 14) > 0 ? 0x7fd79a : 0x4a8a62); u.L.updateMatrix(); u.radioFP.quaternion.copy(u.L.quaternion).invert().multiply(radioQ); } // held upright, face toward the player
    u.screenMat.color.setHex(G.op.maxDetect >= 1 ? 0xff9a8a : 0x9aa6a0);
    u.wuScr.material.color.setHex(G.op.maxDetect >= 1 ? 0xff6050 : (Math.sin(t * 3) > 0.9 ? 0xffffff : 0xb8d8c0));
    u.pad.userData.caseG.visible = u.pad.visible; u.wu.visible = opm; // tablet case and wrist unit are the Operator's kit only
    { // fingers: grip the tablet and torch, flex while moving, clench in a chokehold, splay on rungs and vent floors
      const climbing = opm && p.transit && p.transit.ladder, crawl = opm && p.inVent, k = Math.min(1, dt * 10);
      const flex = Math.sin(t * 5.5) * 0.08 * sp;
      const lc = climbing ? 0.95 + Math.sin(t * 9) * 0.2 : crawl ? 0.05 : lkk > 0 ? 1.15 : !opm ? 1.05 : 0.62; // Security's left hand only shows holding the radio
      const rc = climbing ? 0.95 - Math.sin(t * 9) * 0.2 : crawl ? 0.05 : lkk > 0 ? 1.25 : !opm ? (1.08 + (p.smackAnim > 0 ? 0.25 : 0)) : 0.38 + flex;
      u.curlHand(u.lh, lc, crawl ? 1 : 0, k); u.curlHand(u.rh, rc, crawl ? 1 : 0, k);
      if (!opm) { // flashlight switch: the thumb presses the tail cap and the light jolts a little in the hand
        if (u.lastFlash === undefined) u.lastFlash = !!p.flashOn; if (!!p.flashOn !== u.lastFlash) { u.lastFlash = !!p.flashOn; u.clickT = t; }
        const ck = Math.max(0, 1 - Math.abs(t - (u.clickT ?? -9) - 0.07) / 0.09);
        if (ck > 0) { const th = u.rh.userData; th.tb.rotation.x -= 0.45 * ck; th.tb2.rotation.x -= 0.7 * ck; u.R.position.z += 0.008 * ck; u.R.rotation.x -= 0.05 * ck; }
      }
      const tapP = opm ? Math.max(0, Math.min(1, (t - fpTapT) / 0.12, (fpTapT + 0.75 - t) / 0.25)) : 0;
      if (tapP > 0) { u.rh.userData.fingers.forEach((segs, fk) => segs.forEach((g, j) => { g.rotation.x = fk === (u.rh.userData.side > 0 ? 0 : 3) ? g.rotation.x * (1 - tapP) - 0.08 * tapP : g.rotation.x * (1 - tapP) - 1.35 * [1, 1.2, 0.9][j] * tapP; })); } // index out, the rest curled
    }
    if (opm && tablet && (!u.tex || t - (u.texT || 0) > 1)) {
      u.texT = t; if (!G.tabletOpen) tablet.draw();
      if (!u.tex) { u.tex = new THREE.CanvasTexture(tablet.canvas); u.tex.colorSpace = THREE.SRGBColorSpace; u.screenMat.map = u.tex; u.screenMat.needsUpdate = true; }
      u.tex.image = tablet.canvas; u.tex.needsUpdate = true;
    }
  }
  const tr = p.transit; fade.material.opacity = tr ? Math.min(1, Math.sin((1 - tr.t / tr.total) * Math.PI) * 1.6) : 0;
  $('fade').style.opacity = inVR ? 0 : fade.material.opacity; fade.visible = inVR;
  // fog
  const zst = G.zones[G.zoneAt(p.f, p.x, p.z)];
  const fogD = zst.steam > 0 ? 0.22 : zst.power === 'on' ? 0.022 : 0.04;
  scene.fog.density += (fogD - scene.fog.density) * Math.min(1, dt * 2);
  { envScanT -= dt; if (envScanT <= 0) { envScanT = 1; envScan(); }
    const want = zst.power === 'on' ? 1 : 0.3; if (Math.abs(want - envK) > 0.01) { envK += (want - envK) * Math.min(1, dt * 3); for (const [m, b] of envMats) m.envMapIntensity = b * envK; } }
  scene.fog.color.setHex(zst.steam > 0 ? 0x30363a : zst.power === 'on' ? 0x0b0d10 : zst.power === 'emer' ? 0x0c0505 : 0x020304); // lit haze when the lights are on
  updateFX(dt, t, p, zst);
  // guards
  const ownLight = G.mode === 'security' && p.flashOn && !p.down && (p.flashOut ?? 1) > 0.02;
  let spotI = ownLight ? 1 : 0;
  G.guards.forEach((g, i) => {
    const m = guardMeshes[i];
    if (g.isPlayer && !g.remote) { m.visible = false; return; }
    m.visible = g.f === f && !g.transit && !g.stashed;
    if (!m.visible) return;
    const chokeT = g.down && g.tdBy && g.downT < 1.0 ? 1 - g.downT : 0;
    m.position.set(g.x, f * FH, g.z); m.rotation.set(0, g.yaw, 0);
    if (chokeT > 0) { const k = Math.min(1, (1 - chokeT) * 4) * 0.35; m.position.x += (g.tdBy.x - g.x) * k; m.position.z += (g.tdBy.z - g.z) * k; }
    if (!g.down && (g.state === 'chase' || g.speed > 3.5) && g !== p) { g._br = (g._br || 0) - dt; if (g._br <= 0) { g._br = 1.1 + Math.random() * 0.4; audio.breath(g.x, g.z, g.f, g.state === 'chase' ? 1.3 : 0.8); } }
    if (g.talkT > 0) g.talkT -= dt;
    if (g.stun > 0 && !g.down && (g._sp = (g._sp || 0) - dt) <= 0) { g._sp = 0.12 + Math.random() * 0.15; sparks.burst(g.x + (Math.random() - 0.5) * 0.4, f * FH + 0.6 + Math.random() * 0.9, g.z + (Math.random() - 0.5) * 0.4, 5); }
    animateHuman(m, { speed: g.down ? 0 : g.speed, crouch: g.crouch || (g.state === 'breaker' && g.timer > 0), down: g.down && !(chokeT > 0), choke: chokeT, lookOff: g.lookOff || 0, aim: g.flash && !g.down, breach: !!g.breach, stun: g.stun > 0, chase: g.state === 'chase', cautious: g.state === 'investigate' || g.state === 'search' || g.state === 'checkLocker', talk: g.talkT > 0, dragged: !!g.dragged, t }, dt);
    m.userData.lens.material.color.setHex(g.flash && !g.down ? 0xfff6d0 : 0x333333);
    if (m.userData.halo) { m.userData.halo.visible = !!g.flash && !g.down; m.userData.halo.material.opacity = 0.75 + Math.sin(t * 13 + i) * 0.08; }
    if (g.flash && !g.down && spotI < world.spots.length) {
      const s = world.spots[spotI++];
      m.userData.torch.getWorldPosition(tmpV);
      s.light.position.copy(tmpV); s.light.intensity = (Math.sin(t * 0.7 + i * 3) > 0.985 && Math.random() < 0.5) ? 6 : 40;
      const fy = g.yaw + (g.lookOff || 0); const dir = new THREE.Vector3(-Math.sin(fy), -0.12, -Math.cos(fy));
      s.light.target.position.copy(tmpV).addScaledVector(dir, 6);
      s.beam.visible = true; s.beam.position.copy(tmpV); s.beam.lookAt(s.light.target.position);
      const camD = Math.hypot(g.x - p.x, g.z - p.z); s.beam.material.opacity = (zst.steam > 0 ? 0.18 : 0.08) * Math.max(0.2, Math.min(1, (camD - 1) / 7));
    }
    if (g.speed > 0.1 && Math.random() < dt * 2 && g.speed > 3) { } // reserved
  });
  // player flashlight (security)
  if (ownLight) {
    const s = world.spots[0];
    let pos = new THREE.Vector3(), dir = new THREE.Vector3();
    const rc = inVR && controllers.find(c => c.userData.hand === 'right' && c.userData.src);
    if (rc) { rc.getWorldPosition(pos); dir.set(0, 0, -1).applyQuaternion(rc.getWorldQuaternion(new THREE.Quaternion())); p.lookYaw = Math.atan2(-dir.x, -dir.z); }
    else { camera.getWorldDirection(dir); if (hands.visible) { hands.userData.torchR.children[1].getWorldPosition(pos); pos.addScaledVector(dir, 0.05); } else { camera.getWorldPosition(pos); pos.addScaledVector(dir, 0.2); pos.y -= 0.25; }
      if ('#TK'.includes(cell(p.f, toCell(pos.x), toCell(pos.z)))) { camera.getWorldPosition(pos); pos.y -= 0.15; } } // hugging a wall: keep the bulb on our side of it
    s.light.position.copy(pos); s.light.target.position.copy(pos).addScaledVector(dir, 6); s.light.intensity = 48 * (p.flashOut ?? 1) * (0.55 + 0.45 * Math.min(1, (p.flashBat ?? 100) / 40));
    s.beam.visible = !!rc; if (rc) { s.beam.position.copy(pos); s.beam.lookAt(s.light.target.position); }
  }
  for (; spotI < world.spots.length; spotI++) { world.spots[spotI].light.intensity = 0; world.spots[spotI].beam.visible = false; }
  // operator body (security mode)
  if (selfBody) {
    const show = !inVR && !spec && !p.hidden && !p.inVent && !p.transit && !p.down && !(G.mode === 'operator' && G.op.lock > 0 && G.op.tdTarget);
    selfBody.visible = show;
    if (show) {
      const back = slide ? 0.4 : p.crouch ? 0.3 : 0.14;
      selfBody.position.set(p.x + Math.sin(look.yaw) * back, f * FH + (camFx.vaultLift || 0) * 0.8, p.z + Math.cos(look.yaw) * back); selfBody.rotation.set(0, look.yaw, -lean * 0.12, 'YXZ');
      animateHuman(selfBody, { speed: p.speed || 0, crouch: !!p.crouch || !!slide, t }, dt);
    }
  }
  if (opMesh) {
    const o = G.op; opMesh.visible = o.f === f && !o.transit && !o.inVent && !o.hidden;
    opMesh.position.set(o.x, f * FH, o.z); opMesh.rotation.set(0, o.yaw, 0);
    if (opMesh.userData.opGlow) { const gl = 0.45 + 0.15 * Math.sin(t * 2.1) + (o.lock > 0 ? 0.25 : 0); opMesh.userData.opGlow[1].opacity = gl; }
    animateHuman(opMesh, { speed: o.speed, crouch: o.crouch, down: o.down, choking: o.lock > 0 && !!o.tdTarget, t }, dt);
  }
  // traps
  while (trapMeshes.length < G.traps.length) { const m = makeTrapMesh(); scene.add(m); trapMeshes.push(m); }
  trapMeshes.forEach((m, i) => {
    const tr = G.traps[i]; m.visible = !!tr && tr.f === f && (G.mode === 'operator' || Math.hypot(tr.x - p.x, tr.z - p.z) < 4);
    if (tr && m.visible) { m.position.set(tr.x, tr.f * FH, tr.z); m.userData.update(t, tr.armed > 0); }
  });
  // security ping marker
  if (G.pingMark && G.pingMark.f === f && t - (G.pingMark.rt || (G.pingMark.rt = t)) < 8) { pingMesh.visible = true; pingMesh.position.set(G.pingMark.x, f * FH + 0.05, G.pingMark.z); pingMesh.scale.setScalar(1 + Math.sin(t * 6) * 0.15); } else pingMesh.visible = false;
  // decoys
  while (decoyMeshes.length < G.decoys.length) { const dm = makeDecoyMesh(); scene.add(dm); decoyMeshes.push(dm); }
  decoyMeshes.forEach((dm, i) => { const d = G.decoys[i]; dm.visible = !!d && d.f === f; if (d) { const k = Math.min(1, d.t / 0.6); dm.position.set(d.fx + (d.x - d.fx) * k, d.f * FH + Math.sin(k * Math.PI) * 1.2, d.fz + (d.z - d.fz) * k); dm.rotation.set(k < 1 ? d.t * 14 : 0, k < 1 ? d.t * 9 : 0.6, 0); dm.userData.led.material.color.setHex(d.t > d.fuse && Math.sin(t * 14) > 0 ? 0xff3322 : 0x441111); } });
  // steam
  for (let q = 0; q < 4; q++) {
    const z = f * 4 + q, zs = G.zones[z]; if (zs.steam <= 0) continue;
    const c = world.zoneCenters[z], col = zs.power === 'on' ? 0xf2ece0 : zs.power === 'emer' ? 0xb04030 : 0x3a4248;
    for (let k = 0; k < 2; k++) if (Math.random() < 0.6) {
      const x = c.x + (Math.random() - 0.5) * 30, zz = c.z + (Math.random() - 0.5) * 18;
      if (cell(f, toCell(x), toCell(zz)) === '.') steam.emit(x, f * FH + 0.6 + Math.random() * 2, zz, col);
    }
    // burst pipes: a couple of hard jets per wing from the overhead pipe runs
    const jets = steamJets[z] || (steamJets[z] = [0, 1].map(k => { for (let i = 0; i < 40; i++) { const x = toCell(c.x + (Math.random() - 0.5) * 28), y = toCell(c.z + (Math.random() - 0.5) * 16); if (cell(f, x, y) !== '.') continue; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (cell(f, x + dx, y + dy) === '#') return { x: (x + 0.5 + dx * 0.45) * C, z: (y + 0.5 + dy * 0.45) * C, dx: -dx, dz: -dy, y: f * FH + 2.7 + Math.random() * 0.4 }; } return null; }));
    for (const j of jets) if (j && Math.random() < 0.8) steam.jet(j.x, j.y, j.z, j.dx, j.dz, col);
  }
  steam.update(dt);
  // turbines idle spin
  { let hum = 0;
    world.floors[f].children.forEach(c => { if (!c.userData.spin) return; const on = G.zones[G.zoneAt(f, c.position.x, c.position.z)].power === 'on';
      c.userData.spd = (c.userData.spd ?? 1) + ((on ? 1 : 0.06) - (c.userData.spd ?? 1)) * Math.min(1, dt * (on ? 0.5 : 0.25)); // spins down slowly when cut, back up when restored
      const r = (c.userData.rate || 1.2) * c.userData.spd * dt; if (c.userData.axis === 'z') c.userData.spin.rotation.z += r; else c.userData.spin.rotation.y += r;
      if (c.userData.wheel) c.userData.wheel.rotation.z = Math.sin(t * 0.3) * 0.4;
      if (c.userData.glow) c.userData.glow.emissiveIntensity = c.userData.spd * (0.8 + Math.sin(t * 9) * 0.1);
      const d = Math.hypot(c.position.x - p.x, c.position.z - p.z); hum = Math.max(hum, c.userData.spd * Math.max(0, 1 - d / 16)); });
    audio.hum(hum); }
  audio.setListener(p.x, p.z, p.f, look.yaw);
}


// ---------- menu cinematic ----------
let cine = null;
function cineShots() {
  const shots = [];
  let mach = null; world.floors.forEach((F, i) => { if (mach) return; const c = F.children.find(c => c.userData.machine); if (c) mach = { f: i, x: c.position.x, z: c.position.z }; });
  if (mach) shots.push({ f: mach.f, kind: 'orbit', cx: mach.x, cz: mach.z });
  const wf = mapDef.windows[0] ?? 1; shots.push({ f: wf, kind: 'windows' });
  const d = doors.find(d => d.f === 0 && cell(0, d.axis === 'z' ? d.x + 3 : d.x, d.axis === 'z' ? d.y : d.y + 3) === '.') || doors[0];
  if (d) shots.push({ f: d.f, kind: 'door', d });
  return shots;
}
function menuCine(dt, t) {
  if (!cine || cine.map !== mapDef.id) {
    if (cine && cine.guard) scene.remove(cine.guard);
    cine = { map: mapDef.id, shots: cineShots(), i: 0, t: 0, guard: makeHuman({ kind: 'guard', idx: 1, uniform: mapDef.id }) }; scene.add(cine.guard); cine.guard.visible = false;
  }
  const S = cine.shots[cine.i % cine.shots.length], DUR = 10; cine.t += dt;
  if (cine.t > DUR) { cine.t = 0; cine.i++; return; }
  const k = cine.t / DUR, fadeA = Math.max(0, 1 - cine.t / 0.8, 1 - (DUR - cine.t) / 0.8);
  $('fade').style.opacity = fadeA.toFixed(2);
  world.setActiveFloor(S.f);
  const fakeZones = Array.from({ length: 12 }, (_, i) => ({ power: i % 4 === 1 ? 'emer' : i % 4 === 3 ? 'dark' : 'on', steam: 0, flicker: 0 }));
  world.updateZones(fakeZones, S.f, t, false); world.updateDoors(dt); world.beamDust(t); world.water(dt); world.updateCams(t);
  const sk = world.storm(dt, S.f); if (sk >= 0) setTimeout(() => { if (!G) audio.thunder(sk); }, (0.3 + sk * 1.3) * 1000);
  rig.position.set(0, S.f * FH, 0); rig.rotation.set(0, 0, 0);
  const look = new THREE.Vector3(); let cx, cy, cz;
  if (S.kind === 'orbit') { const a = 0.8 + k * 1.1; cx = S.cx + Math.sin(a) * 6.5; cz = S.cz + Math.cos(a) * 6.5; cy = 2.0 + Math.sin(k * Math.PI) * 0.8; look.set(S.cx, S.f * FH + 1.6, S.cz); }
  else if (S.kind === 'windows') { cx = W * C * (0.3 + k * 0.3); cz = C * 2.3; cy = 1.75; look.set(cx + 1.2, S.f * FH + 1.85, C); }
  else { const d = S.d, ax = d.axis === 'z' ? 1 : 0, ay = 1 - ax; const dx = (d.x + 0.5) * C, dz = (d.y + 0.5) * C; cx = dx + ax * (9 - k * 5); cz = dz + ay * (9 - k * 5); cy = 1.55; look.set(dx, S.f * FH + 1.6, dz); }
  camera.position.set(cx, cy, cz); camera.lookAt(look);
  world.spots.forEach(s => { s.light.intensity = 0; s.beam.visible = false; });
  // a lone guard walks through the door shot with a flashlight
  const gm = cine.guard; gm.visible = S.kind === 'door';
  if (gm.visible) {
    const d = S.d, ax = d.axis === 'z' ? 1 : 0, ay = 1 - ax, dx = (d.x + 0.5) * C, dz = (d.y + 0.5) * C, gk = Math.min(1, k * 1.3);
    gm.position.set(dx - ax * 2 + ax * gk * 7 + ay * 0.6, S.f * FH, dz - ay * 2 + ay * gk * 7 + ax * 0.6); gm.rotation.set(0, Math.atan2(-ax, -ay) + Math.PI, 0);
    animateHuman(gm, { speed: gk < 1 ? 1.4 : 0, aim: true, lookOff: Math.sin(t * 0.9) * 0.5, t }, dt);
    const s = world.spots[0], fy = gm.rotation.y + Math.sin(t * 0.9) * 0.4; s.light.intensity = 40; s.light.position.set(gm.position.x, gm.position.y + 1.4, gm.position.z); s.light.target.position.set(gm.position.x - Math.sin(fy) * 5, gm.position.y + 0.6, gm.position.z - Math.cos(fy) * 5); s.beam.visible = true; s.beam.position.copy(s.light.position); s.beam.lookAt(s.light.target.position);
  }
  world.floors[S.f].children.forEach(c => { if (c.userData.spin) { if (c.userData.axis === 'z') c.userData.spin.rotation.z += dt * (c.userData.rate || 1); else c.userData.spin.rotation.y += dt * (c.userData.rate || 1); } });
}

// ---------- online ----------
function clientFrame(dt, pad, vri) {
  const st = net.hostState();
  if (st) G.hostSeen = performance.now();
  if (!G.over) {
    if (st) net.apply(G, st, G.mySlot);
    const p = G.player, o = G.op;
    if (!paused) controlPlayer(dt, pad, vri);
    if (p.stun > 0) p.stun -= dt;
    const w = p.down ? 0 : G.sight(p, o, o.crouch || o.inVent, o.speed > 2.5, p.lookYaw);
    p.detect = w > 0 ? Math.min(1.2, (p.detect || 0) + dt * (0.5 + 1.8 * w * w)) : Math.max(0, (p.detect || 0) - dt * 0.4);
    if (p.down && !G.downShown) { G.downShown = true; hint(`The intruder took you down. Watching your team: ${isTouch ? 'ACT' : 'E'} switches who you follow.`, 6); }
    if (p.down && edge.act) specI++;
    if (p.down) { const s = specTarget(); currentPrompt = s ? `Watching ${s.name}` : ''; }
    net.clientSend(p);
    if (st && st.ov) { G.over = { win: !st.ov.w, reason: st.ov.r, t: G.time }; sfx(G.over.win ? 'win' : 'lose'); setTimeout(() => showEnd(G.over), 1200); }
    else if (performance.now() - (G.hostSeen || performance.now()) > 8000) { G.over = { win: false, reason: 'The Operator left the match.', t: G.time }; showEnd(G.over); }
  }
}
let netStarting = false;
function lobbyTick() {
  if (net.role !== 'client' || netStarting) return;
  const st = net.hostState();
  if (!st) { $('netStatus').textContent = `Waiting for the Operator to open room ${net.code}…`; return; }
  if (st.ph !== 'play') { $('netStatus').textContent = `In room ${net.code}. Waiting for the Operator to start.`; return; }
  const slot = st.sl && st.sl[net.myPeer()];
  if (slot === undefined) { $('netStatus').textContent = 'The match is running. Waiting for a free guard slot…'; return; }
  netStarting = true;
  if (st.m !== mapDef.id) setMap(st.m);
  startGame('security', false, { client: true, slot });
  netStarting = false;
}
function netPeersText() {
  const n = net.secPeers().length;
  if (net.role === 'host') $('netStatus').textContent = `Room code ${net.code}. ${n} Security player${n === 1 ? '' : 's'} here. Empty slots are played by AI guards.`;
}
net.onPeersChanged = () => netPeersText();
async function hostOnline() {
  audio.start();
  const code = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)]).join('');
  try { await net.open('host', code); $('netCode').value = code; netPeersText(); $('netStart').hidden = false; }
  catch (e) { $('netStatus').textContent = 'Could not open a room: ' + (e.message || e.code || 'unavailable'); }
}
async function joinOnline() {
  audio.start();
  const code = ($('netCode').value || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== 4) { $('netStatus').textContent = 'Type the 4-letter room code from the Operator.'; return; }
  try { await net.open('client', code); $('netStart').hidden = true; $('netStatus').textContent = `Joining room ${code}…`; }
  catch (e) { $('netStatus').textContent = 'Could not join: ' + (e.message || e.code || 'unavailable'); }
}

// get every floor's shaders ready at the start, so the first trip up the stairs doesn't stall on a phone
function precompileFloors() {
  if (!world || !world.floors) return;
  try {
    const vis = world.floors.map(F => F.visible); world.floors.forEach(F => { F.visible = true; (F.userData.extra || []).forEach(m => m.visible = true); });
    renderer.compile(scene, camera);
    world.floors.forEach((F, i) => { F.visible = vis[i]; (F.userData.extra || []).forEach(m => m.visible = vis[i]); });
  } catch (e) { }
}
// if the phone's graphics driver drops the 3D view, say so and bring it back rather than sit on a frozen frame
renderer.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); if (G && !G.over && !paused) try { setPause(true); } catch (er) { } hint('The graphics reset. Hold on a moment…', 6); });
renderer.domElement.addEventListener('webglcontextrestored', () => { try { precompileFloors(); } catch (e) { } hint('Back in. Resume when ready.', 3); });

// ---------- loop ----------
const clock = new THREE.Clock();
let frameAvg = 16, adaptT = 0, heartT = 0, ambT = 3;
let loopErrT = 0;
function mainFrame() {
  const dt = Math.min(0.05, clock.getDelta()), t = clock.elapsedTime;
  const pad = pollPad(), vri = vrInput(dt);
  if (G && G.netClient) clientFrame(dt, pad, vri);
  else if (G && !G.over && !paused) {
    controlPlayer(dt, pad, vri);
    if (G.player.transit && G.cellOf(G.player) === 'E') shake = Math.max(shake, 0.25);
    G.step(dt);
    if (G.netHost) net.hostFrame(G, dt);
    ambT -= dt; if (ambT <= 0) { ambT = 2 + Math.random() * 6; if (mapDef.id === 'ship') { const r = Math.random(); if (r < 0.5) audio.wave(); else if (r < 0.8) audio.groan(); else audio.drip(); } else if (mapDef.id === 'rig') { const r = Math.random(); if (r < 0.45) audio.wind(); else if (r < 0.75) audio.groan(); else audio.wave(); } else if (Math.random() < 0.6) audio.drip(); else audio.groan(); }
    // heartbeat when a guard is closing in (operator)
    if (G.mode === 'operator') { heartT -= dt; const m = G.op.maxDetect; if (m > 0.25 && heartT <= 0) { audio.heart(Math.min(1, m)); heartT = 1.1 - Math.min(0.6, m * 0.6); } }
  }
  if (G && G.netHost && G.over) net.hostFrame(G, dt);
  if (G) {
    syncScene(dt, t);
    if (t - lastHud > 0.1) { lastHud = t; updateHud(0.1); tutorialTick(); if (inVR) drawVrHud(); }
    if (tablet && (G.tabletOpen) && (tablet.dirty || Math.floor(t * 4) !== tablet._tick)) {
      tablet._tick = Math.floor(t * 4); tablet.msgT = Math.max(0, tablet.msgT - 0.25); tablet.draw();
      if (inVR) { if (!vrTex) { vrTex = new THREE.CanvasTexture(tablet.canvas); vrTex.colorSpace = THREE.SRGBColorSpace; } vrTablet.material.map = vrTex; vrTablet.material.needsUpdate = !vrTablet.material._hasMap; vrTablet.material._hasMap = true; vrTex.image = tablet.canvas; vrTex.needsUpdate = true; }
      else showTabletCanvas();
    }
    if (inVR && G.over && vrEndT > 0) { vrEndT -= dt; if (vrEndT <= 0) { const s = renderer.xr.getSession(); if (s) s.end(); } }
  } else {
    lobbyTick();
    // menu backdrop: a slow cinematic of the facility, cutting between a few shots
    menuCine(dt, t);
  }
  if (!G) updateFX(dt, t, { f: Math.max(0, Math.round(camera.position.y / FH - 0.3)), x: camera.position.x, z: camera.position.z }, null);
  if (mirror && !renderer.xr.isPresenting) { // planar reflection when standing water is close by on this floor
    const pf = G ? G.player.f : Math.max(0, Math.round(camera.position.y / FH - 0.3)), px = G ? G.player.x : camera.position.x, pz = G ? G.player.z : camera.position.z;
    const pm = (world.puddleMeshes || []).find(m => m.visible !== false && Math.abs(m.position.y - pf * FH) < 1 && Math.hypot(m.position.x - px, m.position.z - pz) < 16);
    FX.reflOn.value = pm ? 1 : 0; if (pm) mirror.render(scene, camera, pm.position.y, world.puddleMeshes);
  } else FX.reflOn.value = 0;
  post.render(scene, camera);
  for (const k in edge) edge[k] = false;
  // adaptive resolution
  frameAvg = frameAvg * 0.95 + dt * 1000 * 0.05; adaptT += dt;
  if (!inVR && adaptT > 2) {
    adaptT = 0;
    if (frameAvg > 26 && pixelRatio > 0.6) { pixelRatio = Math.max(0.6, pixelRatio - 0.15); renderer.setPixelRatio(pixelRatio); }
    else if (frameAvg < 14 && pixelRatio < Math.min(devicePixelRatio || 1, 1.75)) { pixelRatio = Math.min(devicePixelRatio || 1, pixelRatio + 0.1); renderer.setPixelRatio(pixelRatio); }
  }
}
// one bad frame must never stop the game loop (a stopped loop looks like a frozen game)
renderer.setAnimationLoop(() => { try { mainFrame(); } catch (e) { if (performance.now() - loopErrT > 5000) { loopErrT = performance.now(); console.error('frame error', e); } } });
function showTabletCanvas() { const host = $('tabletCanvasHost'); if (!host.firstChild) host.appendChild(tablet.canvas); else if (host.firstChild !== tablet.canvas) host.replaceChild(tablet.canvas, host.firstChild); }

// ---------- menu wiring ----------
document.querySelectorAll('[data-start]').forEach(b => b.addEventListener('click', () => startGame(b.dataset.start, b.dataset.vr === '1')));
document.querySelectorAll('[data-map]').forEach(b => b.addEventListener('click', () => setMap(b.dataset.map)));
menuMapText();
document.querySelectorAll('[data-diff]').forEach(b => {
  b.classList.toggle('on', b.dataset.diff === difficulty);
  b.addEventListener('click', () => { difficulty = b.dataset.diff; try { localStorage.setItem('uc-diff', difficulty); } catch (e) { } document.querySelectorAll('[data-diff]').forEach(x => x.classList.toggle('on', x === b)); });
});
$('helpBtn').addEventListener('click', () => { $('help').hidden = false; });
$('helpClose').addEventListener('click', () => { $('help').hidden = true; });
$('again').addEventListener('click', () => { if (G && (G.netClient || G.netHost)) toMenu(); else startGame(G ? G.mode : 'operator'); });
$('menuBtn').addEventListener('click', toMenu);

for (const id of ['sens', 'sens2']) { $(id).value = settings.sens; $(id).addEventListener('input', e => { settings.sens = +e.target.value; $('sens').value = $('sens2').value = settings.sens; saveSettings(); }); }
for (const id of ['vol', 'vol2']) { $(id).value = settings.vol; $(id).addEventListener('input', e => { settings.vol = +e.target.value; $('vol').value = $('vol2').value = settings.vol; audio.setVolume(settings.vol); saveSettings(); }); }
for (const id of ['inv', 'inv2']) { $(id).checked = settings.invert; $(id).addEventListener('change', e => { settings.invert = e.target.checked; $('inv').checked = $('inv2').checked = settings.invert; saveSettings(); }); }
$('resume').addEventListener('click', () => setPause(false));
$('pauseQuit').addEventListener('click', () => { setPause(false); toMenu(); });
$('pauseBtn').addEventListener('click', () => setPause(true));
$('hostBtn').addEventListener('click', hostOnline);
$('vrBtn').addEventListener('click', () => { if (G && !inVR) enterVR(); });
document.querySelectorAll('[data-call]').forEach(b => b.addEventListener('click', () => { const ci = +b.dataset.call; fpCallT = clock.elapsedTime; if (G && G.netClient) net.act('call', { ci }); if (G) G.say('You', CALLS[ci], false); }));
$('joinBtn').addEventListener('click', joinOnline);
$('netStart').addEventListener('click', () => { if (net.role === 'host') startGame('operator', false, { host: true }); });
net.init().then(r => { if (r) $('online').hidden = false; });
$('tabletClose').addEventListener('click', () => G && G.toggleTablet(false));
$('tutSkip').addEventListener('click', () => { tutI = -1; $('tut').hidden = true; try { localStorage.setItem('uc-tut', '1'); } catch (e) { } });
if (navigator.xr && navigator.xr.isSessionSupported) navigator.xr.isSessionSupported('immersive-vr').then(ok => { if (ok) document.querySelectorAll('.vr').forEach(e => e.hidden = false); }).catch(() => { });
document.body.classList.toggle('touch', isTouch);
$('loading').hidden = true;
window.__uc = { THREE, makeHuman, animateHuman, renderer, cell, get cine() { return cine; }, get G() { return G; }, look, get world() { return world; }, camera, startGame, net };

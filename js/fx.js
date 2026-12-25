// Graphics pass: shared shader upgrades and post effects, tuned per device.
// tier 'high' (desktop): everything. 'low' (phones): cheaper noise, no planar reflection or directional shadow, small bloom.
// 'vr' (Quest): no post effects or planar reflection; shader effects in their lighter form.
import * as THREE from 'three';

export const FX = {
  tier: 'high',
  time: { value: 0 },
  water: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -99, 0, 0)) },
  ao: { value: null },
  reflTex: { value: null }, reflMat: { value: new THREE.Matrix4() }, reflOn: { value: 0 },
  rimK: { value: 1 },
};

const NOISE = /* glsl */`
float fxHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float fxNoise(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(fxHash(i), fxHash(i + vec3(1,0,0)), f.x), mix(fxHash(i + vec3(0,1,0)), fxHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(fxHash(i + vec3(0,0,1)), fxHash(i + vec3(1,0,1)), f.x), mix(fxHash(i + vec3(0,1,1)), fxHash(i + vec3(1,1,1)), f.x), f.y), f.z); }
`;

let inited = false;
export function initFX(tier) {
  FX.tier = tier; if (inited) return; inited = true;
  const low = tier !== 'high';
  // every material gets the shared clock, so fog and water can move
  THREE.Material.prototype.onBeforeCompile = function (s) { s.uniforms.fxFogT = FX.time; };
  // volumetric fog: denser in a low mist over each floor, and (desktop) drifting in uneven banks
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = `#ifdef USE_FOG\n varying float vFogDepth; varying vec3 vFxFogW;\n#endif`;
  C.fog_vertex = `#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  { mat3 fxR = mat3(viewMatrix); vec3 fxp = mvPosition.xyz - viewMatrix[3].xyz; vFxFogW = vec3(dot(fxR[0], fxp), dot(fxR[1], fxp), dot(fxR[2], fxp)); }
#endif`;
  C.fog_pars_fragment = `#ifdef USE_FOG
 uniform vec3 fogColor; varying float vFogDepth; varying vec3 vFxFogW; uniform float fxFogT;
 #ifdef FOG_EXP2
  uniform float fogDensity;
 #else
  uniform float fogNear; uniform float fogFar;
 #endif
 ${low ? '' : NOISE.replace(/fxHash/g, 'fxFHash').replace(/fxNoise/g, 'fxFNoise')}
#endif`;
  C.fog_fragment = `#ifdef USE_FOG
 #ifdef FOG_EXP2
  float fxH = mod(vFxFogW.y + 0.25, 4.2);
  float fxD = 1.0 + 0.85 * exp(-fxH * 1.4);
  ${low ? '' : 'fxD *= 0.55 + 0.9 * fxFNoise(vFxFogW * 0.42 + vec3(fxFogT * 0.06, fxFogT * 0.015, fxFogT * 0.045));'}
  float fogFactor = 1.0 - exp(- fogDensity * fogDensity * fxD * vFogDepth * vFogDepth);
 #else
  float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
 #endif
 gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif`;
}

// world-space position in the vertex shader (works with instancing)
const VPOS = `
#include <worldpos_vertex>
{ vec4 fxw = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  fxw = instanceMatrix * fxw;
#endif
  vFxP = (modelMatrix * fxw).xyz; }`;

const CAUSTIC = (iters) => `
float fxCaus(vec2 p, float t) { vec2 i = p; float c = 0.0;
  for (int n = 0; n < ${iters}; n++) { float tt = t * (1.0 - 0.32 * float(n)); i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / 0.012), p.y / (cos(i.y + tt) / 0.012))); }
  c /= float(${iters}); c = 1.17 - pow(c, 1.4); return pow(abs(c), 8.0); }`;

// surfaces of the facility: macro noise in colour and roughness, ambient occlusion baked from the map, caustics near water
// mode: 'floor' | 'wall' | 'ceil' | 'prop'
export function patchSurface(m, mode) {
  if (!m || m.userData.fxDone) return m; m.userData.fxDone = true;
  const low = FX.tier !== 'high', caus = true;
  m.onBeforeCompile = (s) => {
    s.uniforms.fxTime = FX.time; s.uniforms.fxFogT = FX.time; s.uniforms.fxAO = FX.ao; s.uniforms.fxWater = FX.water;
    s.vertexShader = 'varying vec3 vFxP;\n' + s.vertexShader.replace('#include <worldpos_vertex>', VPOS);
    s.fragmentShader = `varying vec3 vFxP; uniform float fxTime; uniform sampler2D fxAO; uniform vec4 fxWater[8];\n${NOISE}\n${CAUSTIC(low ? 2 : 3)}\n` + s.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
  float fxN1 = fxNoise(vFxP * 0.23), fxN2 = ${low ? '0.5' : 'fxNoise(vFxP * 1.7)'};
  diffuseColor.rgb *= 0.84 + 0.22 * fxN1 + 0.08 * fxN2;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = clamp(roughnessFactor + (fxN1 - 0.5) * 0.22 + (fxN2 - 0.5) * 0.12, 0.04, 1.0);`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
  { float fxF = clamp(floor((vFxP.y + 0.3) / 4.2), 0.0, 2.0), fxHt = vFxP.y - fxF * 4.2;
    float fxA = texture2D(fxAO, vec2(vFxP.x / 70.0, (vFxP.z / 45.0 + fxF) / 3.0)).r;
    ${mode === 'wall' ? 'fxA = mix(0.5, 1.0, smoothstep(0.0, 1.1, fxHt)) * mix(1.0, 0.78, smoothstep(3.0, 3.6, fxHt));' : mode === 'ceil' ? 'fxA = mix(1.0, fxA, 0.7);' : mode === 'prop' ? 'fxA = mix(1.0, fxA, 0.5) * mix(0.72, 1.0, smoothstep(0.0, 0.6, fxHt));' : ''}
    reflectedLight.indirectDiffuse *= fxA; reflectedLight.directDiffuse *= mix(1.0, fxA, 0.65); reflectedLight.directSpecular *= mix(1.0, fxA, 0.5); }`)
      .replace('#include <opaque_fragment>', `
  ${caus ? `{ float fxC = 0.0;
    for (int i = 0; i < 8; i++) { vec4 w = fxWater[i]; if (w.w <= 0.0) continue; vec3 dv = vFxP - w.xyz; float k = (1.0 - smoothstep(w.w * 0.35, w.w, length(dv.xz))) * step(-0.3, dv.y) * (1.0 - smoothstep(1.0, 3.2, dv.y)); fxC = max(fxC, k); }
    if (fxC > 0.001) { vec2 cp = vFxP.xz * 4.5 + vec2(vFxP.y * 3.0, -vFxP.y * 2.4); outgoingLight += vec3(0.5, 0.78, 0.85) * fxC * min(fxCaus(cp, fxTime * 0.7 + 23.0), 1.4) * (0.02 + dot(outgoingLight, vec3(0.3, 0.55, 0.15)) * 0.8); } }` : ''}
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'fxs' + mode + FX.tier;
  m.needsUpdate = true;
  return m;
}

// skin: light bleeds through and spreads under the surface (warm wrap and a red glow at thin edges)
export function patchSkin(m) {
  if (!m || m.userData.fxDone) return m; m.userData.fxDone = true;
  m.onBeforeCompile = (s) => {
    s.uniforms.fxTime = FX.time; s.uniforms.fxFogT = FX.time;
    s.fragmentShader = s.fragmentShader.replace('#include <aomap_fragment>', `#include <aomap_fragment>
  { vec3 fxV = normalize(vViewPosition); float fxNv = clamp(dot(normal, fxV), 0.0, 1.0);
    vec3 fxSss = vec3(0.9, 0.42, 0.3);
    vec3 fxD0 = reflectedLight.directDiffuse;
    reflectedLight.directDiffuse = fxD0 * vec3(0.95, 0.97, 0.98); // a touch less hard light on the surface...
    reflectedLight.indirectDiffuse += fxD0 * fxSss * 0.1; // ...because some of it spreads under the skin and comes back out warm
    reflectedLight.indirectDiffuse += (fxD0 + reflectedLight.indirectDiffuse) * fxSss * pow(1.0 - fxNv, 2.5) * 0.14; } // thin edges glow red`);
  };
  m.customProgramCacheKey = () => 'fxskin';
  m.needsUpdate = true;
  return m;
}

// clothing and gear: a cool fresnel rim on the silhouette, so figures read against dark rooms
export function patchRim(m, col = 0x6d8fb8, k = 0.16) {
  if (!m || m.userData.fxDone || !m.isMeshStandardMaterial) return m; m.userData.fxDone = true;
  const rc = new THREE.Color(col);
  m.onBeforeCompile = (s) => {
    s.uniforms.fxTime = FX.time; s.uniforms.fxFogT = FX.time; s.uniforms.fxRimC = { value: rc }; s.uniforms.fxRimK = FX.rimK;
    s.fragmentShader = 'uniform vec3 fxRimC; uniform float fxRimK;\n' + s.fragmentShader.replace('#include <opaque_fragment>', `
  { float fxF = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0); outgoingLight += fxRimC * fxF * ${k.toFixed(3)} * fxRimK; }
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'fxrim' + col + k;
  m.needsUpdate = true;
  return m;
}

// standing water: a real mirror of the room (planar reflection on desktop), ripple-distorted, mixed by fresnel
export function patchWater(m) {
  if (!m || m.userData.fxDone) return m; m.userData.fxDone = true;
  m.onBeforeCompile = (s) => {
    s.uniforms.fxTime = FX.time; s.uniforms.fxFogT = FX.time; s.uniforms.fxReflTex = FX.reflTex; s.uniforms.fxReflMat = FX.reflMat; s.uniforms.fxReflOn = FX.reflOn;
    s.vertexShader = 'varying vec3 vFxP;\n' + s.vertexShader.replace('#include <worldpos_vertex>', VPOS);
    s.fragmentShader = 'varying vec3 vFxP; uniform sampler2D fxReflTex; uniform mat4 fxReflMat; uniform float fxReflOn;\n' + s.fragmentShader.replace('#include <opaque_fragment>', `
  { float fxNv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), fxFr = 0.12 + 0.88 * pow(1.0 - fxNv, 4.0);
    if (fxReflOn > 0.5) { vec4 rp = fxReflMat * vec4(vFxP, 1.0); vec2 ruv = rp.xy / rp.w + normal.xy * 0.035;
      vec3 rc = texture2D(fxReflTex, ruv).rgb; outgoingLight = mix(outgoingLight, rc * 0.92 + outgoingLight * 0.15, clamp(0.35 + fxFr * 0.6, 0.0, 0.92)); }
    else outgoingLight *= 0.85 + fxFr * 0.6; }
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'fxwater';
  m.needsUpdate = true;
  return m;
}

// ambient occlusion baked from the map grid: floors darken where they meet walls, more in corners
export function buildAO(grid, W, H, FLOORS, C, isWall) {
  const R = 4, tw = W * R, th = H * R * FLOORS, d = new Uint8Array(tw * th * 4);
  for (let f = 0; f < FLOORS; f++) for (let ty = 0; ty < H * R; ty++) for (let tx = 0; tx < tw; tx++) {
    const px = (tx + 0.5) / R, py = (ty + 0.5) / R, cx = Math.floor(px), cy = Math.floor(py);
    let ao = 1;
    if (isWall(f, cx, cy)) ao = 0.55;
    else for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      if (!ox && !oy) continue; if (!isWall(f, cx + ox, cy + oy)) continue;
      const dx = ox ? (ox > 0 ? cx + 1 - px : px - cx) : 0, dy = oy ? (oy > 0 ? cy + 1 - py : py - cy) : 0; // distance to that wall cell, in cells
      const dist = Math.hypot(dx, dy) * C; ao *= 1 - (ox && oy ? 0.28 : 0.42) * Math.exp(-dist / 0.5);
    }
    const i = ((f * H * R + ty) * tw + tx) * 4, v = Math.round(Math.max(0.35, ao) * 255); d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  const t = new THREE.DataTexture(d, tw, th, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  if (FX.ao.value) FX.ao.value.dispose(); FX.ao.value = t; return t;
}

// generated maps for materials that had none: worn-metal normals and a roughness map with smudges and wear
let _metalMaps = null;
export function metalMaps() {
  if (_metalMaps) return _metalMaps;
  const S = 128, n = new Float32Array(S * S), r = new Uint8Array(S * S * 4), nd = new Uint8Array(S * S * 4);
  let sd = 9; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const g = []; for (let i = 0; i < 16 * 16; i++) g.push(rnd());
  const vn = (x, y, c) => { const fx = x / S * c, fy = y / S * c, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy, at = (a, b) => g[((b % c + c) % c) * 16 + ((a % c + c) % c)];
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty); return (at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx) * (1 - sy) + (at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx) * sy; };
  const scr = []; for (let k = 0; k < 40; k++) scr.push([rnd() * S, rnd() * S, rnd() * Math.PI, 4 + rnd() * 20]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let h = vn(x, y, 4) * 0.5 + vn(x, y, 16) * 0.3 + rnd() * 0.06;
    for (const [sx, sy, a, l] of scr) { const dx = x - sx, dy = y - sy, u = dx * Math.cos(a) + dy * Math.sin(a), v = -dx * Math.sin(a) + dy * Math.cos(a); if (Math.abs(u) < l && Math.abs(v) < 0.6) h -= 0.25; } // scratches
    n[y * S + x] = h;
    const rv = 0.45 + vn(x, y, 8) * 0.4 + (h < 0.3 ? -0.15 : 0); const i = (y * S + x) * 4; r[i] = r[i + 2] = r[i + 3] = 255; r[i + 1] = Math.round(Math.min(1, Math.max(0, rv)) * 255);
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const h = (a, b) => n[((b + S) % S) * S + ((a + S) % S)], dx = (h(x + 1, y) - h(x - 1, y)) * 3, dy = (h(x, y + 1) - h(x, y - 1)) * 3, l = Math.hypot(dx, dy, 1), i = (y * S + x) * 4;
    nd[i] = (-dx / l * 0.5 + 0.5) * 255; nd[i + 1] = (-dy / l * 0.5 + 0.5) * 255; nd[i + 2] = (1 / l * 0.5 + 0.5) * 255; nd[i + 3] = 255;
  }
  const mk = (data) => { const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; };
  _metalMaps = { normal: mk(nd), rough: mk(r) }; return _metalMaps;
}
export function addMaps(m, { normal = true, rough = true, nScale = 0.35 } = {}) {
  if (!m || !m.isMeshStandardMaterial) return; const mm = metalMaps();
  if (normal && !m.normalMap) { m.normalMap = mm.normal; m.normalScale = new THREE.Vector2(nScale, nScale); }
  if (rough && !m.roughnessMap) { m.roughnessMap = mm.rough; m.roughness = Math.min(1, m.roughness * 1.35 + 0.05); } // roughnessMap multiplies; green channel averages ~0.65
  m.needsUpdate = true;
}

// ---------- post effects ----------
const FSV = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
export class Post {
  constructor(renderer) {
    this.r = renderer; this.on = FX.tier !== 'vr'; this.bloomK = FX.tier === 'high' ? 0.9 : 0.75; this.fail = false;
    const gl2 = renderer.capabilities.isWebGL2, type = gl2 ? THREE.HalfFloatType : THREE.UnsignedByteType;
    this.type = type;
    this.main = new THREE.WebGLRenderTarget(4, 4, { type, samples: gl2 && FX.tier === 'high' ? 4 : 0 });
    this.levels = FX.tier === 'high' ? 3 : 1; this.rts = [];
    for (let i = 0; i < this.levels; i++) this.rts.push([new THREE.WebGLRenderTarget(4, 4, { type }), new THREE.WebGLRenderTarget(4, 4, { type })]);
    const tri = new THREE.BufferGeometry(); tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(tri); this.quad.frustumCulled = false; this.scene = new THREE.Scene(); this.scene.add(this.quad); this.cam = new THREE.Camera();
    this.bright = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, th: { value: 0.82 } }, vertexShader: FSV, toneMapped: false, depthTest: false, depthWrite: false,
      fragmentShader: `uniform sampler2D t; uniform float th; varying vec2 vUv; void main() { vec3 c = texture2D(t, vUv).rgb; float l = max(c.r, max(c.g, c.b)); float k = smoothstep(th, th + 0.5, l); gl_FragColor = vec4(c * k, 1.0); }` });
    this.blur = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, d: { value: new THREE.Vector2() } }, vertexShader: FSV, toneMapped: false, depthTest: false, depthWrite: false,
      fragmentShader: `uniform sampler2D t; uniform vec2 d; varying vec2 vUv; void main() { vec3 c = texture2D(t, vUv).rgb * 0.2270270;
        c += (texture2D(t, vUv + d * 1.3846154).rgb + texture2D(t, vUv - d * 1.3846154).rgb) * 0.3162162;
        c += (texture2D(t, vUv + d * 3.2307692).rgb + texture2D(t, vUv - d * 3.2307692).rgb) * 0.0702703; gl_FragColor = vec4(c, 1.0); }` });
    this.comp = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, b0: { value: null }, b1: { value: null }, b2: { value: null }, k: { value: 1 }, n: { value: this.levels } }, vertexShader: FSV, depthTest: false, depthWrite: false,
      fragmentShader: `uniform sampler2D t, b0, b1, b2; uniform float k, n; varying vec2 vUv; void main() {
        vec3 c = texture2D(t, vUv).rgb, b = texture2D(b0, vUv).rgb;
        if (n > 1.5) b += texture2D(b1, vUv).rgb * 0.8; if (n > 2.5) b += texture2D(b2, vUv).rgb * 0.6;
        gl_FragColor = vec4(c + b * k, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
    this.size = new THREE.Vector2();
  }
  resize() {
    const s = this.r.getDrawingBufferSize(new THREE.Vector2()); if (s.equals(this.size)) return; this.size.copy(s);
    this.main.setSize(s.x, s.y); const base = FX.tier === 'high' ? 2 : 4;
    this.rts.forEach((p, i) => { const w = Math.max(4, Math.floor(s.x / (base << i))), h = Math.max(4, Math.floor(s.y / (base << i))); p[0].setSize(w, h); p[1].setSize(w, h); });
  }
  pass(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.scene, this.cam); }
  render(scene, camera) {
    const r = this.r;
    if (!this.on || this.fail || r.xr.isPresenting) { r.setRenderTarget(null); r.render(scene, camera); return; }
    try {
      this.resize();
      r.setRenderTarget(this.main); r.render(scene, camera);
      let src = this.main.texture;
      this.rts.forEach((p, i) => {
        if (i === 0) { this.bright.uniforms.t.value = src; this.pass(this.bright, p[0]); }
        else { this.blur.uniforms.t.value = this.rts[i - 1][0].texture; this.blur.uniforms.d.value.set(0, 0); this.pass(this.blur, p[0]); }
        for (let k = 0; k < (FX.tier === 'high' ? 2 : 1); k++) {
          this.blur.uniforms.t.value = p[0].texture; this.blur.uniforms.d.value.set(1 / p[0].width, 0); this.pass(this.blur, p[1]);
          this.blur.uniforms.t.value = p[1].texture; this.blur.uniforms.d.value.set(0, 1 / p[0].height); this.pass(this.blur, p[0]);
        }
      });
      const u = this.comp.uniforms; u.t.value = this.main.texture; u.b0.value = this.rts[0][0].texture; u.b1.value = (this.rts[1] || this.rts[0])[0].texture; u.b2.value = (this.rts[2] || this.rts[0])[0].texture; u.k.value = this.bloomK;
      this.pass(this.comp, null);
    } catch (e) { this.fail = true; console.error('post effects off', e); r.setRenderTarget(null); r.render(scene, camera); }
  }
}

// planar reflection for standing water on the player's floor (desktop)
export class Mirror {
  constructor(renderer) {
    this.r = renderer; const gl2 = renderer.capabilities.isWebGL2;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: gl2 ? THREE.HalfFloatType : THREE.UnsignedByteType });
    this.cam = new THREE.PerspectiveCamera(); this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.v = new THREE.Vector3(); this.d = new THREE.Vector3(); this.u = new THREE.Vector3(); this.frame = 0;
    FX.reflTex.value = this.rt.texture;
  }
  render(scene, camera, h, hide) {
    if (this.frame++ % 2) return; // every other frame
    const r = this.r, s = r.getDrawingBufferSize(this.v); const w = Math.max(4, Math.floor(s.x / 2)), hh = Math.max(4, Math.floor(s.y / 2));
    if (this.rt.width !== w || this.rt.height !== hh) this.rt.setSize(w, hh);
    camera.updateMatrixWorld(); const c = this.cam; c.copy(camera, false);
    camera.getWorldPosition(this.v); camera.getWorldDirection(this.d); this.u.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
    this.v.y = 2 * h - this.v.y; this.d.y = -this.d.y; this.u.y = -this.u.y;
    c.position.copy(this.v); c.up.copy(this.u); c.lookAt(this.v.x + this.d.x, this.v.y + this.d.y, this.v.z + this.d.z); c.updateMatrixWorld(); c.updateProjectionMatrix();
    FX.reflMat.value.copy(this.bias).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    // oblique near plane at the water surface, so nothing under the floor shows in the reflection
    const pl = this.plane; pl.normal.set(0, 1, 0); pl.constant = -h; pl.applyMatrix4(c.matrixWorldInverse);
    const cp = this.cp || (this.cp = new THREE.Vector4()), q = this.q || (this.q = new THREE.Vector4()), e = c.projectionMatrix.elements;
    cp.set(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant);
    q.set((Math.sign(cp.x) + e[8]) / e[0], (Math.sign(cp.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    cp.multiplyScalar(2 / cp.dot(q)); e[2] = cp.x; e[6] = cp.y; e[10] = cp.z + 1 - 0.003; e[14] = cp.w;
    const vis = hide.map(o => o.visible); hide.forEach(o => o.visible = false);
    const auto = r.shadowMap.autoUpdate; r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rt); r.clear(); r.render(scene, c); r.setRenderTarget(null);
    r.shadowMap.autoUpdate = auto; hide.forEach((o, i) => o.visible = vis[i]);
  }
}

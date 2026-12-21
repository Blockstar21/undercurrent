// All sound is synthesized with WebAudio: no files to load.
let vol = 1, ctx = null, master, noiseBuf, ambient = null, listener = { x: 0, z: 0, f: 0, yaw: 0 };
export const audio = {
  start() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; }
    master = ctx.createGain(); master.gain.value = 0.8 * vol; master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    startAmbient();
  },
  get ready() { return !!ctx; },
  setListener(x, z, f, yaw) { listener = { x, z, f, yaw }; },
  // positional helper: returns {gain, pan} or null when out of earshot
  setOcclusion(fn) { occlude = fn; },
  // positional helper: true 3D (HRTF) placement, muffled through walls and floors
  spatial(x, z, f, range = 30) {
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(f)) return null; // a sound with no place is skipped, never a crash
    const fd = f - listener.f; if (Math.abs(fd) > 1) return null;
    const dx = x - listener.x, dz = z - listener.z, d = Math.hypot(dx, dz);
    if (d > range) return null;
    const cy = Math.cos(listener.yaw), sy = Math.sin(listener.yaw);
    const rx = dx * cy - dz * sy, rf = -dx * sy - dz * cy;
    let gain = Math.pow(1 - d / range, 1.6), muf = 0;
    if (fd !== 0) { gain *= 0.4; muf = 420; }
    else if (occlude && d > 2.5 && occlude(x, z, f)) { gain *= 0.62; muf = 900; }
    return { gain, pan: { x: rx, y: fd * 3, z: -rf, muf } };
  },
  step(x, z, f, loud = 1, metal = false, gear = true) {
    const s = this.spatial(x, z, f, 24); if (!s) return;
    const v = s.gain * loud;
    noiseHit(0.05, metal ? 2400 : 900, v * 0.32, s.pan, metal ? 8 : 2);           // heel
    tone(85 + Math.random() * 15, 0.07, 'sine', v * 0.22, s.pan, 50);            // boot weight
    setTimeout(() => noiseHit(0.035, metal ? 3000 : 1300, v * 0.16, s.pan, metal ? 9 : 3), 55 + Math.random() * 20); // toe
    if (gear && Math.random() < 0.35) setTimeout(() => noiseHit(0.03, 6500, v * 0.08, s.pan, 12), 90);  // keys and kit
  },
  ladder(x, z, f) { for (let i = 0; i < 6; i++) setTimeout(() => { const s = this.spatial(x, z, f, 18) || { gain: 0.3, pan: 0 }; tone(900 + Math.random() * 500, 0.05, 'triangle', s.gain * 0.06, s.pan, 600); noiseHit(0.03, 3500, s.gain * 0.08, s.pan, 6); }, i * 320 + Math.random() * 60); },
  splash(x, z, f, loud = 1) {
    const s = this.spatial(x, z, f, 26); if (!s) return;
    noiseHit(0.16, 1700, s.gain * 0.3 * loud, s.pan, 1.2); setTimeout(() => noiseHit(0.1, 3200, s.gain * 0.14 * loud, s.pan, 2), 40);
    tone(420 + Math.random() * 200, 0.06, 'sine', s.gain * 0.05 * loud, s.pan, 900);
  },
  breath(x, z, f, hard = 1) {
    const s = this.spatial(x, z, f, 9); if (!s || !ctx) return;
    for (const [dl, fr] of [[0, 1100], [0.45, 800]]) {
      const src = ctx.createBufferSource(); src.buffer = noiseBuf; const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = fr; bp.Q.value = 1.2;
      const g = ctx.createGain(), t = ctx.currentTime + dl; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09 * s.gain * hard, t + 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      src.connect(bp).connect(g).connect(out(s.pan)); src.start(t, Math.random()); src.stop(t + 0.45);
    }
  },
  playerStep(loud, metal) { noiseHit(0.045, metal ? 2200 : 700, 0.12 * loud, 0, metal ? 6 : 1.5); },
  paSteps(x, z, f) {
    for (let i = 0; i < 8; i++) setTimeout(() => {
      const s = this.spatial(x, z, f, 40); if (!s) return;
      noiseHit(0.06, 1500, s.gain * 0.5, s.pan, 4, true);
    }, i * 330 + Math.random() * 60);
  },
  clunk(x, z, f) { const s = x === undefined ? { gain: 1, pan: 0 } : this.spatial(x, z, f, 50) || { gain: 0.15, pan: 0 }; tone(70, 0.25, 'square', s.gain * 0.35, s.pan, 40); noiseHit(0.12, 300, s.gain * 0.4, s.pan, 1); },
  door(x, z, f) { const s = this.spatial(x, z, f, 45) || { gain: 0.1, pan: 0 }; tone(55, 0.6, 'sawtooth', s.gain * 0.25, s.pan, 30); noiseHit(0.5, 200, s.gain * 0.35, s.pan, 0.7); },
  hiss(x, z, f) { const s = this.spatial(x, z, f, 40) || { gain: 0.1, pan: 0 }; noiseHit(2.5, 5000, s.gain * 0.25, s.pan, 0.5); },
  zap(x, z, f) { const s = this.spatial(x, z, f, 35) || { gain: 0.1, pan: 0 }; for (let i = 0; i < 6; i++) setTimeout(() => tone(800 + Math.random() * 1600, 0.05, 'square', s.gain * 0.18, s.pan), i * 45); },
  locker(x, z, f) { const s = this.spatial(x, z, f, 25) || { gain: 0.05, pan: 0 }; tone(240, 0.18, 'square', s.gain * 0.12, s.pan, 180); noiseHit(0.15, 1800, s.gain * 0.25, s.pan, 5); },
  sparks(x, z, f) { const s = this.spatial(x, z, f, 40); if (!s) return; for (let i = 0; i < 5; i++) setTimeout(() => noiseHit(0.04, 4000 + Math.random() * 3000, s.gain * 0.35, s.pan, 3), i * 70 + Math.random() * 50); },
  wave() { if (!ctx) return; const src = ctx.createBufferSource(); src.buffer = noiseBuf; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 500; const g = ctx.createGain(), t = ctx.currentTime; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 1.6); g.gain.exponentialRampToValueAtTime(0.0001, t + 4); src.connect(f).connect(g).connect(out(Math.random() - 0.5)); src.start(t, Math.random()); src.stop(t + 4.1); },
  hum(level) { if (!ctx) return; if (!humNode) { const g = ctx.createGain(); g.gain.value = 0; const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260; g.connect(lp).connect(master);
      for (const [fq, v] of [[50, 0.5], [100, 0.3], [150, 0.12], [101.5, 0.2]]) { const o = ctx.createOscillator(); o.type = fq === 150 ? 'sawtooth' : 'sine'; o.frequency.value = fq; const og = ctx.createGain(); og.gain.value = v; o.connect(og).connect(g); o.start(); }
      humNode = g; }
    humNode.gain.setTargetAtTime(level * 0.09, ctx.currentTime, 0.2); },
  thunder(dist = 1) { if (!ctx) return; const t = ctx.currentTime, v = 0.5 / (0.6 + dist);
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(900 / (1 + dist), t); f.frequency.exponentialRampToValueAtTime(90, t + 4);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.08 + dist * 0.25); g.gain.setValueAtTime(v * 0.6, t + 0.9); g.gain.exponentialRampToValueAtTime(v * 0.8, t + 1.4); g.gain.exponentialRampToValueAtTime(0.0001, t + 5);
    src.connect(f).connect(g).connect(out(Math.random() - 0.5)); src.start(t, Math.random() * 0.5); src.stop(t + 5.1);
    tone(38, 3.5, 'sine', v * 0.25, 0, 28); },
  rain(on) { if (!ctx) return; if (on && !rainNode) { const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true; const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 2400; const f2 = ctx.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = 7000; const g = ctx.createGain(); g.gain.value = 0.0001; g.gain.setTargetAtTime(0.022, ctx.currentTime, 2); src.connect(f).connect(f2).connect(g).connect(master); src.start(); rainNode = { src, g }; }
    else if (!on && rainNode) { const r = rainNode; rainNode = null; r.g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.3); setTimeout(() => { try { r.src.stop(); } catch (e) {} }, 1500); } },
  wind() { if (!ctx) return; const src = ctx.createBufferSource(); src.buffer = noiseBuf; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 9; const t = ctx.currentTime; f.frequency.setValueAtTime(400, t); f.frequency.linearRampToValueAtTime(900 + Math.random() * 500, t + 2); f.frequency.linearRampToValueAtTime(350, t + 4.5); const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 1.8); g.gain.exponentialRampToValueAtTime(0.0001, t + 4.8); src.connect(f).connect(g).connect(out(Math.random() - 0.5)); src.start(t, Math.random()); src.stop(t + 5); },
  drip() { const pan = Math.random() * 2 - 1, v = 0.03 + Math.random() * 0.05; tone(1400 + Math.random() * 900, 0.08, 'sine', v, pan, 600); },
  groan() { const pan = Math.random() * 2 - 1; tone(40 + Math.random() * 30, 1.6, 'sawtooth', 0.04, pan, 28 + Math.random() * 10); noiseHit(1.2, 120, 0.05, pan, 2); },
  decoy(x, z, f) { const s = this.spatial(x, z, f, 35); if (!s) return; tone(2200, 0.09, 'square', s.gain * 0.25, s.pan); },
  takedown() { noiseHit(0.18, 400, 0.45, 0, 1); tone(110, 0.2, 'triangle', 0.3, 0); },
  radio() { tone(1800, 0.05, 'square', 0.08, 0); setTimeout(() => noiseHit(0.25, 2500, 0.07, 0, 3), 50); },
  beep(hi = 1) { tone(880 * hi, 0.07, 'sine', 0.12, 0); },
  ui() { tone(1300, 0.03, 'sine', 0.08, 0); },
  klaxon() { for (let i = 0; i < 3; i++) setTimeout(() => { if (!ctx) return; const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime; o.type = 'sawtooth'; o.frequency.setValueAtTime(380, t); o.frequency.linearRampToValueAtTime(760, t + 0.55); o.frequency.linearRampToValueAtTime(380, t + 1.1); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07, t + 0.1); g.gain.setValueAtTime(0.07, t + 0.95); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.15); const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1800; o.connect(lp).connect(g).connect(master); o.start(t); o.stop(t + 1.2); }, i * 1250); },
  alarmoff() { tone(660, 0.15, 'sine', 0.06, 0); setTimeout(() => tone(440, 0.25, 'sine', 0.06, 0), 160); },
  alarm() { for (let i = 0; i < 4; i++) setTimeout(() => tone(i % 2 ? 620 : 880, 0.22, 'square', 0.15, 0), i * 240); },
  spotted() { tone(300, 0.12, 'sawtooth', 0.18, 0); setTimeout(() => tone(450, 0.2, 'sawtooth', 0.2, 0), 120); },
  generator() { if (!ctx) return; const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(20, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(60, ctx.currentTime + 3); g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 2.5); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 5); o.connect(g).connect(master); o.start(); o.stop(ctx.currentTime + 5); },
  heart(rate) { tone(55, 0.12, 'sine', 0.25 * rate, 0); setTimeout(() => tone(50, 0.12, 'sine', 0.18 * rate, 0), 160); },
  say(text) {
    try {
      if (!window.speechSynthesis) return;
      const u = new SpeechSynthesisUtterance(text); u.rate = 1.15; u.pitch = 0.8; u.volume = 0.6;
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    } catch (e) { }
  },
  setVolume(v) { vol = v; if (master) master.gain.value = 0.8 * v; },
  setAmbient(level) { if (ambient) ambient.gain.setTargetAtTime(level, ctx.currentTime, 0.5); },
};

let rainNode = null, humNode = null;
let occlude = null;
function out(pan) {
  if (pan && typeof pan === 'object') {
    let dest = master;
    if (ctx.createPanner) { const p = ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'linear'; p.rolloffFactor = 0; p.refDistance = 1; p.maxDistance = 10000;
      const L = Math.max(0.5, Math.hypot(pan.x, pan.y, pan.z)); const k = 2 / L; // keep it close so only direction counts
      if (p.positionX) { p.positionX.value = pan.x * k; p.positionY.value = pan.y * k; p.positionZ.value = pan.z * k; } else p.setPosition(pan.x * k, pan.y * k, pan.z * k);
      p.connect(master); dest = p; }
    if (pan.muf) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = pan.muf; lp.connect(dest); return lp; }
    return dest;
  }
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan || 0; p.connect(master); return p; }
  return master;
}
function noiseHit(dur, freq, vol, pan, q = 1, radio = false) {
  if (!ctx || !(vol >= 0.003) || !Number.isFinite(vol) || !Number.isFinite(freq) || !Number.isFinite(dur)) return;
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain(); const t = ctx.currentTime;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let node = src.connect(f);
  if (radio) { const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900; node = node.connect(hp); }
  node.connect(g).connect(out(pan));
  src.start(t, Math.random()); src.stop(t + dur + 0.05);
}
function tone(freq, dur, type, vol, pan, endFreq) {
  if (!ctx || !(vol >= 0.003) || !Number.isFinite(vol) || !Number.isFinite(freq) || !Number.isFinite(dur) || (endFreq !== undefined && !Number.isFinite(endFreq))) return;
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out(pan)); o.start(t); o.stop(t + dur + 0.05);
}
function startAmbient() {
  // low river rumble + turbine hum
  const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 160;
  ambient = ctx.createGain(); ambient.gain.value = 0.35;
  src.connect(lp).connect(ambient).connect(master); src.start();
  const hum = ctx.createOscillator(); hum.type = 'sine'; hum.frequency.value = 50;
  const hg = ctx.createGain(); hg.gain.value = 0.03; hum.connect(hg).connect(ambient); hum.start();
}

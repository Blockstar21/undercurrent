// Online play over the page's live room: one Operator hosts, up to four Security players join.
// The host runs the whole simulation and shares it through presence; players share their own pose
// and button presses back. Nothing is stored; if the room is unavailable the game stays single-player.
import { doors, lockers, elevator, mapDef, toCell } from './map.js';

const r2 = v => Math.round(v * 100) / 100;
export const CALLS = ['Need backup here!', 'Intruder spotted near me!', 'Heading to the breaker.', 'Checking the lockers.'];
const STATE_CODES = ['patrol', 'investigate', 'search', 'chase', 'breaker', 'stunned', 'down', 'checkLocker'];
export const net = {
  room: null, lobby: null, code: '', role: null, // 'host' | 'client'
  hostPeer: null, mySlot: -1, lastSnap: null, peersList: [], acts: {}, seenActs: {}, status: '',
  async init() {
    try {
      if (!window.claude || !window.claude.use) return null;
      this.lobby = await window.claude.use('room');
    } catch (e) { this.lobby = null; }
    return this.lobby;
  },
  available() { return !!this.lobby; },
  async open(role, code) {
    if (!this.lobby) throw new Error('Online play is not available in this view.');
    await this.leave();
    this.role = role; this.code = code;
    this.room = await this.lobby.join('uc-' + code.toLowerCase());
    this.acts = { grab: 0, ping: 0, breaker: 0, breach: 0, locker: 0, call: 0 }; this.seenActs = {};
    this.room.onPeers(ch => { this.peersList = ch.peers; if (this.onPeersChanged) this.onPeersChanged(ch.peers); });
    if (role === 'client') this.room.presence({ role: 'sec', ready: 1 });
    else this.room.presence({ role: 'op', st: { ph: 'lobby', m: mapDef.id } });
    return this.room;
  },
  async leave() {
    if (this.room) { try { await this.room.leave(); } catch (e) { } }
    this.room = null; this.role = null; this.hostPeer = null; this.mySlot = -1; this.lastSnap = null; this.peersList = [];
  },
  secPeers() { return this.peersList.filter(p => !p.isMe && p.presence && p.presence.role === 'sec'); },
  hostPeerObj() { return this.peersList.find(p => !p.isMe && p.presence && p.presence.role === 'op'); },

  // ---------- host ----------
  assignSlots(G) {
    const slots = (this.slots = this.slots || {});
    const live = new Set(this.secPeers().map(p => p.peer));
    for (const peer in slots) if (!live.has(peer)) { const g = G.guards[slots[peer]]; if (g) { g.isPlayer = false; g.remote = null; g.state = 'patrol'; g.goal = null; } delete slots[peer]; }
    for (const p of this.secPeers()) {
      if (slots[p.peer] !== undefined) continue;
      const free = G.guards.findIndex((g, i) => !g.down && !Object.values(slots).includes(i));
      if (free < 0) continue;
      slots[p.peer] = free; const g = G.guards[free]; g.isPlayer = true; g.remote = p.peer; g.path = null;
      G.say('Dispatch', `${g.name} is on the radio.`, false);
    }
  },
  hostFrame(G, dt) {
    if (!this.room || this.role !== 'host') return;
    this.assignSlots(G);
    const byPeer = {}; for (const p of this.secPeers()) byPeer[p.peer] = p;
    for (const peer in this.slots) {
      const g = G.guards[this.slots[peer]], pr = byPeer[peer] && byPeer[peer].presence; if (!g || !pr) continue;
      const q = pr.p || {};
      if (!g.down && typeof q.x === 'number') {
        g.x = q.x; g.z = q.z; g.f = q.f | 0; g.yaw = q.y; g.lookYaw = q.ly; g.flash = !!q.fl; g.crouch = !!q.cr; g.speed = q.sp || 0;
        g.transit = q.tr ? { t: 0.2, f: g.f, total: 1 } : null;
      }
      // button presses arrive as counters: apply each increase once
      const a = pr.a || {}, seen = (this.seenActs[peer] = this.seenActs[peer] || {});
      for (const k of ['grab', 'ping', 'breaker', 'breach', 'locker', 'call']) {
        const n = a[k] | 0; if (seen[k] === undefined) { seen[k] = n; continue; }
        if (n > seen[k]) { seen[k] = n; if (!g.down) this.applyAct(G, g, k, a); }
      }
    }
    this.sendT = (this.sendT || 0) - dt;
    if (this.sendT <= 0) { this.sendT = 1 / 15; this.room.presence({ role: 'op', st: this.snapshot(G) }).catch(() => { }); }
  },
  applyAct(G, g, k, a) {
    const o = G.op;
    if (k === 'grab') {
      const d = o.f === g.f ? Math.hypot(o.x - g.x, o.z - g.z) : 99;
      if (d < 2.3 && !o.hidden && !o.inVent && G.sight({ ...g, flash: g.flash }, o, false, false, g.lookYaw) > 0) { o.down = true; G.end(false, `${g.name} grabbed you. Captured.`); }
    } else if (k === 'ping') {
      const t = a.pt; if (!t) return;
      G.pingMark = { x: t[0], z: t[1], f: t[2], t: G.time };
      G.guards.filter(x => !x.isPlayer && !x.down && x.state !== 'chase').slice(0, 2).forEach(x => { x.state = 'investigate'; x.goal = { f: t[2], x: toCell(t[0]), y: toCell(t[1]) }; x.path = null; x.run = true; });
    } else if (k === 'breaker') {
      const z = a.bz | 0; if (G.zones[z] && !G.genOnline) { G.zones[z].power = 'on'; G.zones[z].flicker = 0.5; G.sfx('clunk', z); G.say(g.name, 'Breaker reset. Power is back.', true); }
    } else if (k === 'breach') {
      const d = doors[a.bd | 0]; if (d && d.state === 'locked') { d.state = 'breached'; G.sfx('door', d); G.say(g.name, 'Blast door breached.', true); }
    } else if (k === 'call') {
      const t = CALLS[a.ci | 0]; if (t) G.say(g.name, t, true);
    } else if (k === 'locker') {
      const l = lockers[a.lk | 0]; if (!l) return;
      l.open = 1; G.later(1.2, () => { l.open = 0; });
      if (o.hidden === l) { o.down = true; G.end(false, `${g.name} found you in a locker.`); }
    }
  },
  snapshot(G) {
    const o = G.op;
    return {
      ph: G.over ? 'over' : 'play', m: mapDef.id, t: r2(G.time), al: r2(G.alarm || 0), gt: G.genTime, go: G.genOnline ? 1 : 0, e: Math.round(G.energy),
      z: G.zones.map(z => ({ on: 0, emer: 1, dark: 2 }[z.power] + (z.steam > 0 ? 4 : 0) + (z.flicker > 0 ? 8 : 0))),
      d: doors.map(d => d.state[0]).join(''), cu: doors.map(d => d.state === 'locked' && d.cut > 0 ? Math.min(9, Math.floor(d.cut * 10)) : 0).join(''), lk: lockers.map(l => (l.open ? 1 : 0)).join(''), el: elevator.locked ? 1 : 0,
      g: G.guards.map(g => [r2(g.x), r2(g.z), g.f, r2(g.yaw), STATE_CODES.indexOf(g.state), (g.down ? 1 : 0) | (g.flash ? 2 : 0) | (g.stun > 0 ? 4 : 0) | (g.transit ? 8 : 0) | (g.crouch ? 16 : 0), r2(g.speed || 0), r2(g.lookOff || 0)]),
      o: [r2(o.x), r2(o.z), o.f, r2(o.yaw), (o.crouch ? 1 : 0) | (o.hidden ? 2 : 0) | (o.inVent ? 4 : 0) | (o.down ? 8 : 0) | (o.transit ? 16 : 0), r2(o.speed || 0)],
      ls: o.lastSeen ? [r2(o.lastSeen.x), r2(o.lastSeen.z), o.lastSeen.f, r2(o.lastSeen.t)] : null,
      tr: G.traps.map(t => [r2(t.x), r2(t.z), t.f, t.armed > 0 ? 1 : 0]),
      fp: G.prints.slice(-20).map(p => [r2(p.x), r2(p.z), p.f, r2(p.yaw), r2(p.t), r2(p.wet), p.left ? 1 : 0]),
      dc: G.decoys.map(d => [r2(d.x), r2(d.z), d.f, r2(d.t), d.fuse]),
      r: G.radio.slice(-3).map(x => [String(x.who).slice(0, 20), String(x.text).slice(0, 120), r2(x.t)]),
      sl: this.slots || {},
      ov: G.over ? { w: G.over.win ? 1 : 0, r: String(G.over.reason).slice(0, 140) } : null,
    };
  },

  // ---------- client ----------
  clientSend(p, extra) {
    if (!this.room || this.role !== 'client') return;
    const now = performance.now(); if (now - (this.lastSend || 0) < 50) return; this.lastSend = now;
    this.room.presence({ role: 'sec', p: { x: r2(p.x), z: r2(p.z), f: p.f, y: r2(p.yaw), ly: r2(p.lookYaw ?? p.yaw), fl: (p.flashOn && (p.flashOut ?? 1) > 0.35) ? 1 : 0, cr: p.crouch ? 1 : 0, sp: r2(p.speed || 0), tr: p.transit ? 1 : 0 }, a: { ...this.acts, ...(extra || {}) } }).catch(() => { });
  },
  act(kind, extra) { this.acts[kind] = (this.acts[kind] | 0) + 1; Object.assign(this.acts, extra || {}); },
  hostState() { const h = this.hostPeerObj(); return h && h.presence && h.presence.st; },
  myPeer() { const me = this.peersList.find(p => p.isMe && p.sameTab); return me && me.peer; },
  // apply the host's snapshot onto a local game object (client side)
  apply(G, st, localSlot) {
    G.time = st.t; G.alarm = st.al || 0; G.genTime = st.gt; G.genOnline = !!st.go; G.energy = st.e;
    st.z.forEach((c, i) => { const z = G.zones[i]; if (!z) return; z.power = ['on', 'emer', 'dark'][c & 3]; z.steam = c & 4 ? 1 : 0; z.flicker = c & 8 ? 0.1 : 0; });
    for (let i = 0; i < doors.length && i < st.d.length; i++) doors[i].state = { o: 'open', l: 'locked', b: 'breached' }[st.d[i]] || 'open';
    if (st.cu) for (let i = 0; i < doors.length && i < st.cu.length; i++) { const c = +st.cu[i] / 10; if (c > (doors[i].cut || 0)) doors[i].cutT = st.t; doors[i].cut = c; }
    for (let i = 0; i < lockers.length && i < st.lk.length; i++) lockers[i].open = st.lk[i] === '1' ? 1 : 0;
    elevator.locked = !!st.el;
    st.g.forEach((a, i) => {
      const g = G.guards[i]; if (!g) return;
      const down = !!(a[5] & 1);
      if (i === localSlot) { g.down = down; if (a[5] & 4) g.stun = Math.max(g.stun || 0, 0.3); return; }
      g.x = a[0]; g.z = a[1]; g.f = a[2]; g.yaw = a[3]; g.state = STATE_CODES[a[4]] || 'patrol'; g.down = down; g.flash = !!(a[5] & 2); g.stun = a[5] & 4 ? 1 : 0;
      g.transit = a[5] & 8 ? { t: 1, f: g.f, total: 1 } : null; g.crouch = !!(a[5] & 16); g.speed = a[6]; g.lookOff = a[7]; g.isPlayer = false;
    });
    const o = G.op, oa = st.o;
    o.x = oa[0]; o.z = oa[1]; o.f = oa[2]; o.yaw = oa[3]; o.crouch = !!(oa[4] & 1); o.hidden = oa[4] & 2 ? (o.hidden || true) : null; o.inVent = !!(oa[4] & 4); o.down = !!(oa[4] & 8); o.transit = oa[4] & 16 ? { t: 1, f: o.f, total: 1 } : null; o.speed = oa[5];
    o.lastSeen = st.ls ? { x: st.ls[0], z: st.ls[1], f: st.ls[2], t: st.ls[3] } : null;
    G.traps = st.tr.map(t => ({ x: t[0], z: t[1], f: t[2], armed: t[3] ? 1 : 0 }));
    if (st.fp) G.prints = st.fp.map(a => ({ x: a[0], z: a[1], f: a[2], yaw: a[3], t: a[4], wet: a[5], left: !!a[6] }));
    G.decoys = st.dc.map(d => ({ x: d[0], z: d[1], f: d[2], fx: d[0], fz: d[1], t: d[3], fuse: d[4] }));
    const seen = (this.radioSeen = this.radioSeen || 0);
    st.r.forEach(([who, text, t]) => { if (t > seen) { G.radio.push({ who, text, t }); if (G.radio.length > 6) G.radio.shift(); this.radioSeen = Math.max(this.radioSeen, t); if (G.hooks.sfx) G.hooks.sfx('radio'); } });
  },
};

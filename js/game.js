// Simulation: rules, guards, the Operator, AI. No DOM here, so it can run headless for testing.
import { W, H, C, FH, FLOORS, grid, cell, doors, speakers, breakers, stairs, elevator, guardSpawns, operatorSpawn,
  zoneId, zoneName, solid, los, findPath, toCell, cellCenter, floorCells, doorAt, lockers, puddleAt, cameras } from './map.js';
import { COST } from './tablet.js';

const NAMES = ['Ruiz', 'Okafor', 'Lindqvist', 'Haddad'];
const DIFF = { easy: { gen: 360, det: 0.7, spd: 0.9 }, normal: { gen: 300, det: 1, spd: 1 }, hard: { gen: 240, det: 1.35, spd: 1.08 } };
const ang = a => Math.atan2(Math.sin(a), Math.cos(a));
const yawTo = (x0, z0, x1, z1) => Math.atan2(-(x1 - x0), -(z1 - z0)); // yaw 0 faces -z
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

export function createGame(mode, difficulty = 'normal', hooks = {}) {
  const D = DIFF[difficulty] || DIFF.normal;
  // reset map state
  doors.forEach(d => { d.state = 'open'; d.t = 0; d.open = 1; }); elevator.locked = false; lockers.forEach(l => { l.occupied = false; l.open = 0; l.checkedT = -99; l.body = null; });
  const G = {
    mode, difficulty, time: 0, genTime: D.gen, genOnline: false, over: null,
    zones: Array.from({ length: FLOORS * 4 }, () => ({ power: 'on', steam: 0, flicker: 0, darkT: 0 })),
    energy: 100, traps: [], trapStock: 3, decoys: [], decoyStock: 2, trapRecharge: 0, cool: { lure: 0 },
    radio: [], noises: [], prints: [], tabletOpen: false, stats: { takedowns: 0, spotted: 0, cuts: 0, sealed: 0, trapped: 0, lures: 0, decoys: 0, lockers: 0, steam: 0 },
    hooks, D,
  };
  G.sfx = (n, ...a) => hooks.sfx && hooks.sfx(n, ...a);
  G.toggleTablet = (v) => { G.tabletOpen = v === undefined ? !G.tabletOpen : v; hooks.tablet && hooks.tablet(G.tabletOpen); };

  // ---- actors ----
  const sp = operatorSpawn;
  G.op = { x: cellCenter(sp.x), z: cellCenter(sp.y), f: sp.f, yaw: 0, pitch: 0, crouch: false, speed: 0, nv: false, nvBat: 100,
    stepT: 0, lock: 0, down: false, ai: mode === 'security' ? { state: 'stalk', t: 0, path: null, pi: 0, repath: 0, infra: rand(8, 14), target: null } : null,
    lastSeen: null, transit: null, maxDetect: 0, detectDir: 0, captureT: 0 };
  G.guards = guardSpawns.map((s, i) => ({
    id: i, name: NAMES[i], x: cellCenter(s.x), z: cellCenter(s.y), f: s.f, yaw: Math.PI, state: 'patrol', path: null, pi: 0,
    timer: rand(0.5, 3), detect: 0, stun: 0, down: false, downT: 0, flash: false, speed: 0, goal: null, lastKnown: null,
    breach: null, transit: null, isPlayer: mode === 'security' && i === 0, crouch: false, lookT: 0, missingCalled: false, reported: false,
    stepT: 0, grab: 0, lookOff: 0, lostT: 0,
  }));
  G.player = mode === 'operator' ? G.op : G.guards[0];

  G.zoneAt = (f, x, z) => zoneId(f, Math.max(0, Math.min(W - 1, toCell(x))), Math.max(0, Math.min(H - 1, toCell(z))));
  G.say = (who, text, speak) => {
    G.radio.push({ who, text, t: G.time }); if (G.radio.length > 6) G.radio.shift();
    const sp = G.guards && G.guards.find(x => x.name === who && !x.down); if (sp) sp.talkT = 1.8;
    G.sfx('radio'); if (speak && hooks.say) hooks.say(text);
  };

  // ---- light & sight ----
  G.lightAt = (f, x, z) => { const st = G.zones[G.zoneAt(f, x, z)]; return st.power === 'on' ? 1 : st.power === 'emer' ? 0.35 : 0.06; };
  // Can viewer v (a guard) see target t? returns detection weight 0..1
  G.sight = (v, t, tLow, tMoving, flashDir) => {
    if (v.f !== t.f || t.transit || v.transit || t.hidden) return 0;
    const dx = t.x - v.x, dz = t.z - v.z, d = Math.hypot(dx, dz);
    if (d > 26) return 0;
    const fy = flashDir !== undefined ? flashDir : v.yaw + (v.lookOff || 0);
    const off = Math.abs(ang(yawTo(v.x, v.z, t.x, t.z) - fy));
    if (off > 1.05 && d > 1.4) return 0;
    const st = G.zones[G.zoneAt(t.f, t.x, t.z)], vs = G.zones[G.zoneAt(v.f, v.x, v.z)];
    let range = st.power === 'on' ? 19 : st.power === 'emer' ? 8 : 2.8;
    if (tLow) range *= 0.62;
    if (tMoving) range *= 1.15;
    if (v.flash && off < 0.4 && d < 16) range = Math.max(range, tLow ? 13 : 16);
    if (st.steam > 0 || vs.steam > 0) range = Math.min(range, 3.5);
    if (t.inVent) range = Math.min(range, 1.2);
    if (d > range) return 0;
    if (!los(v.f, v.x, v.z, t.x, t.z, tLow)) return 0;
    return 1 - d / range * 0.7;
  };

  // ---- noise ----
  G.noise = (x, z, f, radius, kind, src) => {
    G.noises.push({ x, z, f, radius, kind, t: G.time });
    for (const g of G.guards) {
      if (g.down || g.isPlayer || g === src || g.f !== f) continue;
      const d = Math.hypot(g.x - x, g.z - z);
      const r = los(f, g.x, g.z, x, z, false) ? radius : radius * 0.55;
      if (d < r && g.state !== 'chase' && g.state !== 'stunned') {
        if (g.state !== 'investigate' || Math.random() < 0.5) {
          g.state = 'investigate'; g.goal = { f, x: toCell(x + rand(-1.5, 1.5)), y: toCell(z + rand(-1.5, 1.5)) }; g.path = null; g.timer = 0; g.run = kind === 'pa' || kind === 'trap';
          if (Math.random() < 0.35 && G.time - (G.lastHeard || -99) > 8) { G.lastHeard = G.time; G.say(g.name, kind === 'pa' ? `Footsteps over in ${zoneName(G.zoneAt(f, x, z))}. Checking it.` : `Heard something. Moving to check.`, false); }
        }
      }
    }
    // the AI operator listens too
    if (G.op.ai && f === G.op.f && Math.hypot(G.op.x - x, G.op.z - z) < radius && kind === 'step') G.op.ai.heard = { x, z, t: G.time };
  };

  // ---- Operator infrastructure actions (from tablet or AI) ----
  G.opAction = (id, z) => {
    const st = G.zones[z];
    const spend = c => { if (G.energy < c) return false; G.energy -= c; return true; };
    if (id === 'power') {
      if (G.genOnline) return 'Backup generator has control.';
      if (st.power === 'on') { if (!spend(COST.cut)) return 'Not enough charge.'; st.power = 'emer'; st.flicker = 0.6; st.darkT = 0; G.stats.cuts++; G.sfx('clunk', z); hooks.fx && hooks.fx('cut', z); G.onPowerCut(z); return 'Main power cut. Emergency lights on.'; }
      if (st.power === 'emer') { if (!spend(COST.kill)) return 'Not enough charge.'; st.power = 'dark'; G.sfx('clunk', z); hooks.fx && hooks.fx('cut', z); return 'Emergency lights killed. Total blackout.'; }
      st.power = 'on'; st.flicker = 0.4; G.sfx('clunk', z); return 'Power restored.';
    }
    if (id === 'lure') {
      if (G.cool.lure > 0) return 'PA is cooling down.';
      if (!spend(COST.lure)) return 'Not enough charge.';
      const s = speakers[z]; const x = cellCenter(s.x), zz = cellCenter(s.y);
      G.cool.lure = 6; G.stats.lures++; G.sfx('pa', x, zz, s.f); G.noise(x, zz, s.f, 26, 'pa'); return 'Fake footsteps playing over the PA.';
    }
    if (id === 'steam') {
      if (st.steam > 0) return 'Already venting.';
      if (!spend(COST.steam)) return 'Not enough charge.';
      st.steam = 16; G.stats.steam++; G.sfx('hiss', z); return 'Steam vented. Flashlights are useless in there.';
    }
    if (id.startsWith('door')) {
      const d = doors[+id.slice(4)]; if (!d || d.state === 'breached') return 'That door is wrecked.';
      if (d.state === 'locked') { d.state = 'open'; G.sfx('door', d); return `Door ${+id.slice(4) + 1} opened.`; }
      // don't crush anyone standing in the doorway
      const occupied = [G.op, ...G.guards].some(a => !a.down && a.f === d.f && toCell(a.x) === d.x && toCell(a.z) === d.y);
      if (occupied) return 'Someone is in the doorway.';
      if (!spend(COST.lock)) return 'Not enough charge.';
      d.state = 'locked'; d.t = 0; G.stats.sealed++; G.sfx('door', d); return `Door ${+id.slice(4) + 1} sealed.`;
    }
    if (id === 'elev') {
      if (elevator.locked) { elevator.locked = false; return 'Elevator back in service.'; }
      if (!spend(COST.elev)) return 'Not enough charge.';
      elevator.locked = true; G.sfx('clunk'); return 'Elevator locked out. They have to take the stairs.';
    }
    return null;
  };
  G.onPowerCut = (z) => {
    // someone on the team will go reset it after a while
    setTimeoutSim(rand(5, 9), () => {
      if (G.zones[z].power === 'on' || G.genOnline || G.over) return;
      const free = G.guards.filter(g => !g.down && !g.isPlayer && g.state !== 'chase' && g.state !== 'breaker' && g.state !== 'stunned');
      if (!free.length) return;
      const b = breakers[z];
      free.sort((a, c) => (Math.abs(a.f - b.f) * 30 + Math.hypot(a.x - cellCenter(b.x), a.z - cellCenter(b.y))) - (Math.abs(c.f - b.f) * 30 + Math.hypot(c.x - cellCenter(b.x), c.z - cellCenter(b.y))));
      const g = free[0]; g.state = 'breaker'; g.goal = { f: b.f, x: b.x, y: b.y }; g.path = null; g.timer = 0; g.bz = z;
      G.say(g.name, `Lights are out in ${zoneName(z)}. I'm on the breaker.`, true);
    });
  };
  const timers = [];
  function setTimeoutSim(sec, fn) { timers.push({ t: G.time + sec, fn }); }
  G.later = setTimeoutSim;

  // ---- player-ish helpers ----
  G.collide = (a, nx, nz, who) => {
    const r = 0.32;
    const hit = (x, z) => solid(a.f, toCell(x - r), toCell(z - r), who) || solid(a.f, toCell(x + r), toCell(z - r), who) || solid(a.f, toCell(x - r), toCell(z + r), who) || solid(a.f, toCell(x + r), toCell(z + r), who);
    if (!hit(nx, a.z)) a.x = nx;
    if (!hit(a.x, nz)) a.z = nz;
  };
  G.cellOf = a => cell(a.f, toCell(a.x), toCell(a.z));
  G.useStairs = (a, dir) => {
    const ch = G.cellOf(a);
    if (ch !== 'S' && ch !== 'E' && !(ch === 'L' && a === G.op)) return false;
    if (a === G.op && a.drag) G.dropDrag();
    if (ch === 'E' && elevator.locked) { return 'locked'; }
    const nf = a.f + dir; if (nf < 0 || nf >= FLOORS) return false;
    const tt = ch === 'E' ? 2.2 : ch === 'L' ? 2.0 : 1.4;
    a.transit = { t: tt, f: nf, total: tt, ladder: ch === 'L', dir };
    if (ch === 'L') { G.stats.ladders = (G.stats.ladders || 0) + 1; G.sfx('ladder', a.x, a.z, a.f); G.noise(a.x, a.z, a.f, 2.5, 'step', null); } else if (ch === 'E') G.sfx('clunk'); else G.sfx(a === G.player ? 'pstep' : 'step', a.x, a.z, a.f, 1.2, true);
    return true;
  };

  // operator (player or AI) movement step: returns speed used
  G.moveOp = (dt, mx, mz, sprint) => {
    if (Math.hypot(mx, mz) < 0.05) { const o0 = G.op; o0.stam = Math.min(100, (o0.stam ?? 100) + dt * 14); if (o0.stam > 35) o0.winded = false; }
    const o = G.op; if (o.lock > 0 || o.transit || o.down || o.hidden) { o.speed = 0; return 0; }
    const inVent = G.cellOf(o) === 'v'; o.inVent = inVent;
    const crouch = o.crouch || inVent;
    if (G.mode !== 'operator') { /* AI intruder: no stamina */ } else if (sprint && (o.stam === undefined || o.stam > 0) && !o.winded) { o.stam = Math.max(0, (o.stam ?? 100) - dt * 16); if (o.stam <= 0) o.winded = true; } else { sprint = false; o.stam = Math.min(100, (o.stam ?? 100) + dt * 11); if (o.stam > 35) o.winded = false; }
    if (o.drag && (inVent || o.drag.f !== o.f || !o.drag.down)) G.dropDrag();
    if (o.drag) sprint = false;
    const base = o.drag ? 1.35 : inVent ? 1.5 : crouch ? 1.9 : sprint ? 5.4 : 3.3;
    const len = Math.hypot(mx, mz); if (len < 0.05) { o.speed = 0; return 0; }
    const s = base * Math.min(1, len);
    const nx = o.x + mx / Math.max(1, len) * s * dt, nz = o.z + mz / Math.max(1, len) * s * dt;
    G.collide(o, nx, nz, 'op');
    o.speed = s; o.stepT += dt * s;
    if (o.drag) { // body trails behind on a short tether, sliding along walls
      const b = o.drag, dx = b.x - o.x, dz = b.z - o.z, dd = Math.hypot(dx, dz) || 0.01;
      if (dd > 1.05) G.collide(b, o.x + dx / dd * 1.05, o.z + dz / dd * 1.05, 'g');
      if (Math.hypot(b.x - o.x, b.z - o.z) > 2.2) G.dropDrag(); else b.yaw = yawTo(b.x, b.z, o.x, o.z) + Math.PI;
      o.scrapeT = (o.scrapeT || 0) + dt; if (o.scrapeT > 1.2) { o.scrapeT = 0; G.noise(o.x, o.z, o.f, 3, 'step', null); }
    }
    if (o.stepT > 1.6) {
      o.stepT = 0;
      const loud = inVent ? 0.6 : crouch ? 0.15 : sprint ? 1.6 : 0.6;
      G.sfx(o === G.player ? 'pstep' : 'step', o.x, o.z, o.f, loud, inVent || 'SEL'.includes(G.cellOf(o)));
      const wet = !inVent && puddleAt(o.f, o.x, o.z);
      if (wet) { G.sfx('splash', o.x, o.z, o.f, crouch ? 0.5 : sprint ? 1.4 : 0.9); o.wetSteps = 9; }
      else if (o.wetSteps > 0 && !inVent) { // wet boots leave a trail for a few steps
        o.wetSteps--; o.printSide = !o.printSide; const sy = Math.atan2(mx, mz) + Math.PI, side = o.printSide ? 0.12 : -0.12;
        G.prints.push({ x: o.x + Math.cos(sy) * side, z: o.z - Math.sin(sy) * side, f: o.f, yaw: sy, t: G.time, wet: o.wetSteps / 9, left: o.printSide });
        if (G.prints.length > 40) G.prints.shift();
      }
      let radius = inVent ? 4 : crouch ? 0 : sprint ? 12 : 4.5;
      if (wet) radius = Math.max(radius * 1.4, 4);
      if (radius > 0) G.noise(o.x, o.z, o.f, radius, 'step', null);
    }
    return s;
  };

  G.tryTakedown = () => {
    const o = G.op; if (o.lock > 0 || o.down || o.transit || o.hidden || o.drag) return false;
    for (const g of G.guards) {
      if (g.down || g.f !== o.f || g.transit) continue;
      const d = Math.hypot(g.x - o.x, g.z - o.z);
      if (d > 1.8) continue;
      const behind = Math.abs(ang(yawTo(g.x, g.z, o.x, o.z) - (g.lookYaw !== undefined && g.isPlayer ? g.lookYaw : g.yaw))) > 1.35;
      if (g.stun > 0 || (behind && g.state !== 'chase' && g.detect < 1)) {
        o.lock = 1.1; o.tdTarget = g; g.down = true; g.downT = 0; g.state = 'down'; g.flash = false; g.tdBy = { x: o.x, z: o.z };
        G.stats.takedowns++; G.sfx('takedown'); G.noise(o.x, o.z, o.f, 3.5, 'scuffle', g);
        if (g.isPlayer && !g.remote) { G.end(false, 'The intruder took you down from behind.'); }
        if (g.remote) G.say('Dispatch', `${g.name} is not responding.`, true);
        setTimeoutSim(9, () => { if (!G.over && g.down && !g.reported && !G.guards.every(x => x.down)) { G.say('Dispatch', `${g.name}, respond... ${g.name}, do you copy?`, true); g.missingCalled = true; G.alertAll(g.x, g.z, g.f, false); } });
        return g;
      }
    }
    return false;
  };
  // dragging downed guards
  G.bodyNear = (o, r = 1.7) => G.guards.find(b => b.down && !b.stashed && b.f === o.f && !b.transit && Math.hypot(b.x - o.x, b.z - o.z) < r);
  G.startDrag = () => {
    const o = G.op; if (o.lock > 0 || o.transit || o.hidden || o.drag || o.inVent) return false;
    const b = G.bodyNear(o); if (!b) return false;
    o.drag = b; b.dragged = true; G.sfx('locker', { x: Math.floor(b.x / 2.5), y: Math.floor(b.z / 2.5), f: b.f }); return b;
  };
  G.dropDrag = () => { const o = G.op; if (!o.drag) return false; const b = o.drag; b.dragged = false; o.drag = null; return b; };
  G.stashBody = () => {
    const o = G.op, b = o.drag; if (!b) return false;
    const l = G.lockerNear(o); if (!l || l.occupied || l.body) return false;
    G.dropDrag(); l.body = b; b.stashed = l; b.x = cellCenter(l.x); b.z = cellCenter(l.y); l.open = 1; G.sfx('locker', l); G.later(0.9, () => { l.open = 0; });
    G.stats.stashed = (G.stats.stashed || 0) + 1; G.noise(o.x, o.z, o.f, 3, 'step', null); return b;
  };
  G.trapSpotOk = (x, z) => { const o = G.op, ch = cell(o.f, toCell(x), toCell(z)); return ch === '.' && los(o.f, o.x, o.z, x, z, true) && !G.traps.some(t => t.f === o.f && Math.hypot(t.x - x, t.z - z) < 0.8); };
  G.placeTrap = function () {
    const o = G.op; if (G.trapStock <= 0 || o.transit || G.cellOf(o) === 'v' || G.traps.length >= 4) return false;
    let tx = o.x, tz = o.z; if (arguments.length >= 2 && G.trapSpotOk(arguments[0], arguments[1])) { tx = arguments[0]; tz = arguments[1]; }
    G.trapStock--; G.traps.push({ x: tx, z: tz, f: o.f, armed: 0.8 }); G.sfx('beep'); return true;
  };
  G.lockerNear = (a, r = 1.5) => lockers.find(l => l.f === a.f && Math.hypot(cellCenter(l.x) + (l.wx - l.x) * 0.8 - a.x, cellCenter(l.y) + (l.wy - l.y) * 0.8 - a.z) < r);
  G.lockerPos = l => ({ x: cellCenter(l.x) + (l.wx - l.x) * 0.85, z: cellCenter(l.y) + (l.wy - l.y) * 0.85, yaw: yawTo(cellCenter(l.wx), cellCenter(l.wy), cellCenter(l.x), cellCenter(l.y)) });
  G.enterLocker = () => {
    const o = G.op; if (o.hidden || o.transit || o.lock > 0) return false;
    const l = G.lockerNear(o); if (!l || l.occupied || l.body || o.drag) return false;
    // can't slip in while someone is staring at you
    if (G.guards.some(g => !g.down && g.state === 'chase' && G.sight(g, o, false, false) > 0)) return 'seen';
    l.occupied = true; G.stats.lockers++; o.hidden = l; o.preHide = { x: o.x, z: o.z };
    const p = G.lockerPos(l); o.x = p.x; o.z = p.z; o.yaw = p.yaw; o.lock = 0.5; G.sfx('locker', l);
    G.guards.forEach(g => { if (g.state === 'chase') { g.state = 'search'; g.timer = rand(8, 12); g.goal = null; g.lostT = G.time; } });
    return true;
  };
  G.exitLocker = () => {
    const o = G.op, l = o.hidden; if (!l) return false;
    l.occupied = false; o.hidden = null; o.x = cellCenter(l.x); o.z = cellCenter(l.y); o.lock = 0.4; G.sfx('locker', l); G.noise(o.x, o.z, o.f, 3, 'step', null);
    return true;
  };
  G.throwDecoy = (yaw) => {
    const o = G.op; if (G.decoyStock <= 0 || o.transit || o.hidden || o.inVent) return false;
    let x = o.x, z = o.z; const dx = -Math.sin(yaw), dz = -Math.cos(yaw);
    for (let d = 0; d < 9; d += 0.25) { const nx = o.x + dx * d, nz = o.z + dz * d; if (solid(o.f, toCell(nx), toCell(nz), 'sec')) break; x = nx; z = nz; }
    G.decoyStock--; G.stats.decoys++; G.decoys.push({ x, z, f: o.f, fx: o.x, fz: o.z, t: 0, fuse: 2.5, beeps: 0 }); G.sfx('ui'); return true;
  };
  G.ping = (yaw) => { // security player's radio callout: teammates check where you point
    const p = G.player; if (p.down || G.time - (G.lastPing || -99) < 3) return false;
    G.lastPing = G.time;
    let x = p.x, z = p.z; const dx = -Math.sin(yaw), dz = -Math.cos(yaw);
    for (let d = 0; d < 20; d += 0.5) { const nx = p.x + dx * d, nz = p.z + dz * d; if (solid(p.f, toCell(nx), toCell(nz), 'sec')) break; x = nx; z = nz; }
    G.pingMark = { x, z, f: p.f, t: G.time };
    let sent = 0;
    for (const g of G.guards) { if (g.isPlayer || g.down || g.state === 'chase' || g.state === 'stunned') continue; if (sent >= 2) break; g.state = 'investigate'; g.goal = { f: p.f, x: toCell(x), y: toCell(z) }; g.path = null; g.run = true; g.timer = 0; sent++; }
    G.say('You', `Check the spot I'm marking in ${zoneName(G.zoneAt(p.f, x, z))}.`, false);
    G.later(1.2, () => { const g = G.guards.find(q => !q.isPlayer && !q.down && q.state === 'investigate'); if (g) G.say(g.name, 'Copy, moving to your mark.', false); });
    return true;
  };
  G.alarm = 0;
  G.raiseAlarm = () => { if (G.alarm <= 0) { G.sfx('klaxon'); G.stats.alarms = (G.stats.alarms || 0) + 1; } G.alarm = 20; };
  G.alertAll = (x, z, f, chase) => {
    for (const g of G.guards) {
      if (g.down || g.isPlayer || g.state === 'chase' || g.state === 'stunned' || g.state === 'breaker') continue;
      g.state = 'investigate'; g.goal = { f, x: toCell(x), y: toCell(z) }; g.path = null; g.run = true; g.timer = 0;
    }
  };

  G.end = (playerWins, reason) => { if (G.over) return; G.over = { win: playerWins, reason, t: G.time }; G.sfx(playerWins ? 'win' : 'lose'); hooks.end && hooks.end(G.over); };

  // ---- guard AI ----
  function goto(g, dt, speed) {
    if (g.transit) return false;
    const here = { f: g.f, x: toCell(g.x), y: toCell(g.z) };
    if (!g.path || g.repath <= 0) {
      g.path = g.goal ? findPath(here, g.goal, 'sec') : null; g.pi = 1; g.repath = 2.5;
      if (!g.path) { g.goal = null; return true; }
    }
    g.repath -= dt;
    if (g.pi >= g.path.length) return true;
    const n = g.path[g.pi];
    if (n.f !== g.f) { // stairs / elevator
      const ch = cell(g.f, here.x, here.y);
      if (ch === 'E' && elevator.locked) { g.path = null; g.repath = 0; return false; }
      g.transit = { t: ch === 'E' ? 2.4 : 1.8, f: n.f, total: 2 }; g.pi++; return false;
    }
    const ch = cell(n.f, n.x, n.y);
    if (ch === 'D') {
      const d = doorAt(n.f, n.x, n.y);
      if (d.state === 'locked') { // breach it
        g.yaw = yawTo(g.x, g.z, cellCenter(n.x), cellCenter(n.y)); g.speed = 0;
        if (!g.breach) { g.breach = { d, t: 0 }; if (G.time - (G.lastBreachCall || -99) > 6) { G.lastBreachCall = G.time; G.say(g.name, 'Blast door sealed in front of me. Cutting through.', true); } }
        g.breach.t += dt; d.cut = Math.max(d.cut || 0, g.breach.t / 6); d.cutT = G.time;
        if (g.breach.t > 6) { d.state = 'breached'; g.breach = null; G.sfx('door', d); G.noise(g.x, g.z, g.f, 14, 'breach', g); }
        return false;
      }
    }
    g.breach = null;
    const tx = cellCenter(n.x), tz = cellCenter(n.y), dx = tx - g.x, dz = tz - g.z, d = Math.hypot(dx, dz);
    if (d < 0.35) { g.pi++; return g.pi >= g.path.length; }
    const want = yawTo(g.x, g.z, tx, tz);
    g.yaw += ang(want - g.yaw) * Math.min(1, dt * 8);
    const s = speed * G.D.spd * (G.alarm > 0 ? 1.1 : 1);
    g.x += dx / d * Math.min(d, s * dt); g.z += dz / d * Math.min(d, s * dt); g.speed = s;
    return false;
  }
  function randomGoal(g) {
    const fl = Math.random() < 0.7 ? g.f : Math.floor(Math.random() * FLOORS);
    const cells = floorCells(fl);
    return pick(cells);
  }
  function updateGuard(g, dt) {
    if (g.down) { g.downT += dt; return; }
    if (g.transit) { g.transit.t -= dt; g.speed = 0; if (g.transit.t <= 0) { g.f = g.transit.f; g.transit = null; } return; }
    const zst = G.zones[G.zoneAt(g.f, g.x, g.z)];
    g.flash = zst.power !== 'on' || zst.steam > 0;
    if (g.stun > 0) { g.stun -= dt; g.speed = 0; if (g.stun <= 0) { g.state = 'search'; g.timer = 4; g.lastKnown = { x: g.x, z: g.z, f: g.f }; } return; }
    // traps
    for (const t of G.traps) if (t.armed <= 0 && t.f === g.f && Math.hypot(t.x - g.x, t.z - g.z) < 0.75) {
      t.dead = true; G.stats.trapped++; g.stun = 6; g.state = 'stunned'; g.speed = 0; G.sfx('zap', t.x, t.z, t.f);
      G.say(g.name, 'Argh! Something shocked me!', true); G.noise(t.x, t.z, t.f, 10, 'trap', g);
    }
    G.traps = G.traps.filter(t => !t.dead);
    if (g.stun > 0) return;

    // perception of the Operator
    const o = G.op;
    const w = o.down ? 0 : G.sight(g, o, o.crouch || o.inVent || o.peek, o.speed > 2.5) * (o.peek ? 0.6 : 1);
    if (w > 0) {
      g.detect = Math.min(1.2, g.detect + dt * (0.3 + 1.4 * w * w) * G.D.det * (o.speed > 2.5 ? 1.45 : 1));
      if (g.state !== 'chase') g.yaw += ang(yawTo(g.x, g.z, o.x, o.z) - g.yaw) * Math.min(1, dt * 1.5 * g.detect);
      if (g.detect > 0.5 && !g.sus && g.state !== 'chase') { g.sus = true; if (G.time - (G.lastSus || -99) > 6) { G.lastSus = G.time; G.say(g.name, pick(['Did something just move?', 'Hold on. I thought I saw something.', 'Who is there?']), G.mode === 'operator'); } }
    } else { g.detect = Math.max(0, g.detect - dt * (g.state === 'chase' ? 0.3 : 0.45)); if (g.detect < 0.2) g.sus = false; }
    if (g.detect >= 1 && w > 0) {
      if (g.state !== 'chase') {
        G.stats.spotted++;
        G.say(g.name, `Contact! Intruder in ${zoneName(G.zoneAt(o.f, o.x, o.z))}!`, true); G.sfx('spotted');
        G.guards.forEach(x => { if (x !== g && !x.down && !x.isPlayer && x.state !== 'chase' && x.state !== 'stunned') { x.state = 'investigate'; x.goal = { f: o.f, x: toCell(o.x), y: toCell(o.z) }; x.path = null; x.run = true; } });
      }
      if (g.state !== 'chase') g.chaseT = 0;
      g.state = 'chase'; g.lastKnown = { x: o.x, z: o.z, f: o.f }; o.lastSeen = { x: o.x, z: o.z, f: o.f, t: G.time };
    }
    // bodies
    if (g.state !== 'chase') for (const b of G.guards) {
      if (!b.down || b.reported || b.stashed || b.f !== g.f) continue;
      if (Math.hypot(b.x - g.x, b.z - g.z) < 9 && G.sight(g, b, true, false) > 0) {
        b.reported = true; G.paired = true; G.raiseAlarm(); G.say(g.name, `Man down! ${b.name} is down! Stay in pairs!`, true); G.alertAll(b.x, b.z, b.f, false); G.sfx('spotted');
      }
    }

    // flashlight sweep while looking around
    const scanning = (g.state === 'search' || (g.state === 'patrol' && !g.goal) || (g.state === 'investigate' && g.speed < 0.2));
    g.lookOff += ((scanning ? Math.sin(G.time * 1.4 + g.id * 2) * 0.75 : 0) - (g.lookOff || 0)) * Math.min(1, dt * 3) || 0;
    // fresh wet footprints catch a guard's eye and they follow the trail
    if ((g.state === 'patrol' || g.state === 'search') && G.prints.length && G.time - (G.printNoticeT || -99) > 12) {
      g.printT = (g.printT || 0) - dt;
      if (g.printT <= 0) { g.printT = 0.5;
        for (let i = G.prints.length - 1; i >= 0; i--) { const pr = G.prints[i]; if (G.time - pr.t > 25 || pr.f !== g.f) continue;
          const d = Math.hypot(pr.x - g.x, pr.z - g.z); if (d > (g.flash ? 9 : 6) || G.lightAt(pr.f, pr.x, pr.z) < 0.3 && !g.flash) continue;
          if (Math.abs(ang(yawTo(g.x, g.z, pr.x, pr.z) - g.yaw - (g.lookOff || 0))) > 1.0 || !los(g.f, g.x, g.z, pr.x, pr.z, true)) continue;
          const last = G.prints[G.prints.length - 1]; G.printNoticeT = G.time;
          g.state = 'investigate'; g.goal = { f: last.f, x: toCell(last.x), y: toCell(last.z) }; g.path = null; g.run = false; g.timer = 0;
          G.say(g.name, 'Wet footprints, fresh ones. Following them.', G.mode === 'operator'); break; }
      }
    }
    switch (g.state) {
      case 'checkLocker': {
        const l = g.locker;
        if (!g.lockerArrived) { if (goto(g, dt, 2.6)) { g.lockerArrived = true; g.timer = 0; } break; }
        g.speed = 0; g.yaw = yawTo(g.x, g.z, cellCenter(l.wx), cellCenter(l.wy)); g.timer += dt;
        if (g.timer > 0.9 && !l.open) { l.open = 1; G.sfx('locker', l); }
        if (g.timer > 1.0 && l.occupied && G.op.hidden === l) { G.op.down = true; G.end(G.mode === 'security', G.mode === 'security' ? `${g.name} found the intruder in a locker.` : `${g.name} yanked the locker open. Captured.`); break; }
        if (g.timer > 1.0 && l.body && !l.body.reported) { const b = l.body; b.reported = true; G.paired = true; G.raiseAlarm(); G.say(g.name, `Found ${b.name} stuffed in a locker!`, true); G.alertAll(g.x, g.z, g.f, false); G.sfx('spotted'); }
        if (g.timer > 2.2) { l.open = 0; g.state = 'search'; g.timer = rand(3, 6); g.goal = null; g.locker = null; }
        break;
      }
      case 'patrol': {
        if (G.paired) { // after a man down, the trailing guard sticks with a partner
          const alive = G.guards.filter(x => !x.down && !x.isPlayer);
          const idx = alive.indexOf(g);
          const lead = idx % 2 === 1 ? alive[idx - 1] : null;
          if (lead && lead.f === g.f && !lead.transit) {
            const dl = Math.hypot(lead.x - g.x, lead.z - g.z);
            if (dl > 2.6) { g.goal = { f: lead.f, x: toCell(lead.x), y: toCell(lead.z) }; if (!g.followT || G.time - g.followT > 1) { g.path = null; g.followT = G.time; } goto(g, dt, dl > 8 ? 3.4 : 2.2); }
            else { g.speed = 0; g.yaw += ang(lead.yaw + Math.PI - g.yaw) * Math.min(1, dt * 2); } // watch their back
            break;
          }
        }
        if (!g.goal) { g.timer -= dt; g.speed = 0; g.yaw += Math.sin(G.time * 0.8 + g.id) * dt * 0.8; if (g.timer <= 0) { g.goal = randomGoal(g); g.path = null; } break; }
        if (goto(g, dt, 1.7)) { g.goal = null; g.timer = rand(1.5, 4); }
        break;
      }
      case 'investigate': {
        if (goto(g, dt, g.run ? 3.6 : 2.4) || !g.goal) { g.state = 'search'; g.timer = rand(4, 7); g.lastKnown = { x: g.x, z: g.z, f: g.f }; g.goal = null; }
        break;
      }
      case 'search': {
        g.timer -= dt;
        if (g.lostT && G.time - g.lostT < 25 && g.lastKnown) {
          const lk = g.lastKnown;
          const l = lockers.find(l => l.f === g.f && G.time - l.checkedT > 25 && Math.hypot(cellCenter(l.x) - lk.x, cellCenter(l.y) - lk.z) < 9);
          if (l && Math.random() < dt * 0.9) { l.checkedT = G.time; g.state = 'checkLocker'; g.locker = l; g.lockerArrived = false; g.goal = { f: l.f, x: l.x, y: l.y }; g.path = null; G.say(g.name, 'Checking the lockers.', false); break; }
        }
        if (!g.goal) { const lk = g.lastKnown || g; const c = floorCells(g.f).filter(c => Math.hypot(cellCenter(c.x) - lk.x, cellCenter(c.y) - lk.z) < 9); g.goal = c.length ? pick(c) : null; g.path = null; }
        if (goto(g, dt, 2.2)) { g.goal = null; g.speed = 0; }
        if (g.timer <= 0) { g.state = 'patrol'; g.goal = null; g.run = false; }
        break;
      }
      case 'chase': {
        if (w > 0) {
          const dx = o.x - g.x, dz = o.z - g.z, d = Math.hypot(dx, dz);
          g.yaw = yawTo(g.x, g.z, o.x, o.z);
          g.chaseT = (g.chaseT || 0) + dt;
          const lit = G.zones[G.zoneAt(g.f, g.x, g.z)].power === 'on';
          if (d > 0.9) { const s = (lit ? 4.5 : 3.9) * G.D.spd; const nx = g.x + dx / d * s * dt, nz = g.z + dz / d * s * dt; G.collide(g, nx, nz, 'sec'); g.speed = s; } else g.speed = 0;
          if (d < 1.3 && g.chaseT > 0.9) { g.grab += dt; if (g.grab > 0.5) { G.op.down = true; G.end(G.mode === 'security', G.mode === 'security' ? `${g.name} caught the intruder.` : `${g.name} tackled you. Captured.`); } }
          else g.grab = Math.max(0, g.grab - dt);
          g.path = null;
        } else {
          g.goal = g.lastKnown ? { f: g.lastKnown.f, x: toCell(g.lastKnown.x), y: toCell(g.lastKnown.z) } : null;
          if (g.lastKnown && g.lastKnown.f !== g.f) g.goal = null;
          if (!g.goal || goto(g, dt, 4.2)) { g.state = 'search'; g.timer = rand(8, 12); g.goal = null; g.lostT = G.time; G.say(g.name, 'Lost visual. Searching the area.', false); }
        }
        break;
      }
      case 'breaker': {
        const b = breakers[g.bz];
        if (G.zones[g.bz].power === 'on') { g.state = 'patrol'; g.goal = null; break; }
        if (goto(g, dt, 3.0)) {
          g.speed = 0; g.yaw = yawTo(g.x, g.z, cellCenter(b.wx), cellCenter(b.wy)); g.timer += dt;
          if (g.timer > 3) { G.zones[g.bz].power = 'on'; G.zones[g.bz].flicker = 0.5; G.sfx('clunk', g.bz); G.say(g.name, `Breaker reset. ${zoneName(g.bz)} is back up.`, true); g.state = 'patrol'; g.goal = null; }
        }
        break;
      }
      case 'stunned': g.state = 'search'; break;
    }
    // footsteps
    if (g.speed > 0) { g.stepT += dt * g.speed; if (g.stepT > 1.7) { g.stepT = 0; G.sfx('step', g.x, g.z, g.f, g.speed > 3 ? 1.3 : 0.8, 'SE'.includes(G.cellOf(g))); if (puddleAt(g.f, g.x, g.z)) G.sfx('splash', g.x, g.z, g.f, g.speed > 3 ? 1.3 : 0.8); } }
  }

  // ---- AI Operator (security mode) ----
  function opPath(goal) {
    const o = G.op;
    const avoid = (f, x, y) => {
      let c = 0; const st = G.zones[zoneId(f, x, y)];
      if (st.power === 'on') c += 0.6;
      for (const g of G.guards) if (!g.down && g.f === f) {
        const cx = cellCenter(x), cz = cellCenter(y), d = Math.hypot(cx - g.x, cz - g.z);
        if (d < 7) c += (7 - d) * 0.9;
        if (d < 15 && Math.abs(ang(yawTo(g.x, g.z, cx, cz) - g.yaw - (g.lookOff || 0))) < 0.75) c += st.power === 'on' ? 7 : 3; // inside their view cone
      }
      return c;
    };
    return findPath({ f: o.f, x: toCell(o.x), y: toCell(o.z) }, goal, 'op', { avoid });
  }
  function followOp(dt, speedMode) {
    const o = G.op, a = o.ai;
    if (!a.path || a.pi >= a.path.length) return true;
    const n = a.path[a.pi];
    if (n.f !== o.f) { const dir = n.f > o.f ? 1 : -1; const r = G.useStairs(o, dir); if (r === true) { o.transit.f = n.f; a.pi++; } else { a.path = null; } return false; }
    if (cell(n.f, n.x, n.y) === 'D' && doorAt(n.f, n.x, n.y).state === 'locked') { // AI opens its own doors
      G.opAction('door' + doors.indexOf(doorAt(n.f, n.x, n.y)), 0);
    }
    const tx = cellCenter(n.x), tz = cellCenter(n.y), dx = tx - o.x, dz = tz - o.z, d = Math.hypot(dx, dz);
    if (d < 0.4) { a.pi++; return a.pi >= a.path.length; }
    o.yaw += ang(yawTo(o.x, o.z, tx, tz) - o.yaw) * Math.min(1, dt * 8);
    o.crouch = speedMode === 'sneak';
    G.moveOp(dt, dx / d, dz / d, speedMode === 'run');
    if (o.speed < 0.1) a.path = null;
    return false;
  }
  function updateAIOp(dt) {
    const o = G.op, a = o.ai;
    if (o.down) return;
    if (o.transit) return;
    if (o.lock > 0) return;
    a.repath -= dt; a.infra -= dt;
    const chasers = G.guards.filter(g => !g.down && (g.state === 'chase' || g.detect > 0.55));
    const alive = G.guards.filter(g => !g.down);
    if (chasers.length && a.state !== 'flee' && a.state !== 'locker') { a.state = 'flee'; a.path = null; a.t = 0; }
    if (a.state === 'flee') {
      a.t += dt;
      if (!a.path || a.repath <= 0) {
        // run somewhere far from the chasers, preferring vents
        let best = null, bs = -1e9;
        for (let i = 0; i < 40; i++) {
          const f = Math.random() < 0.75 ? o.f : Math.floor(Math.random() * FLOORS);
          const cx = Math.floor(Math.random() * W), cy = Math.floor(Math.random() * H);
          const ch = cell(f, cx, cy); if (ch !== '.' && ch !== 'v') continue;
          let s = 0; for (const g of alive) s += Math.min(25, g.f === f ? Math.hypot(cellCenter(cx) - g.x, cellCenter(cy) - g.z) : 25);
          if (ch === 'v') s += 15; if (G.zones[zoneId(f, cx, cy)].power !== 'on') s += 8;
          s -= Math.hypot(cellCenter(cx) - o.x, cellCenter(cy) - o.z) * 0.3 + (f !== o.f ? 10 : 0);
          if (s > bs) { bs = s; best = { f, x: cx, y: cy }; }
        }
        a.path = best ? opPath(best) : null; a.pi = 1; a.repath = 3;
        // slam a door / drop a trap on the way out
        if (Math.random() < 0.5 && G.trapStock > 0 && G.cellOf(o) === '.') G.placeTrap();
        const z = G.zoneAt(o.f, o.x, o.z); if (G.zones[z].power === 'on' && G.energy > 30) G.opAction('power', z);
        if (a.t < 0.5 && G.cool.lure <= 0 && G.energy > 40) { const far = [0, 1, 2, 3].map(q => o.f * 4 + q).filter(q => q !== z); G.opAction('lure', pick(far)); }
      }
      // slam doors between us and whoever is chasing
      a.doorT = (a.doorT || 0) - dt;
      if (a.doorT <= 0 && chasers.length) {
        a.doorT = 0.4;
        const c = chasers.reduce((p, q) => (Math.hypot(q.x - o.x, q.z - o.z) < Math.hypot(p.x - o.x, p.z - o.z) ? q : p));
        const dco = Math.hypot(c.x - o.x, c.z - o.z);
        for (const d of doors) {
          if (d.f !== o.f || d.state !== 'open' || G.energy < COST.lock) continue;
          const dx = cellCenter(d.x), dz = cellCenter(d.y), dOp = Math.hypot(dx - o.x, dz - o.z), dC = Math.hypot(dx - c.x, dz - c.z);
          if (dOp > 1.8 && dOp < 5 && dC < dco && dC > 1.5) { const r = G.opAction('door' + doors.indexOf(d), 0); if (r && r.includes('sealed')) { a.path = null; a.repath = 0; break; } }
        }
      }
      followOp(dt, 'run');
      const seenNow = G.guards.some(g => !g.down && G.sight(g, o, false, false) > 0);
      if (!seenNow && a.t > 1.5 && Math.random() < dt * 2) { const l = G.lockerNear(o, 2.2); if (l && !l.occupied && !l.body && G.enterLocker() === true) { a.state = 'locker'; a.t = rand(7, 14); a.path = null; return; } }
      if (!chasers.length && a.t > 3) { a.state = 'hide'; a.t = rand(2.5, 5); a.path = null; o.crouch = true; }
    } else if (a.state === 'locker') {
      a.t -= dt; o.speed = 0;
      if (a.t <= 0 && !G.guards.some(g => !g.down && g.f === o.f && Math.hypot(g.x - o.x, g.z - o.z) < 6)) { G.exitLocker(); a.state = 'stalk'; a.target = null; }
    } else if (a.state === 'hide') {
      a.t -= dt; o.speed = 0; if (a.t <= 0) { a.state = 'stalk'; a.target = null; }
    } else { // stalk
      if (!a.target || a.target.down || Math.random() < dt * 0.03) {
        const cand = alive.map(g => ({ g, iso: alive.filter(x => x !== g && x.f === g.f && Math.hypot(x.x - g.x, x.z - g.z) < 12).length * 10 + (g.f !== o.f ? 8 : 0) + Math.hypot(g.x - o.x, g.z - o.z) * 0.2 + (g.isPlayer ? -4 : 0) + Math.random() * 6 }));
        cand.sort((p, q) => p.iso - q.iso); a.target = cand[0] && cand[0].g;
      }
      const t = a.target; if (!t) return;
      const d = t.f === o.f ? Math.hypot(t.x - o.x, t.z - o.z) : 99;
      if (d < 1.7) {
        o.yaw = yawTo(o.x, o.z, t.x, t.z);
        const behind = Math.abs(ang(yawTo(t.x, t.z, o.x, o.z) - (t.isPlayer && t.lookYaw !== undefined ? t.lookYaw : t.yaw))) > 1.35;
        if (behind || t.stun > 0) { G.tryTakedown(); a.target = null; a.state = 'flee'; a.t = 0; a.path = null; return; }
      }
      // freeze in place when the target is looking our way
      const lookingAtUs = t.f === o.f && d < 13 && Math.abs(ang(yawTo(t.x, t.z, o.x, o.z) - t.yaw - (t.lookOff || 0))) < 0.85;
      if (lookingAtUs && G.zones[G.zoneAt(o.f, o.x, o.z)].power !== 'on' && d > 2.2) { o.crouch = true; o.speed = 0; a.freeze = (a.freeze || 0) + dt; if (a.freeze < 4) return; }
      else a.freeze = 0;
      if (!a.path || a.repath <= 0) {
        const bx = t.x + Math.sin(t.yaw) * 1.3, bz = t.z + Math.cos(t.yaw) * 1.3; // behind the guard (yaw 0 = -z)
        let gx = toCell(bx), gy = toCell(bz); if (solid(t.f, gx, gy, 'op')) { gx = toCell(t.x); gy = toCell(t.z); }
        a.path = opPath({ f: t.f, x: gx, y: gy }); a.pi = 1; a.repath = d < 8 ? 0.6 : 1.6;
      }
      followOp(dt, d < 11 ? 'sneak' : 'walk');
      // darken the target's room when closing in
      if (d < 20) { const z = G.zoneAt(t.f, t.x, t.z), zs = G.zones[z]; if (zs.power === 'on' && G.energy >= COST.cut + 6) G.opAction('power', z); else if (zs.power === 'emer' && d < 11 && G.energy >= COST.kill + 6) G.opAction('power', z); }
    }
    if (a.infra <= 0) {
      a.infra = rand(6, 12);
      const r = Math.random();
      const mz = G.zoneAt(o.f, o.x, o.z); if (G.zones[mz].power === 'on' && G.guards.some(g => !g.down && g.f === o.f && Math.hypot(g.x - o.x, g.z - o.z) < 18)) { G.opAction('power', mz); return; }
      const pg = G.guards[0];
      if (r < 0.35 && !pg.down) { const z = G.zoneAt(pg.f, pg.x, pg.z); if (G.zones[z].power !== 'dark') G.opAction('power', z); }
      else if (r < 0.65) { const z = pick(G.guards.filter(g => !g.down).map(g => G.zoneAt(g.f, g.x, g.z)).map(z => (z % 4 + 1 + Math.floor(Math.random() * 2)) % 4 + Math.floor(z / 4) * 4)); if (z !== undefined) G.opAction('lure', z); }
      else if (r < 0.8) { const z = G.zoneAt(pg.f, pg.x, pg.z); G.opAction('steam', z); }
      else { if (!elevator.locked) G.opAction('elev', 0); }
    }
  }

  // ---- main step ----
  G.step = (dt) => {
    if (G.over) return;
    G.time += dt;
    // CCTV: sweeping cameras spot the Operator in powered wings; cut the wing's power to blind them
    for (const c of cameras) {
      c.yaw = c.yaw0 + Math.sin(G.time * 0.45 + c.ph) * 0.62; c.live = G.zones[c.zone].power === 'on';
      const o = G.op; let see = 0;
      if (c.live && !o.down && !o.hidden && !o.inVent && !o.transit && o.f === c.f) {
        const d = Math.hypot(o.x - c.x, o.z - c.z), off = Math.abs(ang(yawTo(c.x, c.z, o.x, o.z) - c.yaw));
        if (d < 14 && off < 0.42 && los(c.f, c.x, c.z, o.x, o.z, o.crouch)) see = (1 - d / 16) * (o.crouch ? 0.6 : 1) * G.lightAt(o.f, o.x, o.z);
      }
      c.det = Math.max(0, Math.min(1.2, (c.det || 0) + (see > 0 ? dt * (0.6 + see * 1.4) : -dt * 0.5)));
      c.track = see > 0;
      if (c.det >= 1 && (!c.calledT || G.time - c.calledT > 8)) {
        c.calledT = G.time; G.raiseAlarm(); G.stats.camSpotted = (G.stats.camSpotted || 0) + 1;
        G.say('Dispatch', `Camera has movement in ${zoneName(c.zone)}. Units respond.`, true); G.sfx('spotted');
        o.lastSeen = { x: o.x, z: o.z, f: o.f, t: G.time }; G.alertAll(o.x, o.z, o.f, false);
      }
    }
    // facility alarm: raised by any chase or a discovered body, dies down 20s after the last contact
    if (G.guards.some(x => !x.down && x.state === 'chase')) G.raiseAlarm();
    if (G.alarm > 0) { G.alarm = Math.max(0, G.alarm - dt); if (G.alarm === 0) { G.say('Dispatch', 'Alarm reset. Stay sharp.', false); G.sfx('alarmoff'); } }
    for (let i = timers.length - 1; i >= 0; i--) if (G.time >= timers[i].t) { const t = timers.splice(i, 1)[0]; t.fn(); }
    G.energy = Math.min(100, G.energy + dt * (G.mode === 'operator' ? 2.6 : 2.2));
    G.cool.lure = Math.max(0, G.cool.lure - dt);
    G.trapRecharge += dt; if (G.trapRecharge > 45) { G.trapRecharge = 0; G.trapStock = Math.min(3, G.trapStock + 1); }
    for (const t of G.traps) t.armed -= dt;
    while (G.prints.length && G.time - G.prints[0].t > 25) G.prints.shift();
    for (const d of G.decoys) {
      d.t += dt;
      if (d.t > d.fuse && d.beeps < 6 && d.t - d.fuse > d.beeps * 0.45) { d.beeps++; G.sfx('decoy', d.x, d.z, d.f); if (d.beeps === 1) { G.noise(d.x, d.z, d.f, 15, 'pa'); const near = G.guards.find(g => !g.down && !g.isPlayer && g.f === d.f && Math.hypot(g.x - d.x, g.z - d.z) < 15); if (near) G.say(near.name, pick(['What is that beeping?', 'Something is chirping over here. Checking it.', 'Got a device beeping. Moving in.']), G.mode === 'operator'); } }
    }
    G.decoys = G.decoys.filter(d => d.t < d.fuse + 6);
    G.decoyRecharge = (G.decoyRecharge || 0) + dt; if (G.decoyRecharge > 50) { G.decoyRecharge = 0; G.decoyStock = Math.min(2, G.decoyStock + 1); }
    for (const z of G.zones) { z.steam = Math.max(0, z.steam - dt); z.flicker = Math.max(0, z.flicker - dt); }
    const o = G.op;
    if (o.lock > 0) o.lock -= dt;
    if (o.transit) { o.transit.t -= dt; if (o.transit.t <= 0) { o.f = o.transit.f; o.transit = null; } }
    // night vision battery
    if (o.nv) { o.nvBat -= dt * 7; if (o.nvBat <= 0) { o.nvBat = 0; o.nv = false; } } else o.nvBat = Math.min(100, o.nvBat + dt * 4);
    if (o.ai) updateAIOp(dt);
    for (const g of G.guards) if (!g.isPlayer) updateGuard(g, dt);
    // guard separation
    for (let i = 0; i < G.guards.length; i++) for (let j = i + 1; j < G.guards.length; j++) {
      const a = G.guards[i], b = G.guards[j]; if (a.down || b.down || a.f !== b.f) continue;
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
      if (d < 0.7 && d > 0.001) { const p = (0.7 - d) / 2; if (!a.isPlayer) G.collide(a, a.x - dx / d * p, a.z - dz / d * p, 'sec'); if (!b.isPlayer) G.collide(b, b.x + dx / d * p, b.z + dz / d * p, 'sec'); }
    }
    // flashlight glare on the operator
    o.glare = 0;
    for (const g of G.guards) if (!g.down && g.flash && g.f === o.f && !o.hidden) {
      const d = Math.hypot(g.x - o.x, g.z - o.z); if (d > 14) continue;
      const off = Math.abs(ang(yawTo(g.x, g.z, o.x, o.z) - g.yaw - (g.lookOff || 0)));
      const face = Math.abs(ang(yawTo(o.x, o.z, g.x, g.z) - o.yaw));
      if (off < 0.38 && face < 0.9 && los(o.f, g.x, g.z, o.x, o.z, false)) o.glare = Math.max(o.glare, (1 - off / 0.38) * (1 - d / 14) * (1 - face / 0.9));
    }
    // detection summary for the HUD
    o.maxDetect = 0;
    for (const g of G.guards) if (!g.down && g.detect > o.maxDetect) { o.maxDetect = g.detect; o.detectDir = yawTo(o.x, o.z, g.x, g.z); }
    // human guards (the security-mode player, or online players on the host): their own eyes
    for (const p of G.guards) {
      if (!p.isPlayer || p.down) continue;
      const me = p.remote ? p.name : 'You';
      const w = G.sight(p, o, o.crouch || o.inVent || o.peek, o.speed > 2.5, p.lookYaw) * (o.peek ? 0.6 : 1);
      if (w > 0) { p.detect = Math.min(1.2, p.detect + dt * (0.5 + 1.8 * w * w)); } else p.detect = Math.max(0, p.detect - dt * 0.4);
      if (p.detect >= 1 && w > 0 && (!o.lastSeen || G.time - o.lastSeen.t > 2)) {
        o.lastSeen = { x: o.x, z: o.z, f: o.f, t: G.time }; G.say(me, `Contact, ${zoneName(G.zoneAt(o.f, o.x, o.z))}!`, !!p.remote); G.sfx('spotted');
        G.guards.forEach(x => { if (!x.isPlayer && !x.down && x.state !== 'stunned') { x.state = 'investigate'; x.goal = { f: o.f, x: toCell(o.x), y: toCell(o.z) }; x.path = null; x.run = true; } });
      }
      if (p.detect >= 1 && w > 0) o.lastSeen = { x: o.x, z: o.z, f: o.f, t: G.time };
      // traps hurt human guards too
      for (const t of G.traps) if (t.armed <= 0 && t.f === p.f && Math.hypot(t.x - p.x, t.z - p.z) < 0.75) { t.dead = true; G.stats.trapped++; p.stun = 3; G.sfx('zap', t.x, t.z, t.f); G.say(me, 'Shock trap! I\'m hit!', !!p.remote); }
      G.traps = G.traps.filter(t => !t.dead);
      if (p.stun > 0) p.stun -= dt;
    }
    // idle radio chatter keeps the night alive
    G.chatT = (G.chatT ?? 20) - dt;
    if (G.chatT <= 0) {
      G.chatT = 22 + Math.random() * 20;
      const calm = G.guards.filter(g => !g.down && !g.isPlayer && (g.state === 'patrol' || g.state === 'search'));
      if (calm.length && !G.guards.some(g => g.state === 'chase')) {
        const g = pick(calm), zn = zoneName(G.zoneAt(g.f, g.x, g.z));
        const lines = [`${zn}, all clear.`, 'Anyone else hear that turbine whine?', `Sweeping ${zn}. Nothing yet.`, 'Water is loud tonight. Hard to hear anything down here.', 'Dispatch, any word on main power?', 'Keep your lights low. Stay sharp.', `Checking doors in ${zn}.`];
        if (G.zones.some(z => z.power !== 'on')) lines.push('Half this place is dark. Watch the corners.');
        if (G.guards.some(x => x.down)) lines.push('Nobody goes anywhere alone. Copy?');
        G.say(g.name, pick(lines), G.mode === 'operator');
      }
    }
    // generator warnings
    for (const w of [60, 30, 10]) if (!G['warn' + w] && G.genTime - G.time <= w) { G['warn' + w] = true; G.say('Dispatch', w === 10 ? 'Generator spinning up. Ten seconds.' : `Backup generator online in ${w} seconds.`, true); G.sfx('beep'); }
    if (G.genTime - G.time < 10 && !G.genOnline) for (const z of G.zones) if (Math.random() < dt * 0.8) z.flicker = 0.15;
    // generator
    if (!G.genOnline && G.time >= G.genTime) {
      G.genOnline = true; G.zones.forEach(z => { z.power = 'on'; z.flicker = 1.2; z.steam = 0; }); doors.forEach(d => { if (d.state === 'locked') d.state = 'open'; }); elevator.locked = false;
      G.sfx('generator'); G.say('Dispatch', 'Backup generator online. All systems restored.', true);
      G.end(G.mode === 'security', G.mode === 'security' ? 'The backup generator came online. The facility is secure.' : 'The backup generator came online before you finished the job.');
    }
    if (G.mode === 'operator' && G.guards.every(g => g.down)) G.end(true, 'Every guard is down. The facility is yours.');
    if (G.mode === 'security' && G.guards.every(g => g.down)) G.end(false, 'Your whole team is down.');
  };
  return G;
}

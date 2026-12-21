// The Operator's grid-control tablet (and Security's radio map). Drawn on a canvas so the same
// panel works as a screen overlay (touch / mouse / controller) and as a handheld panel in VR.
import { W, H, FLOORS, grid, doors, elevator, zoneId, zoneOf, zoneName, FLOOR_NAMES, breakers, speakers, mapDef, cameras } from './map.js';

export const COST = { cut: 12, kill: 8, lure: 18, steam: 28, lock: 16, elev: 12 };
const CW = 960, CH = 600, MX = 18, MY = 112, CS = 19;

export function createTablet(game) {
  const canvas = document.createElement('canvas'); canvas.width = CW; canvas.height = CH;
  const g = canvas.getContext('2d');
  const T = { canvas, floor: 0, zone: 0, buttons: [], focus: -1, open: false, dirty: true, msg: '', msgT: 0, version: 0, zoom: 1, cx: W / 2, cy: H / 2 };
  const VW = W * CS, VH = H * CS; // map viewport in canvas pixels
  // zoom and pan: the view shows a window of cells centred on (cx, cy)
  const view = () => { const z = T.zoom, hw = W / 2 / z, hh = H / 2 / z; T.cx = Math.max(hw, Math.min(W - hw, T.cx)); T.cy = Math.max(hh, Math.min(H - hh, T.cy)); return { z, ox: T.cx - hw, oy: T.cy - hh }; };
  T.toMap = (x, y) => { const v = view(); return [MX + (v.ox + (x - MX) / (CS * v.z)) * CS, MY + (v.oy + (y - MY) / (CS * v.z)) * CS]; };
  T.inMap = (x, y) => x >= MX && y >= MY && x < MX + VW && y < MY + VH;
  T.setZoom = (z, ax, ay) => { const old = T.zoom; z = Math.max(1, Math.min(4, z)); if (z === old) return; if (ax !== undefined) { const [mx, my] = T.toMap(ax, ay), cx = (mx - MX) / CS, cy = (my - MY) / CS; T.cx = cx + (T.cx - cx) * old / z; T.cy = cy + (T.cy - cy) * old / z; } else if (old === 1) { const me = game.mode === 'operator' ? game.op : game.player; if (me && me.f === T.floor) { T.cx = me.x / 2.5; T.cy = me.z / 2.5; } } T.zoom = z; view(); T.dirty = true; };
  T.pan = (dx, dy) => { T.cx += dx / (CS * T.zoom); T.cy += dy / (CS * T.zoom); view(); T.dirty = true; }; // dx, dy in canvas pixels of drag (map moves with the finger)

  function btn(id, x, y, w, h, label, opts = {}) { T.buttons.push({ id, x, y, w, h, label, ...opts }); }

  T.layout = () => {
    T.buttons = [];
    for (let f = 0; f < FLOORS; f++) btn('floor' + f, MX + f * 180, 64, 172, 38, 'L' + (f + 1) + ' ' + FLOOR_NAMES[f].toUpperCase(), { tab: true, on: f === T.floor });
    for (let q = 0; q < 4; q++) btn('zone' + q, MX + (q % 2) * (W / 2) * CS, MY + Math.floor(q / 2) * (H / 2) * CS, (W / 2) * CS, (H / 2) * CS, '', { zoneBtn: true, on: q === T.zone % 4 });
    const z = T.floor * 4 + (T.zone % 4); T.zone = z;
    const st = game.zones[z], px = 570, pw = 372;
    if (game.mode === 'operator') {
      const powerLbl = st.power === 'on' ? `CUT POWER  ⚡${COST.cut}` : st.power === 'emer' ? `KILL EMERGENCY  ⚡${COST.kill}` : 'RESTORE POWER';
      btn('power', px, 150, pw, 52, powerLbl, { warn: st.power !== 'dark', disabled: game.genOnline });
      btn('lure', px, 212, pw / 2 - 5, 52, `PA LURE ⚡${COST.lure}`, { disabled: game.cool.lure > 0 });
      btn('steam', px + pw / 2 + 5, 212, pw / 2 - 5, 52, `STEAM ⚡${COST.steam}`, { disabled: st.steam > 0 });
      const zd = doors.filter(d => zoneId(d.f, d.x, d.y) === z).slice(0, 5);
      zd.forEach((d, i) => btn('door' + doors.indexOf(d), px, 274 + i * 46, pw, 40,
        `DOOR ${doors.indexOf(d) + 1}: ${d.state === 'locked' ? 'UNLOCK' : d.state === 'breached' ? 'BREACHED' : 'LOCK  ⚡' + COST.lock}`, { disabled: d.state === 'breached', warn: d.state === 'locked' }));
      btn('elev', px, 510, pw / 2 - 5, 44, elevator.locked ? 'ELEVATOR: UNLOCK' : `LOCK ELEVATOR ⚡${COST.elev}`, { warn: elevator.locked });
      btn('close', px + pw / 2 + 5, 510, pw / 2 - 5, 44, 'CLOSE');
    } else {
      btn('close', px, 510, pw, 44, 'CLOSE MAP');
    }
    btn('zoomin', MX + VW - 46, MY + 6, 40, 40, '+', { overlay: true });
    btn('zoomout', MX + VW - 46, MY + 52, 40, 40, '−', { overlay: true, disabled: T.zoom <= 1 });
    if (T.focus >= T.buttons.length) T.focus = T.buttons.length - 1;
  };

  T.press = (b) => {
    if (!b || b.disabled) return;
    const id = b.id;
    if (id.startsWith('floor')) { T.floor = +id.slice(5); T.zone = T.floor * 4 + (T.zone % 4); }
    else if (id.startsWith('zone')) T.zone = T.floor * 4 + +id.slice(4);
    else if (id === 'zoomin') T.setZoom(T.zoom * 1.5);
    else if (id === 'zoomout') T.setZoom(T.zoom / 1.5);
    else if (id === 'close') game.toggleTablet(false);
    else { const r = game.opAction(id, T.zone); if (r) T.say(r); }
    game.sfx('ui'); T.dirty = true;
  };
  T.say = (m) => { T.msg = m; T.msgT = 3; T.dirty = true; };

  T.click = (x, y) => { // canvas coords
    T.layout();
    const ov = T.buttons.find(b => b.overlay && x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h);
    if (ov) { T.focus = T.buttons.indexOf(ov); T.press(ov); return; }
    if (T.inMap(x, y)) [x, y] = T.toMap(x, y); else if (x < MX + VW && y >= MY && y < MY + VH) return;
    // door cells on the map toggle directly
    const cx = Math.floor((x - MX) / CS), cy = Math.floor((y - MY) / CS);
    if (game.mode === 'operator' && cx >= 0 && cy >= 0 && cx < W && cy < H) {
      const di = doors.findIndex(d => d.f === T.floor && Math.abs(d.x - cx) <= 0 && Math.abs(d.y - cy) <= 0);
      if (di >= 0) { T.press({ id: 'door' + di }); return; }
    }
    const b = [...T.buttons].reverse().find(b => !b.overlay && x >= b.x && y >= b.y && x <= b.x + b.w && y <= b.y + b.h);
    if (b) { T.focus = T.buttons.indexOf(b); T.press(b); }
  };
  T.nav = (dx, dy) => {
    T.layout();
    if (T.focus < 0) { T.focus = T.buttons.findIndex(b => b.id === 'power' || b.id === 'close'); T.dirty = true; return; }
    const cur = T.buttons[T.focus], cx = cur.x + cur.w / 2, cy = cur.y + cur.h / 2;
    let best = -1, bd = 1e9;
    T.buttons.forEach((b, i) => {
      if (i === T.focus) return;
      const bx = b.x + b.w / 2 - cx, by = b.y + b.h / 2 - cy;
      const along = bx * dx + by * dy; if (along <= 4) return;
      const d = along + Math.abs(bx * dy - by * dx) * 2.2;
      if (d < bd) { bd = d; best = i; }
    });
    if (best >= 0) { T.focus = best; game.sfx('ui'); T.dirty = true; }
  };
  T.activate = () => { T.layout(); if (T.focus >= 0) T.press(T.buttons[T.focus]); };

  T.draw = () => {
    T.layout(); let mapDone = false;
    g.fillStyle = '#0c1014'; g.fillRect(0, 0, CW, CH);
    g.strokeStyle = '#2b3b44'; g.lineWidth = 4; g.strokeRect(2, 2, CW - 4, CH - 4);
    // header
    g.fillStyle = '#d8c24a'; g.font = '700 26px "Saira Condensed", Arial Narrow, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText(game.mode === 'operator' ? mapDef.short.toUpperCase() + ' · GRID CONTROL' : 'SECURITY · RADIO MAP', 20, 30);
    const tl = Math.max(0, game.genTime - game.time), mm = Math.floor(tl / 60), ss = Math.floor(tl % 60);
    g.textAlign = 'right'; g.fillStyle = tl < 30 ? '#ff5544' : '#e8eef2';
    g.fillText(`GENERATOR ${game.genOnline ? 'ONLINE' : mm + ':' + String(ss).padStart(2, '0')}`, CW - 20, 30);
    if (game.mode === 'operator') {
      g.fillStyle = '#1d262d'; g.fillRect(560, 18, 150, 22); g.fillStyle = '#4ad8ff'; g.fillRect(560, 18, 150 * game.energy / 100, 22);
      g.fillStyle = '#0c1014'; g.font = '700 16px "Saira Condensed", sans-serif'; g.textAlign = 'center'; g.fillText('⚡ ' + Math.floor(game.energy), 635, 30);
    }
    // buttons
    for (let i = 0; i < T.buttons.length; i++) {
      const b = T.buttons[i]; if (b.zoneBtn || b.overlay) continue;
      g.fillStyle = b.disabled ? '#1a1f24' : b.on ? '#d8c24a' : b.warn ? '#5a2320' : '#1f2b33';
      g.fillRect(b.x, b.y, b.w, b.h);
      if (i === T.focus) { g.strokeStyle = '#7ff0ff'; g.lineWidth = 4; g.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4); }
      g.fillStyle = b.disabled ? '#59636d' : b.on ? '#0c1014' : '#e8eef2';
      g.font = `700 ${b.tab ? 18 : 21}px "Saira Condensed", Arial Narrow, sans-serif`; g.textAlign = 'center';
      g.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 1);
    }
    // map (zoomed and panned inside its viewport)
    const vw = view();
    g.save(); g.beginPath(); g.rect(MX, MY, VW, VH); g.clip();
    g.translate(MX, MY); g.scale(vw.z, vw.z); g.translate(-MX - vw.ox * CS, -MY - vw.oy * CS);
    const f = T.floor;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ch = grid[f][y][x], z = zoneId(f, x, y), st = game.zones[z];
      let c;
      if (ch === '#') c = '#05070a';
      else if (ch === 'v') c = '#3a3220';
      else if (ch === 'T') c = '#6b5a18';
      else if (ch === 'c') c = '#2c3b2e';
      else c = st.power === 'on' ? '#46504f' : st.power === 'emer' ? '#4a1c18' : '#15191d';
      if (st.steam > 0 && ch !== '#') c = '#8a9196';
      g.fillStyle = c; g.fillRect(MX + x * CS, MY + y * CS, CS - 1, CS - 1);
      if (ch === 'L' && game.mode === 'operator') { g.strokeStyle = '#e0b030'; g.lineWidth = 2; const lx = MX + x * CS, ly = MY + y * CS; g.beginPath(); g.moveTo(lx + 6, ly + 3); g.lineTo(lx + 6, ly + CS - 4); g.moveTo(lx + CS - 7, ly + 3); g.lineTo(lx + CS - 7, ly + CS - 4); for (let k = 1; k < 4; k++) { g.moveTo(lx + 6, ly + k * CS / 4); g.lineTo(lx + CS - 7, ly + k * CS / 4); } g.stroke(); }
      if (ch === 'S' || ch === 'E') { g.fillStyle = ch === 'S' ? '#2fbf6a' : (elevator.locked ? '#ff4433' : '#3f8fdf'); g.fillRect(MX + x * CS + 4, MY + y * CS + 4, CS - 9, CS - 9); }
    }
    // selected zone outline
    const q = T.zone % 4;
    g.strokeStyle = '#d8c24a'; g.lineWidth = 3;
    g.strokeRect(MX + (q % 2) * (W / 2) * CS + 1, MY + Math.floor(q / 2) * (H / 2) * CS + 1, (W / 2) * CS - 3, (H / 2) * CS - 3);
    const fb = T.buttons.findIndex(b => b.zoneBtn && b.id === 'zone' + q);
    if (fb >= 0 && T.focus >= 0 && T.buttons[T.focus].zoneBtn) { const b = T.buttons[T.focus]; g.strokeStyle = '#7ff0ff'; g.strokeRect(b.x + 3, b.y + 3, b.w - 7, b.h - 7); }
    // doors
    doors.forEach((d, i) => {
      if (d.f !== f) return;
      g.fillStyle = d.state === 'locked' ? '#ff3b30' : d.state === 'breached' ? '#777' : '#3ddc84';
      g.fillRect(MX + d.x * CS + 2, MY + d.y * CS + 2, CS - 5, CS - 5);
      g.fillStyle = '#0c1014'; g.font = '700 11px sans-serif'; g.textAlign = 'center'; g.fillText(String(i + 1), MX + d.x * CS + CS / 2 - 1, MY + d.y * CS + CS / 2);
    });
    // speakers + breakers
    for (let qq = 0; qq < 4; qq++) {
      const sp = speakers[f * 4 + qq], br = breakers[f * 4 + qq];
      if (sp) { g.fillStyle = '#d8c24a'; g.beginPath(); g.arc(MX + (sp.x + 0.5) * CS, MY + (sp.y + 0.5) * CS, 4, 0, 7); g.fill(); }
      if (br) { g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.strokeRect(MX + br.x * CS + 5, MY + br.y * CS + 5, CS - 11, CS - 11); }
    }
    // cameras and their view cones
    cameras.forEach(c => {
      if (c.f !== f) return; const x = MX + c.x / 2.5 * CS, y = MY + c.z / 2.5 * CS, yw = c.yaw ?? c.yaw0, live = game.zones[c.zone].power === 'on';
      if (live) { g.fillStyle = c.track ? 'rgba(255,60,40,0.35)' : 'rgba(255,220,120,0.14)'; g.beginPath(); g.moveTo(x, y); const R = 14 / 2.5 * CS; for (let k = -4; k <= 4; k++) { const a = yw + k * 0.105; g.lineTo(x - Math.sin(a) * R, y - Math.cos(a) * R); } g.closePath(); g.fill(); }
      g.fillStyle = live ? '#ffffff' : '#555'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
    });
    // traps
    game.traps.forEach(t => { if (t.f !== f) return; g.strokeStyle = '#33ccff'; g.lineWidth = 2; const x = MX + t.x / 2.5 * CS, y = MY + t.z / 2.5 * CS; g.beginPath(); g.moveTo(x - 4, y - 4); g.lineTo(x + 4, y + 4); g.moveTo(x + 4, y - 4); g.lineTo(x - 4, y + 4); g.stroke(); });
    // actors
    const dot = (x, z, col, r = 6, ring) => { g.fillStyle = col; g.beginPath(); g.arc(MX + x / 2.5 * CS, MY + z / 2.5 * CS, r, 0, 7); g.fill(); if (ring) { g.strokeStyle = ring; g.lineWidth = 2; g.stroke(); } };
    if (game.mode === 'operator') {
      // cameras only see guards in powered zones
      game.guards.forEach(gd => {
        if (gd.f !== f) return;
        const z = zoneId(gd.f, Math.floor(gd.x / 2.5), Math.floor(gd.z / 2.5));
        if (gd.down) dot(gd.x, gd.z, '#555', 5);
        else if (game.zones[z].power === 'on' && game.zones[z].steam <= 0) { dot(gd.x, gd.z, gd.state === 'chase' ? '#ff3b30' : '#ffb020', 6, gd.remote ? '#4aa8ff' : '#000'); }
      });
      const p = game.op; if (p.f === f) { dot(p.x, p.z, '#5cff7a', 7, '#000'); const yw = p.yaw || 0, px = MX + p.x / 2.5 * CS, py = MY + p.z / 2.5 * CS; g.fillStyle = '#5cff7a'; g.beginPath(); g.moveTo(px - Math.sin(yw) * 13, py - Math.cos(yw) * 13); g.lineTo(px - Math.sin(yw + 2.5) * 7, py - Math.cos(yw + 2.5) * 7); g.lineTo(px - Math.sin(yw - 2.5) * 7, py - Math.cos(yw - 2.5) * 7); g.fill(); }
      g.restore(); mapDone = true;
      g.fillStyle = '#8b98a3'; g.font = '600 15px "Saira Condensed", sans-serif'; g.textAlign = 'left';
      g.fillText(game.guards.some(x => x.remote) ? 'Cameras show guards only in powered rooms. Blue ring: a human player.' : 'Cameras show guards only in powered rooms.', MX, 470 + 10);
    } else {
      game.guards.forEach((gd, i) => { if (gd.f === f) dot(gd.x, gd.z, gd.down ? '#555' : gd === game.player ? '#5cff7a' : '#4aa8ff', 6, '#000'); });
      if (game.op.lastSeen && game.op.lastSeen.f === f && game.time - game.op.lastSeen.t < 12) dot(game.op.lastSeen.x, game.op.lastSeen.z, '#ff3b30', 8, '#fff');
      g.restore(); mapDone = true;
      g.fillStyle = '#8b98a3'; g.font = '600 15px "Saira Condensed", sans-serif'; g.textAlign = 'left';
      g.fillText('Red ring: last radioed sighting of the intruder.', MX, 470 + 10);
    }
    if (!mapDone) g.restore();
    // zoom buttons and a minimap frame when zoomed
    for (const b of T.buttons) if (b.overlay) {
      g.fillStyle = b.disabled ? 'rgba(26,31,36,.75)' : 'rgba(31,43,51,.9)'; g.fillRect(b.x, b.y, b.w, b.h);
      if (T.buttons[T.focus] === b) { g.strokeStyle = '#7ff0ff'; g.lineWidth = 3; g.strokeRect(b.x - 2, b.y - 2, b.w + 4, b.h + 4); }
      g.fillStyle = b.disabled ? '#59636d' : '#e8eef2'; g.font = '700 30px sans-serif'; g.textAlign = 'center'; g.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 2);
    }
    if (T.zoom > 1) {
      const mw = 96, mh = mw * H / W, mx0 = MX + 6, my0 = MY + VH - mh - 6;
      g.fillStyle = 'rgba(8,12,16,.8)'; g.fillRect(mx0, my0, mw, mh); g.strokeStyle = '#3a4a54'; g.lineWidth = 1; g.strokeRect(mx0, my0, mw, mh);
      g.strokeStyle = '#d8c24a'; g.lineWidth = 2; g.strokeRect(mx0 + vw.ox / W * mw, my0 + vw.oy / H * mh, mw / vw.z, mh / vw.z);
      g.fillStyle = '#c7d0d6'; g.font = '600 14px sans-serif'; g.textAlign = 'right'; g.fillText(`${T.zoom.toFixed(1)}x`, MX + VW - 52, MY + 20);
    }
    // side info
    const z = T.zone, st = game.zones[z];
    g.textAlign = 'left'; g.fillStyle = '#e8eef2'; g.font = '700 22px "Saira Condensed", sans-serif';
    g.fillText(zoneName(z).toUpperCase(), 570, 122);
    g.fillStyle = st.power === 'on' ? '#3ddc84' : st.power === 'emer' ? '#ff8a3d' : '#ff3b30'; g.font = '600 17px "Saira Condensed", sans-serif';
    g.fillText(st.power === 'on' ? 'Main power' : st.power === 'emer' ? 'Emergency lights only' : 'Total blackout', 570, 140 + (game.mode === 'operator' ? 0 : 20));
    if (game.mode !== 'operator') {
      g.fillStyle = '#c7d0d6'; g.font = '600 18px "Saira Condensed", sans-serif';
      const lines = ['Reset a dark room at its breaker panel', '(white square). Hold ACT at the panel.', '', 'Locked blast doors: hold ACT to breach.', '', 'Spot the intruder with your flashlight,', 'then get close and press ACT to grab.'];
      lines.forEach((l, i) => g.fillText(l, 570, 190 + i * 26));
      game.guards.forEach((gd, i) => { g.fillStyle = gd.down ? '#666' : '#e8eef2'; g.fillText(`${gd === game.player ? 'YOU' : gd.name}: ${gd.down ? 'down' : gd.state}`, 570, 390 + i * 26); });
    }
    // footer
    g.fillStyle = '#8b98a3'; g.font = '600 16px "Saira Condensed", sans-serif'; g.textAlign = 'left';
    g.fillText('Green: open door · Red: locked · Yellow dot: PA speaker · Blue: elevator · Green square: stairs', MX, CH - 40);
    if (T.msgT > 0) { g.fillStyle = '#d8c24a'; g.font = '700 20px "Saira Condensed", sans-serif'; g.fillText(T.msg, MX, CH - 16); }
    T.dirty = false; T.version++;
  };
  return T;
}

// Kestrel Falls Hydro Station: three floors on one grid.
// Legend: # wall, . floor, D blast door, v crawl vent (Operator only), S stairwell, E elevator, T turbine, K shipping container,
// E elevator, T turbine, c crate, P PA speaker, B breaker panel, G guard spawn, O operator spawn
export const W = 28, H = 18, C = 2.5, FH = 4.2, WALL_H = 3.6, FLOORS = 3;

const MAPS = {
  dam: {
    id: 'dam', name: 'Kestrel Falls Hydro Station', short: 'Kestrel Falls dam',
    floors: ['Turbine Hall', 'Control Deck', 'Intake Gallery'],
    windows: [1, 2], porthole: false, leaks: [[4, 5], [17, 9], [24, 13], [9, 12]], ladders: [[24, 1], [2, 16]],
    style: { wall: 0xb9c2c8, band: 0x8796a3, floor: 0xffffff, ceil: 0x9aa0a6 },
    raw: [
[ // Level 1: Turbine Hall
'############################',
'#S...#..B...v....#....P....#',
'#....#......v....#.......B.#',
'#....D......#....D....c....#',
'##D###......#....###D###.###',
'#.........P..............c.#',
'#..cc....................c.#',
'#.....TT.....TT.....TT.....#',
'#.....TT.....TT.....TT.....#',
'#.......................O..#',
'#.P....................B...#',
'##D####vvv#####D######D#####',
'#......#.......#...........#',
'#..c...#...c...D.......cc..#',
'#..B...v.......#...P.......#',
'#......#.......#####vvv#####',
'#...c..D.....E.#..........S#',
'############################'],
[ // Level 2: Control Deck
'############################',
'#S...#.....P...#.....#.....#',
'#....D.........D.....D..B..#',
'#..B.#..cc.....#.....#.....#',
'###D##.........###v###.....#',
'#....#.........#.....###D###',
'#....v...###D###.....#.....#',
'#....#...#.....#..P..D.....#',
'#....#...#.....#.....#.c...#',
'##D###...D.....D.....###v###',
'#........#..B..#...........#',
'#..c.....#######...c...B...#',
'####D#####......v..........#',
'#.....#..........######D####',
'#..P..D..........#.........#',
'#.....#....c.....v...P.....#',
'#.....#......E...#........S#',
'############################'],
[ // Level 3: Intake Gallery
'############################',
'#S.....#...........#.......#',
'#......D...........D...B...#',
'#..B...#..GG..GG...#.......#',
'###D####...........###D#####',
'#.......####vv####.........#',
'#.c.....#........#....c....#',
'#...P...D........D.........#',
'#.......#....c...#....P....#',
'####D####........####D######',
'#..........B.......#.......#',
'#.c.......####.....v...B...#',
'#.........#..#.....#.......#',
'###vv######..###D######.####',
'#......#.......#...........#',
'#..P...D.......D....P...c..#',
'#......#.....E.#..........S#',
'############################'],
],
  },
  ship: {
    id: 'ship', name: 'MV Grey Heron, bulk cargo ship', short: 'MV Grey Heron',
    floors: ['Cargo Hold', 'Crew Deck', 'Bridge Deck'],
    windows: [1, 2], porthole: true, leaks: [[5, 8], [16, 6], [24, 10], [12, 14]], ladders: [[23, 1], [1, 15]],
    style: { wall: 0x7f9099, band: 0x6b3a2e, floor: 0xa8b8a0, ceil: 0x7d8790 },
    raw: [
[ // Deck 1: Cargo Hold
'############################',
'#S.....#..K.K.K.K..K.K...###',
'#......D.........P........##',
'#..B...#..K.K.K.K..K.K....##',
'###D####..................##',
'#.P.......KK.KK...KK.KK.B..#',
'#..........................#',
'#.....KK.KK.......KK.KK....#',
'#..........................#',
'#.O...KK.KK.......KK.KK....#',
'#..........................#',
'#.B.......KK.KK...KK.KK....#',
'#...................P......#',
'###D####..K.K.K.K..K.K....##',
'#...TT.#..............B...##',
'#..PTT.D..K.K.K.K..K.KS...##',
'#......#.....E...........###',
'############################'],
[ // Deck 2: Crew Deck
'############################',
'#S...#....#....#....#....###',
'#....#..P.#....#.P..#.B...##',
'#..B.#....#....#....#.....##',
'#....v....v....v....#.....##',
'##D###D####D####D####D######',
'#..........................#',
'#.....c.........c..........#',
'#..........................#',
'#..........................#',
'#.....c..........c.....c...#',
'###D##D####D####D####D######',
'#....#....#....#....#....###',
'#..P.v....v....v..P.#.....##',
'#....#....#....#....#.....##',
'#.B..#....#....#....#.S.B.##',
'#....#.......E.#....#....###',
'############################'],
[ // Deck 3: Bridge Deck
'############################',
'#S.........#......#......###',
'#..........D..P...D...B...##',
'#..c...B...#......#..G.G.G.#',
'#..........#####v##........#',
'#..P.......D...............#',
'####D#######..........######',
'#......#....c.........#.G..#',
'#......D..............D....#',
'#......#.........B....#....#',
'#......########D#######..P.#',
'#..P...v.....#.............#',
'#......#.....#.........#####',
'###D####.....D.....c...#...#',
'#.........B..#.........D...#',
'#..c.........#........S....#',
'#............E.#.......#...#',
'############################'],
],
  },
  rig: {
    id: 'rig', name: 'Blackwater offshore oil platform', short: 'Blackwater Platform',
    floors: ['Pump Deck', 'Living Quarters', 'Drill Floor'],
    windows: [1, 2], porthole: false, leaks: [[6, 7], [21, 7], [10, 15], [23, 12]], ladders: [[23, 1], [1, 11]],
    style: { wall: 0xb3ad96, band: 0x9c7d1a, floor: 0x9aa4a8, ceil: 0x8a9096 },
    raw: [
[ // Deck 1: Pump Deck
'############################',
'#S...#.....P....#.......B..#',
'#....D..........D..........#',
'#.B..#..TT..TT..#..TT..TT..#',
'#....#..TT..TT..#..TT..TT..#',
'##D###..........###D###....#',
'#..........c..........c....#',
'#..........................#',
'#......c.......c....P......#',
'#####D######v#######D#######',
'#.......#.......#..........#',
'#..B....v.......#....c.....#',
'#.......#.......D..........#',
'#.c.....#.......#..B.......#',
'###D#####...c...#####v######',
'#..P....D.......#.....P....#',
'#..O....#....E..#.........S#',
'############################'],
[ // Deck 2: Living Quarters
'############################',
'#S...#...#...#...#...#..B..#',
'#....D...D...D...D...D.....#',
'#.B..#.P.#...#...#.P.#.....#',
'##D########v###v#####D######',
'#..........................#',
'#...c............c.........#',
'#..........................#',
'######D#######D#######D#####',
'#......#...........#.......#',
'#..P...#....c......#...P...#',
'#......D...........D.......#',
'#..B...#......B....#.......#',
'#......#...........#.......#',
'###D#######vv#######D#######',
'#..........................#',
'#............E............S#',
'############################'],
[ // Deck 3: Drill Floor
'############################',
'#S.....#..........#.....B..#',
'#......D...P......D........#',
'#..B...#...TT.....#..G.G...#',
'#......#...TT.....#..G.G...#',
'####D###..........####D#####',
'#.......c.......c..........#',
'#.........................P#',
'#..........................#',
'#####D########D########D####',
'#.........#.......#........#',
'#..B......v...B...#...P....#',
'#.........#.......D........#',
'#...c.....#.......#....c...#',
'######D####vv######D########',
'#..P.......................#',
'#............E............S#',
'############################'],
    ],
  },
};
export const MAP_IDS = Object.keys(MAPS);
export let mapDef = MAPS.dam;

export const FLOOR_NAMES = [];
export const ZONE_SIDE = ['West', 'East', 'South-West', 'South-East'];

export const grid = [];
export const zoneOf = (x, y) => (x < W / 2 ? 0 : 1) + (y < H / 2 ? 0 : 2);
export const zoneId = (f, x, y) => f * 4 + zoneOf(x, y);
export const zoneName = z => {
  const f = Math.floor(z / 4), q = z % 4;
  return FLOOR_NAMES[f] + ' ' + ['North-West', 'North-East', 'South-West', 'South-East'][q];
};

export const doors = [];      // {f,x,y,axis,state:'open'|'locked'|'breached',t}
export const speakers = [];   // per zone {f,x,y}
export const breakers = [];   // per zone {f,x,y,wx,wy} (wx,wy = wall cell it hangs on)
export const stairs = [], elevators = [], guardSpawns = [], ladders = [];
export let operatorSpawn = null;
export const elevator = { locked: false, t: 0 };
// Lockers: tall cabinets against walls the Operator can hide in. Placed deterministically.
export const lockers = [];

export function loadMap(id) {
  mapDef = MAPS[id] || MAPS.dam;
  FLOOR_NAMES.length = 0; FLOOR_NAMES.push(...mapDef.floors);
  grid.length = 0; mapDef.raw.forEach(rows => grid.push(rows.map(r => r.split(''))));
  for (const a of [doors, speakers, breakers, stairs, elevators, guardSpawns, lockers]) a.length = 0;
  operatorSpawn = null; elevator.locked = false;
  ladders.length = 0;
  (mapDef.ladders || []).forEach(([x, y]) => { let wx = 0, wy = -1; for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) if (grid[0][y + dy][x + dx] === '#') { wx = dx; wy = dy; break; } for (let f = 0; f < FLOORS; f++) grid[f][y][x] = 'L'; ladders.push({ x, y, wx, wy }); });
  for (let f = 0; f < FLOORS; f++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ch = grid[f][y][x], z = zoneId(f, x, y);
    if (ch === 'D') {
      const wl = grid[f][y][x - 1] === '#' || grid[f][y][x + 1] === '#';
      doors.push({ f, x, y, axis: wl ? 'x' : 'z', state: 'open', t: 0, open: 1 });
    } else if (ch === 'P') { if (!speakers[z]) speakers[z] = { f, x, y }; grid[f][y][x] = '.'; }
    else if (ch === 'B') {
      let wx = x, wy = y;
      for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) if (grid[f][y + dy][x + dx] === '#') { wx = x + dx; wy = y + dy; break; }
      if (!breakers[z]) breakers[z] = { f, x, y, wx, wy };
      grid[f][y][x] = '.';
    }
    else if (ch === 'S') stairs.push({ f, x, y });
    else if (ch === 'E') elevators.push({ f, x, y });
    else if (ch === 'G') { guardSpawns.push({ f, x, y }); grid[f][y][x] = '.'; }
    else if (ch === 'O') { operatorSpawn = { f, x, y }; grid[f][y][x] = '.'; }
  }
  let seed = 1234; const r = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  for (let f = 0; f < FLOORS; f++) {
    const cand = [];
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      if (grid[f][y][x] !== '.') continue;
      if (speakers.some(s => s && s.f === f && s.x === x && s.y === y) || breakers.some(b => b && b.f === f && b.x === x && b.y === y)) continue;
      const near = [[0, -1], [0, 1], [-1, 0], [1, 0]].filter(([dx, dy]) => grid[f][y + dy][x + dx] === '#');
      const busy = [[0, -1], [0, 1], [-1, 0], [1, 0]].some(([dx, dy]) => 'DSEv'.includes(grid[f][y + dy][x + dx]));
      if (near.length === 1 && !busy) cand.push({ f, x, y, wx: x + near[0][0], wy: y + near[0][1] });
    }
    const picked = [];
    for (let i = 0; i < 400 && picked.length < 6 && cand.length; i++) {
      const c = cand[Math.floor(r() * cand.length)];
      if (picked.some(p => Math.abs(p.x - c.x) + Math.abs(p.y - c.y) < 7)) continue;
      picked.push(c);
    }
    picked.forEach(p => lockers.push({ ...p, occupied: false, open: 0 }));
  }
  // standing water: under each leak, plus a few patches per floor (more on the ship and rig)
  // CCTV: one camera per wing, high on a wall near a corner, looking out across the room
  cameras.length = 0;
  for (let f = 0; f < FLOORS; f++) for (let q = 0; q < 4; q++) {
    let best = null;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      if (zoneOf(x, y) !== q || grid[f][y][x] !== '.') continue;
      const walls = [[0, -1], [0, 1], [-1, 0], [1, 0]].filter(([dx, dy]) => grid[f][y + dy][x + dx] === '#');
      if (walls.length !== 2) continue; // an inside corner
      let open = 0; const ox = -(walls[0][0] + walls[1][0]), oy = -(walls[0][1] + walls[1][1]);
      for (let k = 1; k < 6; k++) { const ch = grid[f][y + oy * k] && grid[f][y + oy * k][x + ox * k]; if (ch === '.' || ch === 'c') open++; else break; }
      const sc = open + r() * 0.5; if (!best || sc > best.sc) best = { sc, f, x, y, ox, oy, wall: walls[0] };
    }
    if (best && best.sc >= 2) cameras.push({ f: best.f, x: (best.x + 0.5 - best.ox * 0.42) * C, z: (best.y + 0.5 - best.oy * 0.42) * C, yaw0: Math.atan2(-best.ox, -best.oy), ph: r() * 6, zone: f * 4 + q });
  }
  puddles.length = 0;
  (mapDef.leaks || []).forEach(([x, y]) => puddles.push({ f: 0, x: (x + 0.5) * C, z: (y + 0.5) * C, r: 1.0 + r() * 0.4, drip: true }));
  const extra = mapDef.id === 'dam' ? 3 : 4;
  for (let f = 0; f < FLOORS; f++) {
    for (let i = 0, n = 0; i < 300 && n < extra; i++) {
      const x = 1 + Math.floor(r() * (W - 2)), y = 1 + Math.floor(r() * (H - 2));
      if (grid[f][y][x] !== '.' || puddles.some(p => p.f === f && Math.hypot(p.x - (x + 0.5) * C, p.z - (y + 0.5) * C) < C * 4)) continue;
      puddles.push({ f, x: (x + 0.3 + r() * 0.4) * C, z: (y + 0.3 + r() * 0.4) * C, r: 0.6 + r() * 0.6 }); n++;
    }
  }
}
export const puddles = [], cameras = [];
export const puddleAt = (f, x, z) => puddles.find(p => p.f === f && Math.hypot(p.x - x, p.z - z) < p.r * 0.9);
let startMap = 'dam';
try { if (typeof location !== 'undefined' && ['#ship', '#rig'].includes(location.hash)) startMap = location.hash.slice(1); else if (typeof localStorage !== 'undefined' && MAPS[localStorage.getItem('uc-map')]) startMap = localStorage.getItem('uc-map'); } catch (e) { }
loadMap(startMap);

export const doorAt = (f, x, y) => doors.find(d => d.f === f && d.x === x && d.y === y);
export const cell = (f, x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? '#' : grid[f][y][x];

// who: 'op' (Operator: may crawl vents) or 'sec'
export function solid(f, x, y, who) {
  const ch = cell(f, x, y);
  if (ch === '#' || ch === 'T' || ch === 'c' || ch === 'K') return true;
  if (ch === 'v') return who !== 'op';
  if (ch === 'D') { const d = doorAt(f, x, y); return d.state === 'locked'; }
  return false;
}
// Blocks sight: walls, turbines, vents, closed doors. Crates block sight only to low targets.
export function opaque(f, x, y, low) {
  const ch = cell(f, x, y);
  if (ch === '#' || ch === 'T' || ch === 'v' || ch === 'K') return true;
  if (ch === 'c') return !!low;
  if (ch === 'D') return doorAt(f, x, y).state === 'locked';
  return false;
}
export const toCell = v => Math.floor(v / C);
export const cellCenter = i => (i + 0.5) * C;

// Grid ray march for line of sight (same floor).
export function los(f, x0, z0, x1, z1, low) {
  const dx = x1 - x0, dz = z1 - z0, dist = Math.hypot(dx, dz);
  const steps = Math.ceil(dist / (C * 0.25));
  const sx = toCell(x1), sz = toCell(z1);
  for (let i = 1; i < steps; i++) {
    const t = i / steps, cx = toCell(x0 + dx * t), cz = toCell(z0 + dz * t);
    if (cx === sx && cz === sz) break;
    if (opaque(f, cx, cz, low)) return false;
  }
  return true;
}

// A* over (f,x,y). Locked doors are passable at a cost for security (they breach them).
export function findPath(start, goal, who, opts = {}) {
  const key = (f, x, y) => (f * H + y) * W + x;
  const open = [], g = new Map(), came = new Map();
  const h = (f, x, y) => Math.abs(x - goal.x) + Math.abs(y - goal.y) + Math.abs(f - goal.f) * 6;
  const sk = key(start.f, start.x, start.y), gk = key(goal.f, goal.x, goal.y);
  g.set(sk, 0); open.push([h(start.f, start.x, start.y), start.f, start.x, start.y]);
  let iter = 0;
  while (open.length && iter++ < 6000) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
    const [, f, x, y] = open.splice(bi, 1)[0];
    const k = key(f, x, y);
    if (k === gk) {
      const path = []; let c = k;
      while (c !== undefined) { const x2 = c % W, y2 = Math.floor(c / W) % H, f2 = Math.floor(c / (W * H)); path.unshift({ f: f2, x: x2, y: y2 }); c = came.get(c); }
      return path;
    }
    const gc = g.get(k), here = cell(f, x, y), nb = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (dx && dy && (blocked(f, x + dx, y, who) || blocked(f, x, y + dy, who))) continue;
      if (blocked(f, nx, ny, who)) continue;
      let cost = dx && dy ? 1.42 : 1;
      const ch = cell(f, nx, ny);
      if (ch === 'D' && doorAt(f, nx, ny).state === 'locked') cost += 9;
      if (ch === 'v') cost += 1.5;
      if (opts.avoid) cost += opts.avoid(f, nx, ny);
      nb.push([f, nx, ny, cost]);
    }
    if (here === 'S') for (const df of [-1, 1]) if (f + df >= 0 && f + df < FLOORS) nb.push([f + df, x, y, 5]);
    if (here === 'L' && who === 'op') for (const df of [-1, 1]) if (f + df >= 0 && f + df < FLOORS) nb.push([f + df, x, y, 4]);
    if (here === 'E' && !elevator.locked) for (const df of [-1, 1, -2, 2]) if (f + df >= 0 && f + df < FLOORS) nb.push([f + df, x, y, 3 + Math.abs(df)]);
    for (const [nf, nx, ny, cost] of nb) {
      const nk = key(nf, nx, ny), ng = gc + cost;
      if (g.has(nk) && g.get(nk) <= ng) continue;
      g.set(nk, ng); came.set(nk, k); open.push([ng + h(nf, nx, ny), nf, nx, ny]);
    }
  }
  return null;
  function blocked(f, x, y, who) {
    const ch = cell(f, x, y);
    if (ch === 'D') return false; // locked doors handled via cost
    return solid(f, x, y, who);
  }
}

export function floorCells(f, who = 'sec') {
  const out = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ch = grid[f][y][x];
    if (ch === '.' ) out.push({ f, x, y });
  }
  return out;
}

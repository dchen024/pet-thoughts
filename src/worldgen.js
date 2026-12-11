// Deterministic home layouts, shared by the browser and the pet brain worker.
// Scale: 1 unit ≈ 1 metre. Walls are [x1, z1, x2, z2] segments; gaps are doorways.

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GRASS = 0x6cc04a;

export const LAYOUTS = {
  villa: {
    name: 'Modern Villa',
    theme: 'tropical', sky: 0x8fd0ff,
    outside(add, rand) { // the beach starts right past the back fence; palms hug the property
      add('sand', 0, 19, { w: 90, d: 13 });
      add('ocean', 0, 55, { w: 140, d: 60 });
      for (let i = 0; i < 8; i++) add('palm', (i % 2 ? 1 : -1) * (12.2 + rand() * 2.5), -8 + i * 2.6 + rand(), { s: 0.9 + rand() * 0.4, hue: rand() });
      for (let i = 0; i < 7; i++) add('palm', -18 + i * 6 + rand() * 2, 14.5 + rand() * 5, { s: 0.9 + rand() * 0.5, hue: rand() });
      for (let i = 0; i < 4; i++) add('palm', (i % 2 ? 1 : -1) * (15 + rand() * 3), -12 - rand() * 4, { s: 1 + rand() * 0.4, hue: rand() });
      add('hedge', -10.8, 7, { w: 0.9, d: 10 }); add('hedge', 10.8, 7, { w: 0.9, d: 10 }); add('hedge', 0, -8.8, { w: 21, d: 0.9 });
      for (const [x, z] of [[-10.8, 12.8], [10.8, 12.8], [-10.8, 2.4], [10.8, 2.4]]) add('lantern', x, z);
      for (let i = 0; i < 8; i++) add('rock', (rand() - 0.5) * 40, 22 + rand() * 2.5, { s: 0.3 + rand() * 0.5 });
      add('umbrella', -6, 18); add('umbrella', 7, 19.5);
      add('lounger', -7, 19.2, { w: 0.7, d: 1.8, face: 's' }); add('lounger', -5, 19.2, { w: 0.7, d: 1.8, face: 's' });
      add('river_boat', 18, 40);
    },
    half: 13, spawn: { x: 0.5, z: -5 }, ground: 0x5aa83c,
    rooms: [
      { name: 'open living space', x1: -10, x2: 4, z1: -8, z2: 2, floor: 0xe8e4dc },
      { name: 'master bedroom', x1: 4, x2: 10, z1: -8, z2: -2, floor: 0xc9c2b8 },
      { name: 'bathroom', x1: 4, x2: 10, z1: -2, z2: 2, floor: 0xf2f2f2, tiles: 0xdcdcdc },
      { outdoor: true, name: 'patio', x1: -10, x2: 10, z1: 2, z2: 5, floor: 0xb08d63 },
      { outdoor: true, name: 'pool garden', x1: -10, x2: 10, z1: 5, z2: 12, floor: GRASS },
    ],
    walls: [
      [-10, -8, 10, -8], [-10, -8, -10, 2], [10, -8, 10, 2],
      [-10, 2, -6, 2], [-2, 2, 10, 2],
      [4, -8, 4, -5], [4, -3.2, 4, 2],
      [4, -2, 6, -2], [7.8, -2, 10, -2],
    ],
    fence: [[-10, 12, 10, 12], [-10, 2, -10, 12], [10, 2, 10, 12]],
    items(add, bed) {
      add('counter', -6.2, -7.55, { w: 4.4, d: 0.7, solid: 'box' });
      add('fridge', -9.4, -7.45, { w: 0.9, d: 0.9, solid: 'box' });
      add('island', -6.2, -5.2, { w: 2.6, d: 0.9, solid: 'box' });
      add('table', -6.5, -1.8, { w: 2.2, d: 1.1, solid: 'box' });
      // feeding stations, one per species
      add('feeder', -9.5, -3.5, { species: 'dog' }); add('bowl', -9.5, -2.95, { color: 0x4fa3d9 });
      add('feeder', 4.6, -7.35, { species: 'cat' }); // back-left corner: faces the camera
      add('feeder', -6, 6.2, { species: 'bird', radius: 0.18, solid: 'circle' });
      add('feeder', -4.2, 9.5, { species: 'bee', radius: 0.18, solid: 'circle' });
      add('feeder', 8.2, 4.4, { species: 'bat', radius: 0.18, solid: 'circle' });
      add('rug', 0.5, -3, { w: 3.6, d: 2.6, color: 0x8d99ae });
      add('couch', 0.5, -0.9, { w: 3, d: 0.9, solid: 'box', color: 0xedede9 });
      add('coffee_table', 0.5, -2.8, { w: 1.3, d: 0.7, solid: 'box' });
      add('tv', 0.5, -7.6, { w: 2.4, d: 0.4, solid: 'box' });
      add('armchair', -1.9, -3, { w: 0.9, d: 0.9, solid: 'box', color: 0x2b2d42, face: 'e' });
      add('armchair', 2.9, -3, { w: 0.9, d: 0.9, solid: 'box', color: 0x2b2d42, face: 'w' });
      add('bookshelf', -2.9, -7.65, { w: 2, d: 0.5, solid: 'box' });
      add('plant', 3.4, 1.4, { radius: 0.3, solid: 'circle' });
      add('lamp', -1.1, -7.5, { radius: 0.25, solid: 'circle' });
      add('bed', 7, -6.6, { w: 2, d: 2.4, solid: 'box', color: 0xf8f8f8 });
      add('nightstand', 5.6, -7.6, { w: 0.6, d: 0.5, solid: 'box' });
      add('nightstand', 8.4, -7.6, { w: 0.6, d: 0.5, solid: 'box' });
      add('dresser', 9.6, -3.5, { w: 0.6, d: 1.6, solid: 'box' });
      add('rug', 7, -4.3, { w: 2.4, d: 1.4, color: 0xbfa98a });
      add('tub', 4.65, 0.4, { w: 1, d: 2.4, solid: 'box' }); // against the camera-facing wall so it's visible
      add('toilet', 8.6, -1.45, { radius: 0.35, solid: 'circle' });
      add('sink', 9.55, 0.6, { w: 0.6, d: 0.9, solid: 'box' });
      add('lounger', 1.3, 3.5, { w: 0.7, d: 1.8, solid: 'box', face: 's' });
      add('lounger', 2.7, 3.5, { w: 0.7, d: 1.8, solid: 'box', face: 's' });
      add('umbrella', 2, 3.2, { radius: 0.08, solid: 'circle' });
      add('coffee_table', 6, 3.5, { w: 1, d: 1, solid: 'box' });
      add('plant', -9.4, 2.6, { radius: 0.3, solid: 'circle' });
      add('plant', 9.4, 2.6, { radius: 0.3, solid: 'circle' });
      add('pool', 2, 8, { w: 8, d: 3.5, solid: 'box', swim: true }); // players swim; pets walk around it
      add('tree', -8, 10.5, { radius: 0.5, solid: 'circle' });
      add('tree', 8.5, 10.5, { radius: 0.5, solid: 'circle' });
      add('doghouse', 8.5, 6.2, { w: 1.4, d: 1.4, solid: 'box' });
      bed(-9.5, -4.5, 7, 11.5, 30);
    },
  },
  apartment: {
    name: 'NYC Apartment',
    theme: 'city', sky: 0xb8c7d9, groundY: -40, fenceKind: 'glass_rail',
    outside(add, rand) { // top floor of a 40 m Midtown highrise overlooking a stylized Manhattan
      // Map (1 unit ≈ 1 m, distances squeezed): north = -z, west = -x.
      //   Central Park right behind us · Hudson + New Jersey west · East River + Brooklyn Bridge + Brooklyn east
      //   Midtown grid + Empire State around us · harbour + Statue of Liberty south
      const G = -40;
      const lots = []; // claimed footprints, so buildings never overlap (overlaps flicker: z-fighting)
      const free = (x, z, w, d) => !lots.some((l) => Math.abs(l.x - x) < (l.w + w) / 2 + 0.5 && Math.abs(l.z - z) < (l.d + d) / 2 + 0.5);
      const claim = (x, z, w, d) => lots.push({ x, z, w, d });
      const COLORS = [0x9c4f3c, 0xb5654a, 0xc9b79c, 0x8d99ae, 0x7a4a3a, 0xe0d6c2, 0x6c757d];
      const tower = (x, z, w, d, hMin, hMax) => {
        if (!free(x, z, w, d)) return;
        // camera looks from +x/+z: anything on that side stays below our floor so it never hides the apartment
        const cameraSide = (x + z) / Math.SQRT2 > -2;
        const h = cameraSide ? Math.min(37, hMin + rand() * (hMax - hMin)) : hMin + rand() * (hMax - hMin);
        claim(x, z, w, d);
        add('building', x, z, { w, d, h, y: G, color: COLORS[Math.floor(rand() * COLORS.length)] });
        if (h > 12 && rand() < 0.45) add('water_tank', x + (rand() - 0.5) * (w - 2.5), z + (rand() - 0.5) * (d - 2.5), { y: G + h + 0.3 });
      };

      // our tower
      claim(0, 0.25, 16.4, 12.9);
      add('building', 0, 0.25, { w: 16.4, d: 12.9, h: -G - 0.06, y: G, color: 0xc9b79c, noCap: true });

      // a compact Manhattan: island x -36..36, Hudson west, East River east, harbour south
      add('river', -50, 0, { w: 26, d: 200, y: G }); add('river', 50, 0, { w: 26, d: 200, y: G });
      add('river', 0, 115, { w: 200, d: 90, y: G });

      // street grid
      for (const x of [-14, 14]) add('road', x, 0, { w: 6, d: 150, y: G });
      for (const z of [-17, 12, 40, -67]) add('road', 0, z, { w: 74, d: 6, y: G });
      add('sidewalk', 0, 9.6, { w: 22, d: 2.4, y: G }); add('sidewalk', 0, -13.6, { w: 22, d: 2.4, y: G });
      for (const x of [-6, 6]) add('streetlamp', x, 8.6, { y: G });
      [[-24, 11, 0xf7c600], [-6, 13, 0xf7c600], [22, 11, 0x2b2d42], [-14, 26, 0xf7c600, 'e'], [14, -40, 0xf7c600, 'e']]
        .forEach(([x, z, color, face]) => add('car', x, z, { color, face, y: G }));
      add('hydrant', -4, 9.2, { y: G }); add('subway', 8, 16.8, { y: G });

      // Central Park, right behind us
      claim(0, -42, 52, 44);
      add('park', 0, -42, { w: 52, d: 44, y: G, seed: 11 });

      // Empire State, just south-west
      claim(-26, 24, 12, 12); add('empire', -26, 24, { y: G });

      // a few blocks of midtown + downtown (two lots per block side)
      const blocksX = [[-36, -17], [-11, 11], [17, 36]], blocksZ = [[-13, 9], [15, 37], [43, 64]];
      for (const [x1, x2] of blocksX) for (const [z1, z2] of blocksZ) for (const fx of [0.27, 0.73]) for (const fz of [0.27, 0.73]) {
        tower(x1 + (x2 - x1) * fx, z1 + (z2 - z1) * fz, 8.5, 8.5, 12, 45);
      }
      for (let x = -24; x <= 24; x += 12) tower(x, -77, 10, 9, 30, 60); // skyline north of the park
      for (let z = -40; z <= 50; z += 22) { tower(-72, z, 10, 10, 6, 14); tower(72, z, 10, 10, 5, 11); } // NJ / Brooklyn

      // Brooklyn Bridge over the East River, Statue of Liberty in the harbour
      add('bridge', 50, 28, { w: 34, y: G });
      add('liberty', -24, 92, { y: G, s: 1.2 });
      add('river_boat', 20, 85, { y: G }); add('river_boat', -50, 30, { y: G, face: 'n' });
    },
    half: 9, spawn: { x: -3, z: 1.5 }, ground: 0x3a3f4a,
    rooms: [
      { name: 'kitchen', x1: -8, x2: -2, z1: -6, z2: -1, floor: 0xeeeae2, tiles: 0xd9d3c7 },
      { name: 'bathroom', x1: -2, x2: 3, z1: -6, z2: -1, floor: 0xd6eef2, tiles: 0xb9dde4 },
      { name: 'living room', x1: -8, x2: 3, z1: -1, z2: 4, floor: 0xb98352 },
      { name: 'bedroom', x1: 3, x2: 8, z1: -6, z2: 4, floor: 0xa7b6d9 },
      { outdoor: true, name: 'balcony', x1: -8, x2: 8, z1: 4, z2: 6.5, floor: 0xb5ada2, tiles: 0xa8a095 },
    ],
    walls: [
      [-8, -6, 8, -6], [-8, -6, -8, 4], [8, -6, 8, 4],
      [-8, 4, -4, 4], [-2.2, 4, 5, 4], [6.8, 4, 8, 4],
      [-2, -6, -2, -1], [-2, -1, 1.2, -1], [2.8, -1, 3, -1],
      [3, -6, 3, -3], [3, -1.2, 3, 4],
    ],
    fence: [[-8, 6.5, 8, 6.5], [-8, 4, -8, 6.5], [8, 4, 8, 6.5]],
    items(add, bed) {
      add('counter', -5, -5.55, { w: 5.5, d: 0.7, solid: 'box' });
      add('fridge', -7.45, -3.2, { w: 0.9, d: 0.9, solid: 'box' });
      add('island', -5, -1.6, { w: 3, d: 0.7, solid: 'box' });
      // feeding stations, one per species
      add('feeder', -3, -4.6, { species: 'dog' }); add('bowl', -2.45, -4.6, { color: 0x4fa3d9 });
      add('feeder', 3.6, -5.35, { species: 'cat' }); // back-left corner: faces the camera
      add('feeder', -6, 5.3, { species: 'bird', radius: 0.18, solid: 'circle' });
      add('feeder', 6, 5.3, { species: 'bee', radius: 0.18, solid: 'circle' });
      add('feeder', -7.4, 0.2, { species: 'bat', radius: 0.18, solid: 'circle' });
      add('tub', 0.5, -5.4, { w: 2.4, d: 1, solid: 'box' });
      add('toilet', 2.5, -3.2, { radius: 0.35, solid: 'circle' });
      add('sink', -1.6, -2.5, { w: 0.6, d: 0.9, solid: 'box' });
      add('rug', 0, 1.6, { w: 3, d: 2.2, color: 0x2a9d8f });
      add('couch', 0, 3.4, { w: 2.6, d: 0.9, solid: 'box', color: 0x8d6a9f });
      add('coffee_table', 0, 1.7, { w: 1.2, d: 0.6, solid: 'box' });
      add('tv', 0, -0.6, { w: 1.8, d: 0.4, solid: 'box' });
      add('table', -6, 1.8, { w: 1.4, d: 0.9, solid: 'box' });
      add('plant', 2.5, 3.5, { radius: 0.3, solid: 'circle' });
      add('lamp', -7.6, 3.6, { radius: 0.25, solid: 'circle' });
      add('bed', 5.5, -4.7, { w: 2, d: 2.4, solid: 'box', color: 0xf0f0f0 });
      add('nightstand', 7.4, -5.6, { w: 0.6, d: 0.5, solid: 'box' });
      add('dresser', 7.6, 0, { w: 0.6, d: 1.6, solid: 'box' });
      add('rug', 5.5, -1.5, { w: 2.4, d: 1.6, color: 0xe76f51 });
      add('plant', 3.5, 3.4, { radius: 0.3, solid: 'circle' });
      add('plant', -7.4, 5.1, { radius: 0.3, solid: 'circle' });
      add('plant', 7.4, 5.1, { radius: 0.3, solid: 'circle' });
      add('coffee_table', 3.5, 5.2, { w: 0.8, d: 0.8, solid: 'box' });
      bed(-7.5, 7.5, 5.9, 6.3, 32);
    },
  },

};

// Furniture with a front. Local "front" is +z; face says which world direction it points:
// n = -z, s = +z, e = +x, w = -x. Without an explicit face, the back goes to the nearest wall.
const ORIENTED = new Set(['couch', 'armchair', 'tv', 'bookshelf', 'fridge', 'bed', 'nightstand', 'dresser', 'desk', 'fireplace', 'sink', 'toilet', 'lounger', 'counter']);
function faceAwayFromWall(it, walls) {
  let best = { d: Infinity, face: 's' };
  for (const [x1, z1, x2, z2] of walls) {
    if (z1 === z2) { // horizontal wall
      if (it.x < Math.min(x1, x2) - 0.3 || it.x > Math.max(x1, x2) + 0.3) continue;
      const d = Math.abs(it.z - z1);
      if (d < best.d) best = { d, face: it.z > z1 ? 's' : 'n' };
    } else {
      if (it.z < Math.min(z1, z2) - 0.3 || it.z > Math.max(z1, z2) + 0.3) continue;
      const d = Math.abs(it.x - x1);
      if (d < best.d) best = { d, face: it.x > x1 ? 'e' : 'w' };
    }
  }
  return best.d < 3 ? best.face : 's'; // nothing close: default to facing the camera side
}

export const LAYOUT_IDS = Object.keys(LAYOUTS);

// ---------- shared day/night clock: one day every 2 minutes, synced to wall time so every client agrees ----------
export const DAY_MS = 120_000;
export const TIME_PRESETS = { sunrise: 0.262, morning: 0.36, afternoon: 0.6, sunset: 0.738, evening: 0.8, night: 0.93 };
export const WEATHERS = ['clear', 'cloudy', 'rain', 'storm', 'snow', 'fog'];
export function dayClock(now = Date.now()) {
  const t = (now % DAY_MS) / DAY_MS; // 0 = midnight, .25 sunrise, .5 noon, .75 sunset
  const elevation = Math.sin((t - 0.25) * Math.PI * 2);
  const mins = Math.floor(t * 24 * 60);
  const hh = String(Math.floor(mins / 60)).padStart(2, '0'), mm = String(mins % 60).padStart(2, '0');
  const phase = elevation > 0.25 ? 'day' : elevation > -0.1 ? (t < 0.5 ? 'dawn' : 'dusk') : 'night';
  return { t, elevation, phase, time: `${hh}:${mm}` };
}
export const DEFAULT_LAYOUT = 'villa';

export function generateWorld(layoutId = DEFAULT_LAYOUT, seed = 7) {
  const L = LAYOUTS[layoutId] || LAYOUTS[DEFAULT_LAYOUT];
  const rand = mulberry32(seed);
  const items = [];
  const add = (kind, x, z, opts = {}) => items.push({ kind, x, z, ...opts });
  const seg = (kind, [x1, z1, x2, z2], t) =>
    add(kind, (x1 + x2) / 2, (z1 + z2) / 2, { w: Math.abs(x2 - x1) + t, d: Math.abs(z2 - z1) + t, solid: 'box' });
  const flowerBed = (x1, x2, z1, z2, n) => {
    for (let i = 0; i < n; i++) add('flower', x1 + rand() * (x2 - x1), z1 + rand() * (z2 - z1), { hue: rand() });
  };
  L.walls.forEach((w) => seg('wall', w, 0.2));
  L.fence.forEach((w) => seg(L.fenceKind ?? 'fence', w, 0.12));
  L.items(add, flowerBed);
  const decor = [];
  L.outside?.((kind, x, z, opts = {}) => decor.push({ kind, x, z, ...opts }), rand);
  for (const it of items) if (ORIENTED.has(it.kind) && !it.face) it.face = faceAwayFromWall(it, [...L.walls, ...L.fence]);
  return { id: layoutId in LAYOUTS ? layoutId : DEFAULT_LAYOUT, ...L, items, decor };
}

export function roomAt(layout, x, z) {
  // later rooms in the list can sit inside earlier ones (e.g. a bathroom inside a loft), so check smallest first
  const hits = layout.rooms.filter((r) => x >= r.x1 && x <= r.x2 && z >= r.z1 && z <= r.z2);
  hits.sort((a, b) => (a.x2 - a.x1) * (a.z2 - a.z1) - (b.x2 - b.x1) * (b.z2 - b.z1));
  return hits[0]?.name ?? 'outside';
}

export const colliders = (items) => items.filter((p) => p.solid);

// ---------- collision (circles + axis-aligned boxes), shared by the browser and the pet worker ----------
export function resolveMove(x, z, cols, half, r = 0.4) {
  for (const c of cols) {
    if (c.solid === 'circle') {
      const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), min = c.radius + r;
      if (d < min && d > 1e-4) { x = c.x + (dx / d) * min; z = c.z + (dz / d) * min; }
    } else {
      const hw = c.w / 2, hd = c.d / 2;
      const cx = Math.max(c.x - hw, Math.min(c.x + hw, x)), cz = Math.max(c.z - hd, Math.min(c.z + hd, z));
      const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz);
      if (d >= r) continue;
      if (d > 1e-4) { x = cx + (dx / d) * r; z = cz + (dz / d) * r; }
      else { // center inside the box: push out along the shallowest axis
        const px = hw + r - Math.abs(x - c.x), pz = hd + r - Math.abs(z - c.z);
        if (px < pz) x += Math.sign(x - c.x || 1) * px; else z += Math.sign(z - c.z || 1) * pz;
      }
    }
  }
  const lim = half - 0.5;
  return { x: Math.max(-lim, Math.min(lim, x)), z: Math.max(-lim, Math.min(lim, z)) };
}

export function isBlocked(x, z, cols, r = 0.4) {
  for (const c of cols) {
    if (c.solid === 'circle') { if (Math.hypot(x - c.x, z - c.z) < c.radius + r) return true; continue; }
    const cx = Math.max(c.x - c.w / 2, Math.min(c.x + c.w / 2, x)), cz = Math.max(c.z - c.d / 2, Math.min(c.z + c.d / 2, z));
    if (Math.hypot(x - cx, z - cz) < r) return true;
  }
  return false;
}

// A free spot inside the house/yard, optionally within `radius` of (nx, nz). Used for pet wandering + spawning.
export function randomWalkable(layout, cols, { near, radius = 5, rand = Math.random } = {}) {
  for (let i = 0; i < 40; i++) {
    let x, z;
    if (near) { const a = rand() * Math.PI * 2, d = rand() * radius; x = near.x + Math.cos(a) * d; z = near.z + Math.sin(a) * d; }
    else { const r = layout.rooms[Math.floor(rand() * layout.rooms.length)]; x = r.x1 + 0.6 + rand() * (r.x2 - r.x1 - 1.2); z = r.z1 + 0.6 + rand() * (r.z2 - r.z1 - 1.2); }
    if (Math.abs(x) > layout.half - 0.6 || Math.abs(z) > layout.half - 0.6) continue;
    if (roomAt(layout, x, z) === 'outside') continue;
    if (!isBlocked(x, z, cols, 0.45)) return { x, z };
  }
  return { ...layout.spawn };
}

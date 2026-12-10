// Flood-fills each layout from spawn at player radius and reports unreachable rooms / blocked areas.
import { LAYOUT_IDS, generateWorld } from '../src/worldgen.js';
const R = 0.4, STEP = 0.2;
function blocked(x, z, cols) {
  for (const c of cols) {
    if (c.solid === 'circle') { if (Math.hypot(x - c.x, z - c.z) < c.radius + R) return true; }
    else {
      const cx = Math.max(c.x - c.w / 2, Math.min(c.x + c.w / 2, x)), cz = Math.max(c.z - c.d / 2, Math.min(c.z + c.d / 2, z));
      if (Math.hypot(x - cx, z - cz) < R) return true;
    }
  }
  return false;
}
let bad = 0;
for (const id of LAYOUT_IDS) {
  const L = generateWorld(id), cols = L.items.filter((i) => i.solid), lim = L.half - 0.5;
  const n = Math.ceil((2 * lim) / STEP) + 1, idx = (v) => Math.round((v + lim) / STEP), pos = (i) => -lim + i * STEP;
  const seen = new Uint8Array(n * n), q = [[idx(L.spawn.x), idx(L.spawn.z)]];
  if (blocked(L.spawn.x, L.spawn.z, cols)) { console.log(`${id}: SPAWN BLOCKED`); bad++; continue; }
  seen[q[0][0] * n + q[0][1]] = 1;
  while (q.length) {
    const [i, j] = q.pop();
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= n || b >= n || seen[a * n + b]) continue;
      seen[a * n + b] = 2;
      if (!blocked(pos(a), pos(b), cols)) { seen[a * n + b] = 1; q.push([a, b]); }
    }
  }
  const report = [];
  for (const r of L.rooms) {
    let free = 0, reach = 0;
    for (let x = r.x1 + 0.5; x < r.x2 - 0.4; x += STEP) for (let z = r.z1 + 0.5; z < r.z2 - 0.4; z += STEP) {
      if (blocked(x, z, cols)) continue;
      free++; if (seen[idx(x) * n + idx(z)] === 1) reach++;
    }
    const pct = free ? Math.round((100 * reach) / free) : 0;
    if (pct < 90) { report.push(`${r.name} ${pct}%`); bad++; }
  }
  // furniture poking into walls
  const walls = L.items.filter((i) => i.kind === 'wall');
  for (const f of cols) {
    if (f.kind === 'wall' || f.kind === 'fence' || f.kind === 'glass_rail') continue;
    const fw = f.solid === 'circle' ? f.radius * 2 : f.w, fd = f.solid === 'circle' ? f.radius * 2 : f.d;
    for (const w of walls) {
      const ox = Math.min(f.x + fw / 2, w.x + w.w / 2) - Math.max(f.x - fw / 2, w.x - w.w / 2);
      const oz = Math.min(f.z + fd / 2, w.z + w.d / 2) - Math.max(f.z - fd / 2, w.z - w.d / 2);
      if (ox > 0.01 && oz > 0.01) { report.push(`${f.kind}@(${f.x},${f.z}) overlaps wall`); bad++; break; }
    }
  }
  // doorways: gaps between collinear wall segments must be clear 0.7m either side
  const segs = L.walls.map(([x1, z1, x2, z2]) => (z1 === z2 ? { axis: 'z', at: z1, a: Math.min(x1, x2), b: Math.max(x1, x2) } : { axis: 'x', at: x1, a: Math.min(z1, z2), b: Math.max(z1, z2) }));
  for (const s1 of segs) for (const s2 of segs) {
    if (s1 === s2 || s1.axis !== s2.axis || s1.at !== s2.at || s2.a <= s1.b || s2.a - s1.b > 4) continue;
    if (segs.some((s3) => s3.axis === s1.axis && s3.at === s1.at && s3.a >= s1.b && s3.a < s2.a && s3 !== s2)) continue;
    const mid = (s1.b + s2.a) / 2;
    for (const off of [-0.7, 0, 0.7]) {
      const [x, z] = s1.axis === 'z' ? [mid, s1.at + off] : [s1.at + off, mid];
      if (Math.abs(x) < L.half - 0.5 && Math.abs(z) < L.half - 0.5 && blocked(x, z, cols)) { report.push(`door ${s1.axis}=${s1.at} @${mid.toFixed(1)} blocked`); bad++; break; }
    }
  }
  console.log(`${id.padEnd(10)} ${report.length ? 'PROBLEMS: ' + report.join(', ') : 'ok'}`);
}
process.exit(bad ? 1 : 0);

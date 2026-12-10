// Pets + messes on the client. The pet worker is the single authority for pet behaviour:
// it broadcasts positions (~5/s) and thoughts; clients just interpolate and render.
// Pet rows (name/species/owner) and messes come from the database with realtime updates.
import { Actor, buildMess } from './world.js';
import * as net from './net.js';

export const SPECIES_EMOJI = { dog: '🐶', cat: '🐱', bee: '🐝', bird: '🐦', bat: '🦇' };

export function createPets(world) {
  const pets = new Map(); // id -> { row, actor, lastNet }
  const messes = new Map(); // id -> { row, group }
  const owners = {}; // user id -> gamertag
  const listeners = new Set();
  const changed = () => listeners.forEach((fn) => fn());

  const label = (row) => `${SPECIES_EMOJI[row.species] ?? '🐾'} ${row.name}${row.owner_id && owners[row.owner_id] ? ` · ${owners[row.owner_id]}` : ''}`;

  async function fetchOwners(rows) {
    const missing = [...new Set(rows.map((r) => r.owner_id).filter((id) => id && !(id in owners)))];
    if (!missing.length) return;
    Object.assign(owners, await net.profilesById(missing));
  }

  function upsert(row) {
    let p = pets.get(row.id);
    if (p && row.species && p.row.species !== row.species) { p.actor.dispose(); pets.delete(row.id); p = null; }
    if (!p) {
      const actor = new Actor(world, { id: row.id, label: '', kind: 'pet', species: row.species });
      actor.place(row.x ?? 0, row.z ?? 0);
      p = { row: {}, actor, lastNet: 0 };
      pets.set(row.id, p);
    }
    p.row = { ...p.row, ...row };
    p.actor.setLabel(label(p.row));
    p.actor.setHunger(p.row.hunger ?? 0);
    // DB positions are only a fallback when the worker isn't broadcasting
    if (performance.now() - p.lastNet > 3000 && row.x != null) p.actor.target(row.x, row.z);
  }
  function remove(id) {
    const p = pets.get(id);
    if (p) { p.actor.dispose(); pets.delete(id); }
  }

  function addMess(row) {
    if (messes.has(row.id)) return;
    const group = buildMess(row.kind);
    group.position.set(row.x, 0, row.z);
    group.rotation.y = (row.id % 7) * 0.9;
    world.scene.add(group);
    messes.set(row.id, { row, group });
  }
  function removeMess(id) {
    const m = messes.get(id);
    if (m) { world.scene.remove(m.group); messes.delete(id); }
  }

  return {
    pets, messes, owners,
    onChange: (fn) => listeners.add(fn),
    async init() {
      const [rows, mess] = await Promise.all([net.loadPets(), net.loadMesses()]);
      await fetchOwners(rows);
      rows.forEach(upsert);
      mess.forEach(addMess);
      changed();
      net.onTable('pets', async (type, row, old) => {
        if (type === 'DELETE') remove(old.id);
        else { await fetchOwners([row]); upsert(row); }
        changed();
      });
      net.onTable('pet_messes', (type, row, old) => (type === 'DELETE' ? removeMess(old.id) : addMess(row)));
    },
    // from the pet worker: [{ id, x, z, r, a, h }]
    onPositions(list) {
      const now = performance.now();
      for (const s of list) {
        const p = pets.get(s.id);
        if (!p) continue;
        p.actor.target(s.x, s.z, s.r);
        p.lastNet = now;
        if (s.h != null && Math.round(s.h) !== Math.round(p.row.hunger ?? -1)) { p.row.hunger = s.h; p.actor.setHunger(s.h); }
        p.row.current_action = s.a;
      }
    },
    say(id, text, kind = 'thought') { pets.get(id)?.actor.say(text, kind, kind === 'thought' ? 6500 : 2500); },
    tick(dt) { for (const p of pets.values()) p.actor.interpolate(dt, 6); },
    // the nearest pet (to pet it) or mess (to clean it) within reach
    nearest(x, z) {
      // a mess you're standing at wins over a pet (pets tend to hang around their own poop)
      let mess = null, md = 1.2;
      for (const [id, m] of messes) {
        const d = Math.hypot(m.row.x - x, m.row.z - z);
        if (d < md) { md = d; mess = { type: 'mess', id, label: `clean up the ${m.row.kind === 'pee' ? 'pee 💦' : 'poop 💩'}` }; }
      }
      if (mess) return mess;
      let best = null, bd = 1.4;
      for (const [id, p] of pets) {
        const d = Math.hypot(p.actor.x - x, p.actor.z - z);
        if (d < bd) { bd = d; best = { type: 'pet', id, label: `pet ${p.row.name}` }; }
      }
      return best;
    },
    removeMess,
    label,
  };
}

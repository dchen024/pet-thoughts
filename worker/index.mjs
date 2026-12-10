// Pet worker: the single authority for pet behaviour. Runs on your Mac (or any always-on box).
//   node worker/index.mjs
// Random-event brain for now (no LLM): follow owner, wander, sit, visit others, get hungry → go to the bowl,
// think species-flavoured thoughts, and have the occasional accident. Broadcasts pet positions ~5/s on the
// "world" channel and persists state every ~2s. Uses the secret key (bypasses RLS) — never ship it to a browser.
import { createClient } from '@supabase/supabase-js';
import { generateWorld, resolveMove, randomWalkable, dayClock, TIME_PRESETS, DAY_MS } from '../src/worldgen.js';

process.loadEnvFile(new URL('./.env', import.meta.url));
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

const TICK_MS = 200, PERSIST_MS = 2000, HUNGER_PER_SEC = 0.4; // 0→70 "hungry" in ~3 minutes
const SPEED = { dog: 2.6, cat: 2.0, bee: 2.2, bird: 2.8, bat: 2.4 };
const FLIES = new Set(['bee', 'bird', 'bat']);
const rand = Math.random, pick = (a) => a[Math.floor(rand() * a.length)];

const THOUGHTS = {
  dog: ['Is that... a squirrel?', 'I love you SO much', 'Walk? WALK?!', 'Smells like pizza in here', "Who's a good dog? Me.", 'Ball. Ball. BALL.'],
  cat: ['I knocked something over. No regrets.', 'This sunbeam is mine.', 'Feed me, servant.', 'I shall ignore you now.', 'The couch is my scratching post.', 'Nap #7 of the day'],
  bee: ['Flowers! Where are the flowers?', 'Bzzz... busy busy', 'That plant smells ultraviolet', 'Pollen is life', 'Is that a flower or a lamp?'],
  bird: ['SHINY THING!', 'Wait, what was I doing?', 'Tweet tweet (I am famous)', 'Is that a crumb?', 'I could fly out that window...'],
  bat: ['Too bright. Way too bright.', 'Ping... ping...', 'Night is the right time', 'Upside down is better', 'Echo... echo...'],
};
const CONTEXT = {
  hungry: ['So hungry... 🍖', 'Is the bowl empty AGAIN?', 'Food. Now. Please.', 'My tummy is growling'],
  follow: ['Wait for me!', 'Where are we going?', "Right behind you!"],
  sit: ['Just gonna sit here', 'Comfy spot', '*yawns*'],
  night: ['Sleepy time 😴', 'Zzz...', 'Dark out. Cozy.'],
  fed: ['Yum!! 😋', 'Best meal ever', 'Nom nom nom'],
  petted: ['❤️ Pets!', 'More scratches please', 'You are my favourite'],
};

// ---------- world (layout/time from world_settings) ----------
let layout, cols, walls, feeders = {};
async function loadLayout() {
  const { data } = await sb.from('world_settings').select('layout, time_of_day').eq('id', 1).maybeSingle();
  const id = data?.layout ?? 'apartment';
  if (layout?.id !== id) {
    layout = generateWorld(id);
    cols = layout.items.filter((i) => i.solid);
    walls = cols.filter((i) => i.kind === 'wall' || i.kind === 'fence' || i.kind === 'glass_rail');
    feeders = Object.fromEntries(layout.items.filter((i) => i.kind === 'feeder').map((i) => [i.species, i])); // one per species
    console.log(`layout: ${layout.name}`);
    if (pets.size) await sb.from('pet_messes').delete().gte('id', 0); // new house, clean floors
    for (const p of pets.values()) Object.assign(p, randomWalkable(layout, cols)), (p.until = 0); // new house: re-place pets
  }
  timeOfDay = data?.time_of_day ?? 'live';
}
let timeOfDay = 'live';
const isNight = () => dayClock(timeOfDay in TIME_PRESETS ? TIME_PRESETS[timeOfDay] * DAY_MS : Date.now()).phase === 'night';

// ---------- state ----------
const pets = new Map(); // id -> sim state
const players = new Map(); // user id -> { x, z, at }
let online = new Set(), messCount = 0;

async function syncPets(full) {
  const { data, error } = await sb.from('pets').select('id, name, species, owner_id, x, z, hunger, mood');
  if (error) return console.error('load pets:', error.message);
  const seen = new Set();
  for (const row of data) {
    seen.add(row.id);
    let p = pets.get(row.id);
    if (!p) {
      p = { id: row.id, x: row.x, z: row.z, r: 0, action: 'sit', until: 0, hunger: row.hunger, mood: row.mood, nextThought: Date.now() + 2000 + rand() * 5000, stuck: 0, saved: {} };
      pets.set(row.id, p);
      console.log(`+ ${row.species} ${row.name}`);
    }
    Object.assign(p, { name: row.name, species: row.species, owner: row.owner_id });
    if (full) p.hunger = row.hunger; // after feeding, the database knows best
  }
  for (const id of pets.keys()) if (!seen.has(id)) { pets.delete(id); console.log(`- pet ${id.slice(0, 8)}`); }
}

// ---------- realtime ----------
const ch = sb.channel('world', { config: { broadcast: { self: false } } });
ch.on('presence', { event: 'sync' }, () => { online = new Set(Object.keys(ch.presenceState())); });
ch.on('broadcast', { event: 'move' }, ({ payload: m }) => players.set(m.id, { x: m.x, z: m.z, at: Date.now() }));
ch.on('broadcast', { event: 'feed' }, async ({ payload }) => {
  await syncPets(true);
  for (const p of pets.values()) if (p.hunger < 5 && (!payload?.species || p.species === payload.species)) { p.mood = 'happy'; p.action = 'sit'; p.until = 0; think(p, pick(CONTEXT.fed)); }
});
ch.on('broadcast', { event: 'react' }, ({ payload }) => {
  const p = pets.get(payload.id);
  if (!p) return;
  p.mood = 'happy';
  if (rand() < 0.6) think(p, pick(CONTEXT.petted));
});
sb.channel('worker-settings').on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'world_settings' }, loadLayout).subscribe();

function think(p, text) {
  ch.send({ type: 'broadcast', event: 'thought', payload: { id: p.id, text } });
  sb.from('pet_thoughts').insert({ pet_id: p.id, thought: text }).then(({ error }) => error && console.error('thought:', error.message));
  p.nextThought = Date.now() + 9000 + rand() * 8000;
}

// ---------- brain: random events ----------
function decide(p, now) {
  const ownerHere = p.owner && online.has(p.owner) && players.has(p.owner);
  const r = rand();
  p.target = null; p.targetId = null;
  const feeder = feeders[p.species];
  if (p.hunger > 70 && feeder && r < 0.75) { // off to its own feeding station: flyers hover at it, walkers stand beside it
    p.action = 'eat'; p.target = FLIES.has(p.species) ? { x: feeder.x + 0.35, z: feeder.z + 0.35 } : { x: feeder.x, z: feeder.z + 0.55 }; p.until = now + 15000;
  } else if (ownerHere && r < 0.65) {
    p.action = 'follow_owner'; p.until = now + 8000 + rand() * 7000;
  } else if (r < 0.75) {
    p.action = 'wander'; p.target = randomWalkable(layout, cols, { near: p, radius: 5 }); p.until = now + 6000 + rand() * 5000;
  } else if (r < 0.88) {
    p.action = 'sit'; p.until = now + 3000 + rand() * 5000;
  } else {
    const others = [...[...pets.values()].filter((o) => o !== p).map((o) => ({ id: o.id, x: o.x, z: o.z })),
      ...[...players].filter(([id]) => online.has(id)).map(([id, q]) => ({ id, x: q.x, z: q.z }))];
    const near = others.filter((o) => Math.hypot(o.x - p.x, o.z - p.z) < 8);
    if (near.length) { p.action = 'approach'; p.targetId = pick(near).id; p.until = now + 7000; }
    else { p.action = 'wander'; p.target = randomWalkable(layout, cols, { near: p, radius: 5 }); p.until = now + 7000; }
  }
}

function step(p, dt, now) {
  if (now > p.until) decide(p, now);
  let goal = p.target, stopAt = 0.15;
  if (p.action === 'follow_owner') {
    const o = players.get(p.owner);
    if (!o || !online.has(p.owner)) { p.until = 0; return; }
    const idx = [...pets.keys()].indexOf(p.id);
    goal = { x: o.x + Math.cos(idx * 2.1) * 1.1, z: o.z + Math.sin(idx * 2.1) * 1.1 }; stopAt = 0.4;
  } else if (p.action === 'approach') {
    const o = pets.get(p.targetId) ?? players.get(p.targetId);
    if (!o) { p.until = 0; return; }
    goal = { x: o.x, z: o.z }; stopAt = 1.1;
  }
  p.moving = false;
  if (goal && p.action !== 'sit') {
    const dx = goal.x - p.x, dz = goal.z - p.z, d = Math.hypot(dx, dz);
    if (d > stopAt) {
      const sp = (SPEED[p.species] ?? 2.2) * (p.action === 'follow_owner' && d > 3 ? 1.6 : 1);
      const k = Math.min(1, (sp * dt) / d);
      const next = resolveMove(p.x + dx * k, p.z + dz * k, FLIES.has(p.species) ? walls : cols, layout.half, 0.3);
      const moved = Math.hypot(next.x - p.x, next.z - p.z);
      p.r = Math.atan2(dx, dz);
      p.x = next.x; p.z = next.z; p.moving = true;
      p.stuck = moved < sp * dt * 0.25 ? p.stuck + dt : 0;
      if (p.stuck > 1.2) { p.stuck = 0; p.action = 'wander'; p.target = randomWalkable(layout, cols, { near: p, radius: 4 }); p.until = now + 5000; }
    } else if (p.action === 'wander' || p.action === 'eat') {
      if (p.action === 'eat' && p.hunger > 70 && now > p.nextThought - 6000) think(p, pick(CONTEXT.hungry));
      if (p.action === 'wander') { p.action = 'sit'; p.until = now + 2000 + rand() * 3000; }
    }
  }

  p.hunger = Math.min(100, p.hunger + HUNGER_PER_SEC * dt);
  p.mood = p.hunger > 70 ? 'hungry' : p.mood === 'happy' && rand() < 0.002 ? 'content' : p.mood;

  // accidents: roughly one per pet every ~2 minutes, capped so the floor doesn't drown (bees don't)
  if (p.species !== 'bee' && rand() < dt / 120 && messCount < 10) {
    const kind = rand() < 0.6 ? 'pee' : 'poop';
    messCount++;
    sb.from('pet_messes').insert({ pet_id: p.id, kind, x: p.x - Math.sin(p.r) * 0.5, z: p.z - Math.cos(p.r) * 0.5 })
      .then(({ error }) => { if (error) { messCount--; console.error('mess:', error.message); } });
    think(p, kind === 'pee' ? 'Oops... 💦' : 'Oops... 💩');
  }

  if (now > p.nextThought) {
    const ctx = p.hunger > 70 ? CONTEXT.hungry : isNight() && rand() < 0.4 ? CONTEXT.night
      : p.action === 'follow_owner' && rand() < 0.4 ? CONTEXT.follow : p.action === 'sit' && rand() < 0.3 ? CONTEXT.sit : THOUGHTS[p.species] ?? THOUGHTS.dog;
    think(p, pick(ctx));
  }
}

async function persist() {
  for (const p of pets.values()) {
    const row = { x: +p.x.toFixed(2), z: +p.z.toFixed(2), hunger: Math.round(p.hunger), mood: p.mood, current_action: p.action, target_id: null };
    if (Object.keys(row).every((k) => row[k] === p.saved[k])) continue;
    p.saved = row;
    const { error } = await sb.from('pets').update(row).eq('id', p.id);
    if (error) console.error('persist:', error.message);
  }
  const { count } = await sb.from('pet_messes').select('id', { count: 'exact', head: true });
  if (count != null) messCount = count;
}

// ---------- go ----------
await loadLayout();
await syncPets(true);
await new Promise((resolve) => ch.subscribe((s) => s === 'SUBSCRIBED' && resolve()));
// seed owner positions from the database so pets can find owners who haven't moved yet
const { data: pos } = await sb.from('positions').select('user_id, x, z');
for (const q of pos ?? []) players.set(q.user_id, { x: q.x, z: q.z, at: 0 });
console.log(`pet worker running: ${pets.size} pets`);

let last = Date.now();
setInterval(() => {
  const now = Date.now(), dt = Math.min(0.5, (now - last) / 1000);
  last = now;
  for (const p of pets.values()) step(p, dt, now);
  if (pets.size) ch.send({ type: 'broadcast', event: 'pets', payload: [...pets.values()].map((p) => ({ id: p.id, x: +p.x.toFixed(2), z: +p.z.toFixed(2), r: +p.r.toFixed(2), a: p.action, h: Math.round(p.hunger) })) });
}, TICK_MS);
setInterval(persist, PERSIST_MS);
setInterval(() => syncPets(false), 3000);

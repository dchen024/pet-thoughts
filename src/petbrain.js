// The pet brain: the single authority for pet behaviour. Pure JS so it runs in two places:
//   • Supabase Edge Function `pet-brain` (primary): pg_cron starts it every minute, each run drives the pets ~57s
//   • worker/index.mjs on any machine (optional backup)
// A lease row in the database makes sure only one brain runs at a time.
// Random-event brain (no LLM): follow owner, wander, sit, visit others, get hungry → go to its own feeding station,
// think species-flavoured thoughts, have the occasional accident. Broadcasts pet positions ~5/s on the "world"
// channel and persists state every ~2s. Needs a service-role/secret client (bypasses RLS) — never in a browser.
import { generateWorld, resolveMove, randomWalkable, dayClock, TIME_PRESETS, DAY_MS } from './worldgen.js';

const TICK_MS = 200, PERSIST_MS = 2000, HUNGER_PER_SEC = 0.4; // 0→70 "hungry" in ~3 minutes while people play
const IDLE_HUNGER_PER_MIN = 2; // nobody online: pets get hungry slowly
const SPEED = { dog: 2.6, cat: 2.0, bee: 2.2, bird: 2.8, bat: 2.4 };
const FLIES = new Set(['bee', 'bird', 'bat']);
const rand = Math.random, pick = (a) => a[Math.floor(rand() * a.length)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const THOUGHTS = {
  dog: ['Is that... a squirrel?', 'I love you SO much', 'Walk? WALK?!', 'Smells like pizza in here', "Who's a good dog? Me.", 'Ball. Ball. BALL.'],
  cat: ['I knocked something over. No regrets.', 'This sunbeam is mine.', 'Feed me, servant.', 'I shall ignore you now.', 'The couch is my scratching post.', 'Nap #7 of the day'],
  bee: ['Flowers! Where are the flowers?', 'Bzzz... busy busy', 'That plant smells ultraviolet', 'Pollen is life', 'Is that a flower or a lamp?'],
  bird: ['SHINY THING!', 'Wait, what was I doing?', 'Tweet tweet (I am famous)', 'Is that a crumb?', 'I could fly out that window...'],
  bat: ['Too bright. Way too bright.', 'Ping... ping...', 'Night is the right time', 'Upside down is better', 'Echo... echo...'],
};
const CONTEXT = {
  hungry: ['So hungry... 🍖', 'Is the bowl empty AGAIN?', 'Food. Now. Please.', 'My tummy is growling'],
  follow: ['Wait for me!', 'Where are we going?', 'Right behind you!'],
  sit: ['Just gonna sit here', 'Comfy spot', '*yawns*'],
  night: ['Sleepy time 😴', 'Zzz...', 'Dark out. Cozy.'],
  fed: ['Yum!! 😋', 'Best meal ever', 'Nom nom nom'],
  petted: ['❤️ Pets!', 'More scratches please', 'You are my favourite'],
  swim: ['Is that... a giant water bowl?', 'Humans swimming?! Weird.'],
};

// Runs the brain for up to runMs. Returns a short status string.
export async function runBrain({ sb, runMs = 57_000, holder = `brain-${Math.random().toString(36).slice(2, 8)}`, log = console.log }) {
  // ---------- lease: one brain at a time (wait a few seconds for the previous run to hand over) ----------
  const lease = async (secs) => (await sb.rpc('acquire_brain_lease', { p_holder: holder, p_seconds: secs })).data === true;
  let active = false; // false while warming up next to a still-running previous brain

  const timers = [];
  const channels = [];
  try {
    // ---------- world ----------
    let layout, cols, walls, feeders = {}, timeOfDay = 'live';
    const pets = new Map(), players = new Map();
    let presence = new Set(), heartbeats = new Set(), messCount = 0;
    // who's here: realtime presence, plus anyone whose game heartbeated in the last 90s, plus anyone moving.
    // (presence alone proved unreliable from the Edge runtime, so the database heartbeat is the backstop)
    const online = {
      has: (id) => presence.has(id) || heartbeats.has(id) || (players.get(id)?.at ?? 0) > Date.now() - 5000,
      get size() { return new Set([...presence, ...heartbeats, ...[...players].filter(([, q]) => q.at > Date.now() - 5000).map(([id]) => id)]).size; },
    };
    async function refreshHeartbeats() {
      const since = new Date(Date.now() - 90_000).toISOString();
      const { data } = await sb.from('profiles').select('id').gt('last_seen', since);
      heartbeats = new Set((data ?? []).map((r) => r.id));
    }

    async function loadLayout() {
      const { data } = await sb.from('world_settings').select('layout, time_of_day').eq('id', 1).maybeSingle();
      const id = data?.layout ?? 'villa';
      timeOfDay = data?.time_of_day ?? 'live';
      if (layout?.id === id) return;
      const first = !layout;
      layout = generateWorld(id);
      cols = layout.items.filter((i) => i.solid);
      walls = cols.filter((i) => i.kind === 'wall' || i.kind === 'fence' || i.kind === 'glass_rail');
      feeders = Object.fromEntries(layout.items.filter((i) => i.kind === 'feeder').map((i) => [i.species, i]));
      if (!first) { // the admin switched houses mid-run: clean floors, re-place pets
        await sb.from('pet_messes').delete().gte('id', 0);
        for (const p of pets.values()) { Object.assign(p, randomWalkable(layout, cols)); p.until = 0; }
      }
      log(`layout: ${layout.name}`);
    }
    const isNight = () => dayClock(timeOfDay in TIME_PRESETS ? TIME_PRESETS[timeOfDay] * DAY_MS : Date.now()).phase === 'night';

    async function syncPets(full, positions = false) {
      const { data, error } = await sb.from('pets').select('id, name, species, owner_id, x, z, hunger, mood, current_action, updated_at');
      if (error) return log(`load pets: ${error.message}`);
      const seen = new Set();
      for (const row of data) {
        seen.add(row.id);
        let p = pets.get(row.id);
        if (!p) {
          // a pet stored outside the walkable home (old layout, bad spawn) gets a fresh spot
          const ok = layout && Math.abs(row.x) < layout.half && Math.abs(row.z) < layout.half;
          p = { id: row.id, x: row.x, z: row.z, r: 0, action: 'sit', until: 0, hunger: row.hunger, mood: row.mood, nextThought: Date.now() + 1500 + rand() * 5000, stuck: 0, saved: {}, updatedAt: row.updated_at };
          if (!ok) Object.assign(p, randomWalkable(layout, cols));
          pets.set(row.id, p);
        }
        Object.assign(p, { name: row.name, species: row.species, owner: row.owner_id });
        if (full) p.hunger = row.hunger; // after feeding, the database knows best
        if (positions && Math.abs(row.x) < layout.half && Math.abs(row.z) < layout.half) { p.x = row.x; p.z = row.z; p.saved = {}; }
      }
      for (const id of pets.keys()) if (!seen.has(id)) pets.delete(id);
    }

    await loadLayout();
    await syncPets(true);

    // ---------- realtime ----------
    const ch = sb.channel('world', { config: { broadcast: { self: false } } });
    channels.push(ch);
    ch.on('presence', { event: 'sync' }, () => { presence = new Set(Object.keys(ch.presenceState())); });
    ch.on('broadcast', { event: 'move' }, ({ payload: m }) => players.set(m.id, { x: m.x, z: m.z, swim: m.pose === 'swim', at: Date.now() }));
    ch.on('broadcast', { event: 'feed' }, async ({ payload }) => {
      if (!active) return;
      await syncPets(true);
      for (const p of pets.values()) if (p.hunger < 5 && (!payload?.species || p.species === payload.species)) { p.mood = 'happy'; p.action = 'sit'; p.until = 0; think(p, pick(CONTEXT.fed)); }
    });
    ch.on('broadcast', { event: 'react' }, ({ payload }) => {
      if (!active) return;
      const p = pets.get(payload.id);
      if (!p) return;
      p.mood = 'happy';
      if (rand() < 0.6) think(p, pick(CONTEXT.petted));
    });
    const settings = sb.channel(`brain-settings-${holder}`).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'world_settings' }, loadLayout).subscribe();
    channels.push(settings);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('realtime subscribe timeout')), 10_000);
      ch.subscribe((s) => { if (s === 'SUBSCRIBED') { clearTimeout(t); resolve(); } });
    });
    await sleep(1500); // let presence sync so we know who's around
    await refreshHeartbeats();

    // warmed up: now take over from the previous brain (it holds the lease until ~4s past the minute)
    let got = false;
    for (let i = 0; i < 40 && !(got = await lease(20)); i++) await sleep(500); // up to 20s for the handover
    if (!got) return 'another brain is running';
    active = true;
    const { data: run } = await sb.from('brain_runs').insert({ holder, online: online.size, status: 'running' }).select('id').single();
    const beat = (extra = {}) => run && sb.from('brain_runs').update({ last_beat: new Date().toISOString(), ticks, online: online.size, ...extra }).eq('id', run.id);
    let ticks = 0;
    await syncPets(true, true); // the previous brain persisted on exit: continue from exactly where it left off

    // ---------- nobody here: wait for someone to join (pets wake up right away), else just get a little hungry ----------
    const end = Date.now() + runMs;
    while (online.size === 0 && Date.now() < end - 2000) { await lease(20); await sleep(2000); await refreshHeartbeats(); }
    if (online.size === 0) {
      await beat({ status: 'idle: nobody online' });
      for (const p of pets.values()) {
        const hunger = Math.min(100, Math.round(p.hunger + IDLE_HUNGER_PER_MIN));
        if (hunger !== p.hunger) await sb.from('pets').update({ hunger, mood: hunger > 70 ? 'hungry' : p.mood, current_action: 'sit' }).eq('id', p.id);
      }
      return `idle: nobody online (${pets.size} pets)`;
    }

    const { data: pos } = await sb.from('positions').select('user_id, x, z');
    for (const q of pos ?? []) if (!players.has(q.user_id)) players.set(q.user_id, { x: q.x, z: q.z, at: 0 });

    function think(p, text) {
      ch.send({ type: 'broadcast', event: 'thought', payload: { id: p.id, text } });
      sb.from('pet_thoughts').insert({ pet_id: p.id, thought: text }).then(({ error }) => error && log(`thought: ${error.message}`));
      p.nextThought = Date.now() + 9000 + rand() * 8000;
    }

    function decide(p, now) {
      const ownerHere = p.owner && online.has(p.owner) && players.has(p.owner);
      const r = rand();
      p.target = null; p.targetId = null;
      const feeder = feeders[p.species];
      if (p.hunger > 70 && feeder && r < 0.75) { // its own feeding station: flyers hover at it, walkers stand beside it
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
        if (o.swim && !FLIES.has(p.species) && rand() < 0.01) think(p, pick(CONTEXT.swim));
        const idx = [...pets.keys()].indexOf(p.id);
        goal = { x: o.x + Math.cos(idx * 2.1) * 1.1, z: o.z + Math.sin(idx * 2.1) * 1.1 }; stopAt = 0.4;
      } else if (p.action === 'approach') {
        const o = pets.get(p.targetId) ?? players.get(p.targetId);
        if (!o) { p.until = 0; return; }
        goal = { x: o.x, z: o.z }; stopAt = 1.1;
      }
      if (goal && p.action !== 'sit') {
        const dx = goal.x - p.x, dz = goal.z - p.z, d = Math.hypot(dx, dz);
        if (d > stopAt) {
          const sp = (SPEED[p.species] ?? 2.2) * (p.action === 'follow_owner' && d > 3 ? 1.6 : 1);
          const k = Math.min(1, (sp * dt) / d);
          const next = resolveMove(p.x + dx * k, p.z + dz * k, FLIES.has(p.species) ? walls : cols, layout.half, 0.3);
          const moved = Math.hypot(next.x - p.x, next.z - p.z);
          p.r = Math.atan2(dx, dz);
          p.x = next.x; p.z = next.z;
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
          .then(({ error }) => { if (error) { messCount--; log(`mess: ${error.message}`); } });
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
        if (error) log(`persist: ${error.message}`);
      }
      const { count } = await sb.from('pet_messes').select('id', { count: 'exact', head: true });
      if (count != null) messCount = count;
    }

    // ---------- run ----------
    log(`brain ${holder}: ${pets.size} pets, ${online.size} online`);
    let last = Date.now();
    timers.push(setInterval(() => {
      const now = Date.now(), dt = Math.min(0.5, (now - last) / 1000);
      last = now;
      ticks++;
      for (const p of pets.values()) step(p, dt, now);
      if (pets.size) ch.send({ type: 'broadcast', event: 'pets', payload: [...pets.values()].map((p) => ({ id: p.id, x: +p.x.toFixed(2), z: +p.z.toFixed(2), r: +p.r.toFixed(2), a: p.action, h: Math.round(p.hunger) })) });
    }, TICK_MS));
    timers.push(setInterval(persist, PERSIST_MS));
    timers.push(setInterval(() => syncPets(false), 3000));
    timers.push(setInterval(() => { lease(20); beat(); refreshHeartbeats(); }, 5_000)); // keep the lease, heartbeat, who's online

    while (Date.now() < end) await sleep(500);
    timers.forEach(clearInterval);
    await persist();
    await sb.rpc('release_brain_lease', { p_holder: holder }); active = false; // next brain can take over now
    await beat({ status: 'finished' });
    return `ran ${Math.round(runMs / 1000)}s with ${pets.size} pets, ${online.size} online`;
  } finally {
    timers.forEach(clearInterval);
    for (const c of channels) await sb.removeChannel(c).catch(() => {});
    if (active) await sb.rpc('release_brain_lease', { p_holder: holder }); // hand over to the next run right away
  }
}

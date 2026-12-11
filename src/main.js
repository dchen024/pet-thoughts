import { createWorld, Actor, resolveMove } from './world.js';
import { LAYOUTS, LAYOUT_IDS, DEFAULT_LAYOUT } from './worldgen.js';
import { initInput, moveVector, takeJump } from './input.js';
import * as net from './net.js';
import { createPets } from './pets.js';
import { setupAdmin, adminLogin } from './admin.js';
import { createTasks, showToast } from './tasks.js';

const WALK = 3.2, RUN = 6.2, SWIM = 1.9, JUMP_V = 4.4, GRAVITY = 13;
const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const isTyping = () => ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName);

main();

async function main() {
  // /admin: sign in with email + password unless this device is already signed in as the admin
  if (location.pathname.startsWith('/admin') && net.supabase) {
    const { data: { session } } = await net.supabase.auth.getSession();
    if (!session || session.user.is_anonymous || !(await net.isAdmin())) return adminLogin();
    history.replaceState(null, '', '/');
  }
  // ---------- 1. who are you? (restores the session on this device, else signs in anonymously) ----------
  let user = null, profile = null, settings = null, admin = false;
  if (net.supabase) {
    try {
      user = await net.ensureSession();
      [profile, settings, admin] = await Promise.all([
        net.getProfile(user.id).catch(() => null),
        net.loadSettings().catch(() => null),
        net.isAdmin().catch(() => false),
      ]);
    } catch (e) {
      return fatal(`Couldn't sign in (${e.message}). Check that anonymous sign-ins are enabled in Supabase.`);
    }
  }

  // ---------- 2. build the world (layout/time/weather are shared via world_settings when online) ----------
  const shared = !!settings; // migration applied → everyone sees the same layout, time and weather
  const layoutId = shared ? settings.layout
    : [params.get('layout'), localStorage.getItem('layout'), DEFAULT_LAYOUT].find((l) => l && LAYOUTS[l]);
  const world = createWorld($('app'), layoutId);
  setupPickers(world, { shared, admin, settings, layoutId });
  setupZoom(world);
  initInput({ isTyping });
  const clockEl = $('hud-clock');
  setInterval(() => { const c = world.clock(); clockEl.textContent = `${c.phase === 'night' ? '🌙' : c.phase === 'day' ? '☀️' : '🌅'} ${c.time}`; }, 500);

  // the world renders behind the gamertag screen
  const game = { me: null, tick: null }; // filled in once the player + multiplayer are set up
  const remotes = new Map(); // user id -> Actor
  const pets = createPets(world);
  if (net.supabase && settings) pets.init();
  let last = performance.now();
  const overview = params.has('overview');
  if (overview) world.setView(world.half * 0.85);
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (game.tick) game.tick(dt);
    for (const r of remotes.values()) r.interpolate(dt);
    pets.tick(dt);
    if (overview || !game.me) world.follow(0, 0, overview ? 1 : 0.05); else world.follow(game.me.x, game.me.z);
    world.render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---------- 3. gamertag ----------
  if (net.supabase && !profile) profile = { gamertag: await askGamertag(user.id) };
  const gamertag = profile?.gamertag ?? 'you';
  const uid = user?.id ?? 'local';

  // ---------- 4. spawn: where you left off, else the layout's spawn point ----------
  const me = new Actor(world, { id: uid, label: gamertag });
  const saved = net.supabase ? await net.loadPosition(uid).catch(() => null) : null;
  const start = saved ? resolveMove(saved.x, saved.z, world.colliders, world.half) : world.layout.spawn;
  me.place(start.x, start.z);
  world.follow(me.x, me.z, 1);
  $('hud').classList.remove('hidden');
  $('hud-name').textContent = gamertag + (admin ? ' ★' : '');
  if (import.meta.env.DEV) window.__game = { me, world, remotes, pets };

  // ---------- 5. multiplayer ----------
  let peers = {};
  const peerCount = $('hud-online');
  const room = net.supabase ? net.joinWorld({
    uid, gamertag,
    onPeers(p) {
      peers = p;
      for (const [id, tag] of Object.entries(p)) if (id !== uid && remotes.has(id)) remotes.get(id).setLabel(tag);
      for (const [id, a] of remotes) if (!(id in p)) { a.dispose(); remotes.delete(id); }
      peerCount.textContent = `👥 ${Object.keys(p).length}`;
    },
    on: {
      move(m) {
        if (m.id === uid) return;
        let a = remotes.get(m.id);
        if (!a) { a = new Actor(world, { id: m.id, label: peers[m.id] ?? '…' }); a.place(m.x, m.z, m.r); remotes.set(m.id, a); }
        a.target(m.x, m.z, m.r);
        a.setPose(m.pose, m.py);
        a.tJump = m.j ?? 0;
      },
      interact({ id, on }) { world.setInteract(id, on); },
      hello() { // someone joined: tell them where we are and what's switched on
        sendMove(true);
        for (const it of world.interactables) if (it.type === 'switch' && it.on !== (it.item.kind !== 'tv')) room.send('interact', { id: it.id, on: it.on });
      },
      pets: (list) => pets.onPositions(list),
      thought: ({ id, text }) => pets.say(id, text, 'thought'),
      react: ({ id, text }) => pets.say(id, text, 'speech'),
      toast: ({ text }) => showToast(text),
    },
  }) : null;

  // movement broadcast ~10/s (only when something changed, plus a 1s keepalive); position saved every ~2s
  let lastSent = { x: NaN, z: NaN, r: NaN, pose: null }, lastSentAt = 0, lastSaved = { x: NaN, z: NaN };
  function sendMove(force) {
    if (!room) return;
    const t = performance.now();
    const changed = Math.abs(me.x - lastSent.x) > 0.01 || Math.abs(me.z - lastSent.z) > 0.01 || Math.abs(me.rotY - lastSent.r) > 0.02 || me.pose !== lastSent.pose || me.jumpY > 0;
    if (!force && !(changed && t - lastSentAt > 95) && t - lastSentAt < 1000) return;
    lastSent = { x: me.x, z: me.z, r: me.rotY, pose: me.pose };
    lastSentAt = t;
    room.send('move', { id: uid, x: +me.x.toFixed(2), z: +me.z.toFixed(2), r: +me.rotY.toFixed(2), pose: me.pose, py: me.seatY ?? 0, j: +me.jumpY.toFixed(2) });
  }
  if (net.supabase) setInterval(() => {
    if (Math.hypot(me.x - lastSaved.x, me.z - lastSaved.z) < 0.05 || me.seat) return;
    lastSaved = { x: me.x, z: me.z };
    net.savePosition(uid, me.x, me.z);
  }, 2000);

  // ---------- 6. interacting: E (or tap the prompt) ----------
  const hint = $('interact-hint');
  let nearby = null, toiletTimer = null;
  function sitDown(seat, kind) {
    me.seat = { ...seat, kind, from: { x: me.x, z: me.z } };
    me.seatY = seat.y;
    me.x = seat.x; me.z = seat.z; me.rotY = seat.rotY;
    me.setPose(seat.pose, seat.y);
    if (kind === 'toilet') toiletTimer = setTimeout(() => me.say('💩', 'speech', 3500), 2500);
    sendMove(true);
  }
  function standUp() {
    if (!me.seat) return;
    if (me.seat.kind === 'toilet') { clearTimeout(toiletTimer); me.say('*flush* 🚽', 'speech', 2000); }
    me.x = me.seat.from.x; me.z = me.seat.from.z;
    me.seat = null; me.seatY = 0;
    me.setPose(null);
    sendMove(true);
  }
  function interact() {
    if (me.seat) return standUp();
    if (!nearby) return;
    if (nearby.type === 'full') return me.say('someone is already there', 'speech', 1500);
    if (nearby.type === 'seat') {
      if (seatTaken(nearby.seat)) return; // someone sat down a moment ago
      return sitDown(nearby.seat, nearby.item.kind);
    }
    if (nearby.type === 'pet') { // petting: hearts for everyone, and the worker cheers the pet up
      pets.say(nearby.id, '❤️', 'speech');
      room?.send('react', { id: nearby.id, text: '❤️', by: uid });
      return;
    }
    if (nearby.type === 'mess') {
      const id = nearby.id;
      const toast = tasks?.cleaned(gamertag, id); // read the mess before it's gone
      pets.removeMess(id); // gone right away for you; everyone else gets the realtime DELETE
      net.cleanMess(id).then(({ error }) => {
        me.say(error ? `couldn't clean: ${error.message}` : '🧽 all clean!', 'speech', 1800);
        if (!error && toast) { showToast(toast); room?.send('toast', { text: toast }); }
      });
      return;
    }
    if (nearby.type === 'feeder') {
      const { species } = nearby;
      net.feedPets(species).then(({ data, error }) => {
        if (error) return me.say(`hmm: ${error.message}`, 'speech', 2500);
        me.say(data ? `fed ${data} ${species}${data === 1 ? '' : 's'} 😋` : `${species} food topped up`, 'speech', 2000);
        room?.send('feed', { by: uid, species });
        for (const p of pets.pets.values()) if (p.row.species === species) { p.row.hunger = 0; p.actor.setHunger(0); } // task clears instantly here
        if (data && tasks) { const text = tasks.fed(gamertag, species, data); showToast(text); room?.send('toast', { text }); }
      });
      return;
    }
    const on = world.setInteract(nearby.id);
    room?.send('interact', { id: nearby.id, on });
  }
  window.addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'e' && !isTyping()) interact(); });
  hint.addEventListener('click', interact);

  // go live: the frame loop starts driving the player now that everything above exists
  game.me = me; game.tick = tick; // function declarations are hoisted, so tick exists here
  if (admin) setupAdmin({ world, pets, me, getPeers: () => peers });
  const tasks = net.supabase && settings ? createTasks(pets) : null;
  if (net.supabase) setupChat({ me, uid, remotes });
  if (net.supabase) { net.heartbeat(uid); setInterval(() => net.heartbeat(uid), 30_000); }

  // a seat is taken when another player is sitting/lying right on it
  const seatTaken = (st) => [...remotes.values()].some((a) => a.pose && a.pose !== 'swim' && Math.hypot(a.tx - st.x, a.tz - st.z) < 0.3);

  // what E does here: messes and feeding stations win over petting (hungry pets crowd their feeder,
  // and pets hang around their own poop), then pets, then furniture
  function pickTarget() {
    const p = pets.nearest(me.x, me.z), thing = world.nearestInteractable(me.x, me.z, { isTaken: seatTaken });
    if (p?.type === 'mess') return p;
    if (thing?.type === 'feeder') return thing;
    return p ?? thing;
  }

  function tick(dt) {
    const v = moveVector();
    if (me.seat) {
      if (v.mag > 0.3) standUp(); // walking away gets you up
    } else if (v.mag > 0.05) {
      const speed = me.pose === 'swim' ? SWIM : v.sprint ? RUN : WALK;
      const p = resolveMove(me.x + v.x * speed * dt, me.z + v.z * speed * dt, world.colliders, world.half);
      me.x = p.x; me.z = p.z;
      me.rotY = Math.atan2(v.x, v.z);
    }
    // swimming: step into the pool and you're in it
    const wet = world.inWater(me.x, me.z);
    if (wet && me.pose !== 'swim' && !me.seat && me.jumpY === 0) { me.setPose('swim'); me.say('💦', 'speech', 1200); sendMove(true); }
    else if (!wet && me.pose === 'swim') { me.setPose(null); sendMove(true); }
    // jumping (not while seated or swimming)
    if (takeJump() && !me.seat && me.pose !== 'swim' && me.jumpY === 0) me.vy = JUMP_V;
    if (me.vy || me.jumpY > 0) {
      me.jumpY = Math.max(0, me.jumpY + (me.vy ?? 0) * dt);
      me.vy = me.jumpY === 0 ? 0 : (me.vy ?? 0) - GRAVITY * dt;
    }
    me.update(dt);
    sendMove(false);
    const n = me.seat ? { id: -1, label: me.seat.pose === 'lie' ? 'get up' : 'stand up' } : pickTarget();
    if (n?.id !== nearby?.id || n?.label !== nearby?.label) {
      nearby = n;
      hint.classList.toggle('hidden', !n);
      if (n) hint.innerHTML = `<b>[E]</b> ${n.label}`;
    }
  }
}

// ---------- gamertag screen ----------
function askGamertag(uid) {
  const panel = $('join'), form = $('join-form'), input = $('join-tag'), err = $('join-error');
  panel.classList.remove('hidden');
  input.focus();
  input.addEventListener('input', () => {
    const t = input.value.trim();
    err.textContent = !t || net.TAG_RE.test(t) ? '' : '3–16 letters, numbers or _';
  });
  return new Promise((resolve) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const tag = input.value.trim();
      const btn = form.querySelector('button');
      btn.disabled = true;
      const problem = await net.claimGamertag(uid, tag);
      btn.disabled = false;
      if (problem) { err.textContent = problem; return; }
      panel.classList.add('hidden');
      input.blur();
      resolve(tag);
    });
  });
}

function fatal(msg) {
  $('join').classList.remove('hidden');
  $('join-form').classList.add('hidden');
  $('join-error').textContent = msg;
}

// ---------- layout / time / weather pickers ----------
// Shared mode (migration applied): only the admin sees the pickers, and changes go to everyone via world_settings.
// Otherwise they're local to this device (and remembered).
function setupPickers(world, { shared, admin, settings, layoutId }) {
  const layoutPick = $('layout-pick'), timePick = $('time-pick'), weatherPick = $('weather-pick');
  layoutPick.innerHTML = LAYOUT_IDS.map((id) => `<option value="${id}">${LAYOUTS[id].name}</option>`).join('');
  layoutPick.value = layoutId;
  const local = (k, def) => params.get(k) ?? localStorage.getItem(k) ?? def;
  timePick.value = shared ? settings.time_of_day : local('time', 'live');
  weatherPick.value = shared ? settings.weather : local('weather', 'clear');
  world.setTime(timePick.value);
  world.setWeather(weatherPick.value);

  if (shared) {
    if (!admin) for (const el of [layoutPick, timePick, weatherPick]) el.classList.add('hidden');
    net.onSettings((row) => {
      if (row.layout !== layoutId) return location.reload(); // new house: rebuild the world
      timePick.value = row.time_of_day; weatherPick.value = row.weather;
      world.setTime(row.time_of_day); world.setWeather(row.weather);
    });
  }
  const onPick = (el, key, column) => el.addEventListener('change', async () => {
    el.blur();
    if (shared) {
      const error = await net.saveSettings({ [column]: el.value });
      if (error) alert(`Couldn't change it: ${error.message}`);
      return; // the realtime update applies it (for everyone, including us)
    }
    localStorage.setItem(key, el.value);
    params.set(key, el.value);
    if (key === 'layout') return (location.search = params.toString());
    history.replaceState(null, '', `?${params}`);
    key === 'time' ? world.setTime(el.value) : world.setWeather(el.value);
  });
  onPick(layoutPick, 'layout', 'layout');
  onPick(timePick, 'time', 'time_of_day');
  onPick(weatherPick, 'weather', 'weather');
}

// ---------- zoom: wheel / trackpad, or pinch on phones ----------
function setupZoom(world) {
  const canvas = world.renderer.domElement;
  window.addEventListener('wheel', (e) => { e.preventDefault(); world.zoom(Math.exp(e.deltaY * 0.0015)); }, { passive: false });
  let pinch = null;
  const dist = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  canvas.addEventListener('touchstart', (e) => { if (e.touches.length === 2) pinch = dist(e); }, { passive: true });
  canvas.addEventListener('touchmove', (e) => { if (e.touches.length === 2 && pinch) { const d = dist(e); world.zoom(pinch / d); pinch = d; } }, { passive: true });
  canvas.addEventListener('touchend', () => { pinch = null; });
}

// ---------- proximity chat: speech bubbles only for players within earshot ----------
const EARSHOT = 8;
const PRESETS = ['👋 Hi!', '😂 lol', '❤️', 'Nice place!', "Who's a good pet?", 'Feed the pets! 🍖', '💩 oops', 'brb', 'GG'];
function setupChat({ me, uid, remotes }) {
  const box = $('chat'), input = $('chat-input'), err = $('chat-error');
  const open = () => { box.classList.remove('hidden'); input.focus(); };
  const close = () => { box.classList.add('hidden'); input.blur(); err.textContent = ''; };
  async function send(text) {
    text = text.trim().slice(0, 120);
    if (!text) return;
    if (!net.isClean(text)) { err.textContent = 'Keep it friendly 🙂'; return; }
    const { error } = await net.sendChat(text, me.x, me.z);
    if (error) { err.textContent = error.message.includes('slow down') ? 'Slow down: 1 message per second' : error.message; return; }
    input.value = '';
    close();
  }
  $('chat-presets').innerHTML = PRESETS.map((p) => `<button type="button">${p}</button>`).join('');
  $('chat-presets').addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') send(e.target.textContent); });
  $('chat-form').addEventListener('submit', (e) => { e.preventDefault(); send(input.value); });
  $('btn-chat').addEventListener('click', () => (box.classList.contains('hidden') ? open() : close()));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !isTyping()) { e.preventDefault(); open(); }
    else if (e.key === 'Escape') close();
  });
  net.onTable('messages', (type, row) => {
    if (type !== 'INSERT') return;
    if (row.sender_id === uid) return me.say(row.text, 'speech', 6000);
    const a = remotes.get(row.sender_id);
    if (a && Math.hypot(a.x - me.x, a.z - me.z) <= EARSHOT) a.say(row.text, 'speech', 6000);
  });
}

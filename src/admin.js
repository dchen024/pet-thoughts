// Admin panel (only shown when is_admin() is true — but RLS is the real gate: non-admin writes fail).
import * as net from './net.js';
import { SPECIES_EMOJI } from './pets.js';
import { isBlocked, roomAt } from './worldgen.js';

const $ = (id) => document.getElementById(id);

export function setupAdmin({ world, pets, me, getPeers }) {
  $('admin-panel').classList.remove('hidden');
  const msg = $('admin-msg');
  const say = (t, ok) => { msg.textContent = t; msg.style.color = ok ? '#8f8' : ''; };
  let clickMode = false;

  async function spawn(x, z) {
    const species = $('spawn-species').value, name = $('spawn-name').value.trim(), ownerTag = $('spawn-owner').value.trim();
    if (!name || name.length > 16) return say('Pet needs a name (1–16 chars)');
    if (!net.isClean(name)) return say('Pick a different name');
    let owner_id = null;
    if (ownerTag) {
      owner_id = await net.profileIdByTag(ownerTag);
      if (!owner_id) return say(`No player "${ownerTag}" (they must be active)`);
    }
    if (isBlocked(x, z, world.colliders, 0.35) || roomAt(world.layout, x, z) === 'outside') return say("Can't spawn there: try another spot");
    const { error } = await net.spawnPet({ name, species, owner_id, x, z });
    if (error) return say(error.message);
    say(`Spawned ${SPECIES_EMOJI[species]} ${name}`, true);
    $('spawn-name').value = '';
  }

  // nearest free floor spot around you (in front first), so "spawn at me" works even facing a wall
  function freeSpotNear() {
    for (const r of [1.2, 0.9, 1.6, 2.1, 2.8]) for (let i = 0; i < 16; i++) {
      const a = me.rotY + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8);
      const x = me.x + Math.sin(a) * r, z = me.z + Math.cos(a) * r;
      if (!isBlocked(x, z, world.colliders, 0.4) && roomAt(world.layout, x, z) !== 'outside') return { x, z };
    }
    return null;
  }
  $('spawn-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const spot = freeSpotNear();
    if (!spot) return say('No free floor near you: move to an open spot');
    spawn(spot.x, spot.z);
  });
  $('spawn-click').addEventListener('click', () => {
    clickMode = !clickMode;
    $('spawn-click').textContent = clickMode ? 'Click the floor…' : 'Click ground…';
  });
  world.renderer.domElement.addEventListener('pointerdown', (e) => {
    if (!clickMode) return;
    const p = world.pick(e.clientX, e.clientY);
    clickMode = false;
    $('spawn-click').textContent = 'Click ground…';
    if (p && Math.abs(p.x) < world.half && Math.abs(p.z) < world.half) spawn(p.x, p.z);
    else say('Click inside the home');
  });

  // pets list: reassign owner / remove
  const list = $('admin-pets');
  function renderPets() {
    list.innerHTML = '';
    for (const [id, p] of pets.pets) {
      const row = document.createElement('div');
      row.className = 'item';
      const owner = p.row.owner_id ? pets.owners[p.row.owner_id] ?? '?' : 'wild';
      row.innerHTML = `<span>${SPECIES_EMOJI[p.row.species]} ${p.row.name} <small>(${owner})</small></span><button data-a="owner">owner</button><button data-a="del">✕</button>`;
      row.querySelector('[data-a="owner"]').onclick = async () => {
        const tag = prompt(`New owner gamertag for ${p.row.name} (blank = wild)`, '');
        if (tag === null) return;
        const owner_id = tag.trim() ? await net.profileIdByTag(tag.trim()) : null;
        if (tag.trim() && !owner_id) return say(`No player "${tag}"`);
        const { error } = await net.updatePet(id, { owner_id });
        say(error ? error.message : `${p.row.name} → ${tag.trim() || 'wild'}`, !error);
      };
      row.querySelector('[data-a="del"]').onclick = async () => {
        if (!confirm(`Remove ${p.row.name}?`)) return;
        const { error } = await net.removePet(id);
        say(error ? error.message : `Removed ${p.row.name}`, !error);
      };
      list.appendChild(row);
    }
    if (!pets.pets.size) list.innerHTML = '<div class="item"><span>No pets yet</span></div>';
  }
  pets.onChange(renderPets);
  renderPets();

  // online players
  const online = $('admin-players');
  setInterval(() => {
    const peers = getPeers();
    online.innerHTML = Object.values(peers).map((t) => `<div class="item"><span>${t}</span></div>`).join('') || '<div class="item"><span>nobody</span></div>';
  }, 1000);
}

// /admin: email + password sign-in (no magic links, so it never depends on email delivery at the venue)
export function adminLogin() {
  $('admin-login').classList.remove('hidden');
  const err = $('admin-error');
  const creds = () => [$('admin-email').value.trim(), $('admin-pass').value];
  $('admin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const { error } = await net.adminSignIn(...creds());
    if (error) return (err.textContent = error.message);
    if (!(await net.isAdmin())) return (err.textContent = 'Signed in, but this account is not the admin.');
    location.href = '/';
  });
  $('admin-signup').addEventListener('click', async () => {
    const [email, password] = creds();
    if (!email || password.length < 8) return (err.textContent = 'Email + a password of 8+ characters');
    const { data, error } = await net.adminSignUp(email, password);
    // Supabase answers sign-ups for an existing email with a fake success (no identities) to avoid leaking accounts
    const exists = !error && data?.user && !data.user.identities?.length;
    err.style.color = error || exists ? '' : '#8f8';
    err.textContent = error ? error.message
      : exists ? 'That email already has an account: use Sign in.'
      : 'Account created. Now run: npm run make-admin, then Sign in.';
  });
}

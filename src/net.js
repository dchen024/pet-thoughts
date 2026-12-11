// Supabase: auth, profiles, shared world settings, and the realtime "world" channel.
// Config comes only from env (VITE_*). The publishable key is browser-safe; RLS is the real gate.
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;
export const supabase = url && key ? createClient(url, key) : null;

// Same word list as public.is_clean() in the migration (the database enforces it; this just gives instant feedback).
const BAD = /(fuck|shit|bitch|cunt|nigg|fag|dick|cock|pussy|whore|slut|rape|nazi|kike|retard|porn|sex)/i;
export const isClean = (t) => !BAD.test(t || '');
export const TAG_RE = /^[A-Za-z0-9_]{3,16}$/;

// Restores the session on this device, or signs in anonymously.
export async function ensureSession() {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) return session.user;
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  return data.user;
}

export async function getProfile(uid) {
  const { data, error } = await supabase.from('profiles').select('gamertag').eq('id', uid).maybeSingle();
  if (error) throw error;
  return data;
}

// Returns an error message for the form, or null on success.
export async function claimGamertag(uid, tag) {
  if (!TAG_RE.test(tag)) return '3–16 letters, numbers or _';
  if (!isClean(tag)) return 'Pick a different gamertag';
  // claim_gamertag() frees the tag first if its holder has been inactive for 2+ minutes
  const { error } = await supabase.rpc('claim_gamertag', { tag });
  if (!error) return null;
  if (error.code === '23505') return 'That gamertag is in use (it frees up 2 min after its owner leaves)';
  if (error.code === '23514') return 'Pick a different gamertag';
  return error.message;
}

// "I'm still here" (every 30s): keeps your gamertag reserved; tags inactive 2+ min can be claimed by others
export function heartbeat(uid) {
  return supabase.from('profiles').update({ last_seen: new Date().toISOString() }).eq('id', uid);
}

export async function isAdmin() {
  const { data } = await supabase.rpc('is_admin');
  return data === true;
}

export async function loadSettings() {
  const { data } = await supabase.from('world_settings').select('layout, time_of_day, weather').eq('id', 1).maybeSingle();
  return data; // null if the migration hasn't run yet
}
export async function saveSettings(patch) {
  const { error } = await supabase.from('world_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1);
  return error;
}
export function onSettings(cb) {
  return supabase.channel('settings')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'world_settings' }, ({ new: row }) => cb(row))
    .subscribe();
}

export async function loadPosition(uid) {
  const { data } = await supabase.from('positions').select('x, z').eq('user_id', uid).maybeSingle();
  return data;
}
export function savePosition(uid, x, z) {
  return supabase.from('positions').upsert({ user_id: uid, x, z, updated_at: new Date().toISOString() });
}

// One realtime channel for the world: presence (who's online) + broadcast events.
// Movement never touches the database per frame; positions are persisted separately every ~2s.
//   move {id,x,z,r,pose,py} · interact {id,on} · hello {id} · pets [{id,x,z,r,a,h}] (from the pet worker)
//   thought {id,text} · react {id,text} · feed {by}
export function joinWorld({ uid, gamertag, onPeers, on = {} }) {
  const ch = supabase.channel('world', { config: { presence: { key: uid }, broadcast: { self: false } } });
  ch.on('presence', { event: 'sync' }, () => {
    const peers = {};
    for (const [id, metas] of Object.entries(ch.presenceState())) if (metas[0]?.gamertag) peers[id] = metas[0].gamertag;
    onPeers(peers);
  });
  for (const [event, fn] of Object.entries(on)) ch.on('broadcast', { event }, ({ payload }) => fn(payload));
  ch.subscribe(async (status) => {
    if (status !== 'SUBSCRIBED') return;
    await ch.track({ user_id: uid, gamertag, joined_at: Date.now() });
    ch.send({ type: 'broadcast', event: 'hello', payload: { id: uid } });
  });
  return { send: (event, payload) => ch.send({ type: 'broadcast', event, payload }), leave: () => supabase.removeChannel(ch) };
}

// ---------- pets ----------
export async function loadPets() {
  const { data } = await supabase.from('pets').select('id, name, species, owner_id, x, z, hunger, mood, current_action');
  return data ?? [];
}
export function onTable(table, cb) { // INSERT / UPDATE / DELETE → cb(eventType, newRow, oldRow)
  return supabase.channel(`tbl-${table}`)
    .on('postgres_changes', { event: '*', schema: 'public', table }, (p) => cb(p.eventType, p.new, p.old))
    .subscribe();
}
export async function profilesById(ids) {
  if (!ids.length) return {};
  const { data } = await supabase.from('profiles').select('id, gamertag').in('id', ids);
  return Object.fromEntries((data ?? []).map((p) => [p.id, p.gamertag]));
}
export async function profileIdByTag(tag) {
  const { data } = await supabase.from('profiles').select('id').eq('gamertag', tag).maybeSingle();
  return data?.id ?? null;
}
// admin-only (RLS): spawn / reassign / remove
export const spawnPet = (row) => supabase.from('pets').insert(row).select().single();
export const updatePet = (id, patch) => supabase.from('pets').update(patch).eq('id', id);
export const removePet = (id) => supabase.from('pets').delete().eq('id', id);

export async function loadMesses() {
  const { data } = await supabase.from('pet_messes').select('id, kind, x, z, pet_id');
  return data ?? [];
}
export const cleanMess = (id) => supabase.from('pet_messes').delete().eq('id', id);
export const feedPets = (species) => supabase.rpc('feed_pets', { p_species: species }); // feeds every pet of that species

// proximity chat: stored (rate-limited + filtered by the database), delivered via realtime
export const sendChat = (text, x, z) => supabase.from('messages').insert({ text, x, z });

// admin sign-in (email + password; no magic link, so it doesn't depend on email delivery)
export const adminSignIn = (email, password) => supabase.auth.signInWithPassword({ email, password });
export const adminSignUp = (email, password) => supabase.auth.signUp({ email, password });

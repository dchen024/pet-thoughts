// A test player: signs in anonymously, claims a gamertag, joins the world channel and walks laps.
// Usage: node scripts/bot.mjs [count=1] [seconds=60]
// Uses only the public frontend env (.env.local) — the same access any browser has.
import { createClient } from '@supabase/supabase-js';

process.loadEnvFile(new URL('../.env.local', import.meta.url));
const url = process.env.VITE_SUPABASE_URL, key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const count = Number(process.argv[2] || 1), seconds = Number(process.argv[3] || 60);

async function bot(i) {
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const { data: auth, error } = await sb.auth.signInAnonymously();
  if (error) throw error;
  const uid = auth.user.id, tag = `bot_${Math.random().toString(36).slice(2, 7)}`;
  const { error: claimErr } = await sb.rpc('claim_gamertag', { tag });
  if (claimErr) throw claimErr;

  const ch = sb.channel('world', { config: { presence: { key: uid }, broadcast: { self: false } } });
  await new Promise((resolve) => ch.subscribe(async (s) => { if (s === 'SUBSCRIBED') { await ch.track({ user_id: uid, gamertag: tag }); resolve(); } }));
  console.log(`${tag} joined`);

  const cx = -3 + i * 1.2, cz = 1.6, r = 1.6, start = Date.now();
  const timer = setInterval(() => {
    const t = (Date.now() - start) / 1000, a = t * 0.9 + i;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    ch.send({ type: 'broadcast', event: 'move', payload: { id: uid, x: +x.toFixed(2), z: +z.toFixed(2), r: +(Math.atan2(-Math.sin(a), Math.cos(a))).toFixed(2), pose: null, py: 0 } });
  }, 100);

  await new Promise((r) => setTimeout(r, seconds * 1000));
  clearInterval(timer);
  await sb.removeChannel(ch);
  // its gamertag frees itself after 10 minutes of inactivity
  console.log(`${tag} left`);
}

await Promise.all(Array.from({ length: count }, (_, i) => bot(i)));
process.exit(0);

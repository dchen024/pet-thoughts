// Optional backup brain on any machine:  npm run worker
// The primary brain is the Supabase Edge Function `pet-brain` (pg_cron, every minute). Both use the same lease,
// so running this alongside never doubles up: it simply takes over whenever the cloud brain isn't running.
import { createClient } from '@supabase/supabase-js';
import { runBrain } from '../src/petbrain.js';

process.loadEnvFile(new URL('./.env', import.meta.url));
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false }, realtime: { params: { eventsPerSecond: 30 } } });
const holder = `local-${process.pid}`;
for (;;) {
  const status = await runBrain({ sb, holder, runMs: 55_000 }).catch((e) => `error: ${e.message}`);
  console.log(new Date().toISOString(), status);
  await new Promise((r) => setTimeout(r, status.startsWith('ran') ? 100 : 15_000));
}

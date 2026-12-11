// Supabase Edge Function: the pet brain. pg_cron calls it every minute; each call drives the pets until just past
// the next minute (in the background, so the cron request returns at once). The lease in the database means extra
// calls are harmless: they find another brain running and exit.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { runBrain } from '../../../src/petbrain.js';

const url = Deno.env.get('SUPABASE_URL')!;
const key = Deno.env.get('BRAIN_SECRET_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

Deno.serve(() => {
  // A fresh client (and realtime socket) per run: consecutive runs can land in the same isolate, and a shared
  // client would hand both the same `world` channel, so one run's cleanup would cut off the other.
  const sb = createClient(url, key, { auth: { persistSession: false }, realtime: { params: { eventsPerSecond: 30 } } });
  // run until 4s past the next minute: the next cron run warms up, then takes the lease the moment this one lets go
  const runMs = (Math.floor(Date.now() / 60_000) + 1) * 60_000 + 4_000 - Date.now();
  const job = runBrain({ sb, runMs, holder: `edge-${crypto.randomUUID().slice(0, 8)}` })
    .then((s) => console.log(s))
    .catch((e) => console.error('brain error', e))
    .finally(() => sb.realtime.disconnect());
  // @ts-ignore EdgeRuntime is provided by Supabase
  EdgeRuntime.waitUntil(job);
  return new Response('pet brain started', { headers: { 'content-type': 'text/plain' } });
});

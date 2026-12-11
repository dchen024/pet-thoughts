// Supabase Edge Function: the pet brain. pg_cron calls it every minute; each call drives the pets for ~57s
// (in the background, so the cron request returns at once). The lease in the database means extra calls are
// harmless: they just find another brain running and exit.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { runBrain } from '../../../src/petbrain.js';

const key = Deno.env.get('BRAIN_SECRET_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const sb = createClient(Deno.env.get('SUPABASE_URL')!, key, { auth: { persistSession: false }, realtime: { params: { eventsPerSecond: 30 } } });

Deno.serve(() => {
  // run until 4s past the next minute: the next cron run waits for the lease, so handovers are seamless
  const runMs = (Math.floor(Date.now() / 60_000) + 1) * 60_000 + 4_000 - Date.now();
  const job = runBrain({ sb, runMs, holder: `edge-${crypto.randomUUID().slice(0, 8)}` })
    .then((s) => console.log(s))
    .catch((e) => console.error('brain error', e));
  // keep running after we respond
  // @ts-ignore EdgeRuntime is provided by Supabase
  EdgeRuntime.waitUntil(job);
  return new Response('pet brain started', { headers: { 'content-type': 'text/plain' } });
});

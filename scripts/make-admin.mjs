// Grants admin to the one allowed account (after it has signed up once at /admin).
// Also auto-confirms that account's email so signing in never depends on email delivery.
// Uses the secret key from worker/.env; run on your Mac only:  node scripts/make-admin.mjs
import { createClient } from '@supabase/supabase-js';

process.loadEnvFile(new URL('../worker/.env', import.meta.url));
const ADMIN_EMAIL = process.env.ADMIN_EMAIL?.toLowerCase(); // kept out of the repo; the database refuses anyone not allow-listed
if (!ADMIN_EMAIL) { console.log('Set ADMIN_EMAIL=you@example.com in worker/.env first.'); process.exit(1); }
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

let user = null;
for (let page = 1; !user; page++) {
  const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
  if (error) throw error;
  user = data.users.find((u) => u.email?.toLowerCase() === ADMIN_EMAIL);
  if (data.users.length < 200) break;
}
if (!user) { console.log(`No account for ${ADMIN_EMAIL} yet: sign up once at /admin, then run this again.`); process.exit(1); }
if (!user.email_confirmed_at) {
  const { error } = await sb.auth.admin.updateUserById(user.id, { email_confirm: true });
  if (error) throw error;
  console.log('email confirmed');
}
await sb.from('admin_allowlist').upsert({ email: ADMIN_EMAIL });
const { error } = await sb.from('admins').upsert({ user_id: user.id });
if (error) throw error;
console.log(`${ADMIN_EMAIL} is now the admin`);

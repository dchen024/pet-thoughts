// Set a new password for the admin account (ADMIN_EMAIL in worker/.env). You type it here, hidden; it goes
// straight to Supabase and is never printed or stored. Run in your own terminal:  npm run set-admin-password
import { createClient } from '@supabase/supabase-js';
import readline from 'node:readline';

process.loadEnvFile(new URL('../worker/.env', import.meta.url));
const email = process.env.ADMIN_EMAIL?.toLowerCase();
if (!email) { console.log('Set ADMIN_EMAIL in worker/.env first.'); process.exit(1); }
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

function askHidden(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); }; // echo the prompt, hide the typing
    rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}

const { data, error } = await sb.auth.admin.listUsers({ perPage: 200 });
if (error) throw error;
const user = data.users.find((u) => u.email?.toLowerCase() === email);
if (!user) { console.log(`No account for ${email}.`); process.exit(1); }

const pw = await askHidden(`New password for ${email} (8+ chars, hidden): `);
const again = await askHidden('Type it again: ');
if (pw !== again) { console.log("They don't match, nothing changed."); process.exit(1); }
if (pw.length < 8) { console.log('Too short, nothing changed.'); process.exit(1); }

const res = await sb.auth.admin.updateUserById(user.id, { password: pw, email_confirm: true });
console.log(res.error ? `Failed: ${res.error.message}` : 'Password updated. Sign in at /admin with it.');

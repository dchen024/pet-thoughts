# 🐾 Pet Thoughts

A multiplayer 3D home full of pets whose inner thoughts you can read. Built at Supabase Builder Day NYC.

Join from a phone or laptop, pick a gamertag, and walk around a shared **NYC highrise** (Central Park, Empire State,
Brooklyn Bridge and the Statue of Liberty out the window) or a **beach villa**. Pets wander, follow their owners,
sit, visit each other, get hungry and head to their own feeding station, and think out loud in thought bubbles.
Feed them, pet them, clean up after them, sit on the couch, nap in bed, switch on the TV, and chat with people nearby.

## How it uses Supabase
- **Auth**: anonymous sign-in for players (session restored on the same device); email + password for the one admin.
- **Postgres + RLS**: profiles (unique, filtered gamertags held only while you're active (recycled after 2 min idle)), pets, positions, chat, pet
  thoughts, messes, shared world settings. RLS decides everything: players write only their own rows; only the admin
  spawns/edits pets or changes the world; brain columns (hunger, mood, action) are written only by the pet worker
  (secret key) or via `feed_pets()`. Chat is length-capped, word-filtered and rate-limited (1/s) in the database.
- **Realtime**: one `world` channel. Presence = who's online; Broadcast = movement (~10/s), pet positions (~5/s),
  thoughts, interactions. Postgres changes = pets, messes, chat, world settings. Movement never hits the DB per frame;
  positions persist every ~2s.

## Stack
Vite + Three.js (orthographic camera, toon-ish lighting, day/night cycle, weather), plain JS, no framework.
Pet worker: a small Node script (`worker/index.mjs`) that is the single authority for pet behaviour (random events
today; designed to swap in an LLM brain behind the same interface).

## Run locally
```bash
npm install
cp .env.example .env.local          # VITE_SUPABASE_URL + VITE_SUPABASE_PUBLISHABLE_KEY (browser-safe)
cp worker/.env.example worker/.env  # SUPABASE_URL + SUPABASE_SECRET_KEY + ADMIN_EMAIL (never commit)
supabase link --project-ref <ref> && supabase db push   # applies supabase/migrations
npm run dev        # http://localhost:5190 (also on your LAN for phones)
npm run worker     # pets move, think, get hungry
```
Supabase dashboard: enable **anonymous sign-ins**; set Site URL to your deployed domain; consider CAPTCHA for anonymous
sign-ins once public.

Admin: sign up once at `/admin` with `ADMIN_EMAIL`, then `npm run make-admin` (allow-lists + auto-confirms + grants).
The database refuses any admin that isn't on the allowlist.

Handy: `npm run bots -- 3 120` (3 walking test players for 2 min), `npm run check` (every room reachable, no furniture
in walls or doorways).

## Deploy
Frontend is a static Vite build (Vercel/Netlify). Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
The pet worker needs one always-on process with `worker/.env` (your laptop, a small VM, Fly/Railway, etc.).

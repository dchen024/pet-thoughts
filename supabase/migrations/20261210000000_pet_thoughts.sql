-- Pet Thoughts schema. Re-runnable on a fresh Supabase project.
--
-- After applying:
--   1. Dashboard → Authentication → Sign In / Providers: enable "Allow anonymous sign-ins" and Email.
--   2. Put ADMIN_EMAIL=<your email> in worker/.env, sign up once at <your-site>/admin, then run:
--        node scripts/make-admin.mjs   (allow-lists the email, auto-confirms it, grants admin)
--   3. When deployed: Authentication → URL Configuration → set Site URL + redirect URLs to the deployed domain,
--      and consider enabling CAPTCHA for anonymous sign-ins.

create extension if not exists citext;

-- ---------- helpers ----------
create or replace function public.is_clean(t text) returns boolean
language sql immutable as $$
  select not (lower(coalesce(t, '')) ~ '(fuck|shit|bitch|cunt|nigg|fag|dick|cock|pussy|whore|slut|rape|nazi|kike|retard|porn|sex)');
$$;

-- ---------- profiles ----------
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  gamertag citext unique not null
    constraint gamertag_format check (gamertag ~ '^[A-Za-z0-9_]{3,16}$')
    constraint gamertag_clean check (public.is_clean(gamertag::text)),
  created_at timestamptz not null default now()
);

-- ---------- admins (no write policies: change only via SQL / service role) ----------
create table public.admins (
  user_id uuid primary key references auth.users on delete cascade
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- ---------- pets ----------
create table public.pets (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 16 and public.is_clean(name)),
  species text not null check (species in ('dog', 'cat', 'bee', 'bird', 'bat')),
  owner_id uuid references public.profiles (id) on delete set null,
  x real not null default 0,
  z real not null default 0,
  mood text not null default 'content',
  hunger int not null default 30 check (hunger between 0 and 100),
  current_action text not null default 'wander',
  target_id uuid,
  created_by uuid references auth.users default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Column-level rules RLS can't express:
--   service role: anything.  admin: name/species/owner/position.  owner: position only.
-- Not security definer on purpose: current_user must be the caller's role.
create or replace function public.pets_guard() returns trigger
language plpgsql set search_path = public as $$
declare
  is_service boolean := current_user in ('service_role', 'postgres', 'supabase_admin');
  brain_changed boolean := new.mood is distinct from old.mood or new.hunger is distinct from old.hunger
    or new.current_action is distinct from old.current_action or new.target_id is distinct from old.target_id;
  identity_changed boolean := new.name is distinct from old.name or new.species is distinct from old.species
    or new.owner_id is distinct from old.owner_id;
begin
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  if not is_service then
    if brain_changed then raise exception 'only the pet brain can change mood/hunger/action'; end if;
    if identity_changed and not public.is_admin() then raise exception 'only admins can change pet identity'; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger pets_guard before update on public.pets for each row execute function public.pets_guard();

-- ---------- positions ----------
create table public.positions (
  user_id uuid primary key references auth.users on delete cascade,
  x real not null,
  z real not null,
  updated_at timestamptz not null default now()
);

-- ---------- messages (proximity chat) ----------
create table public.messages (
  id bigint generated always as identity primary key,
  sender_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  text text not null check (char_length(text) between 1 and 120 and public.is_clean(text)),
  x real not null,
  z real not null,
  created_at timestamptz not null default now()
);
create index messages_recent on public.messages (created_at desc);

create or replace function public.messages_rate_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.messages where sender_id = new.sender_id and created_at > now() - interval '1 second') then
    raise exception 'slow down: 1 message per second';
  end if;
  new.created_at := now();
  return new;
end $$;
create trigger messages_rate_limit before insert on public.messages for each row execute function public.messages_rate_limit();

-- ---------- pet thoughts ----------
create table public.pet_thoughts (
  id bigint generated always as identity primary key,
  pet_id uuid not null references public.pets (id) on delete cascade,
  thought text not null,
  created_at timestamptz not null default now()
);
create index pet_thoughts_recent on public.pet_thoughts (pet_id, created_at desc);

-- ---------- RLS ----------
alter table public.profiles enable row level security;
alter table public.admins enable row level security;
alter table public.pets enable row level security;
alter table public.positions enable row level security;
alter table public.messages enable row level security;
alter table public.pet_thoughts enable row level security;

create policy "profiles readable" on public.profiles for select to authenticated using (true);
create policy "claim own profile" on public.profiles for insert to authenticated with check (id = auth.uid());
create policy "update own profile" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create policy "admins see self" on public.admins for select to authenticated using (user_id = auth.uid());

create policy "pets readable" on public.pets for select to authenticated using (true);
create policy "admins insert pets" on public.pets for insert to authenticated with check (public.is_admin());
create policy "admins or owners update pets" on public.pets for update to authenticated
  using (public.is_admin() or owner_id = auth.uid())
  with check (public.is_admin() or owner_id = auth.uid());
create policy "admins delete pets" on public.pets for delete to authenticated using (public.is_admin());

create policy "positions readable" on public.positions for select to authenticated using (true);
create policy "insert own position" on public.positions for insert to authenticated with check (user_id = auth.uid());
create policy "update own position" on public.positions for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "recent messages readable" on public.messages for select to authenticated using (created_at > now() - interval '15 minutes');
create policy "send own messages" on public.messages for insert to authenticated with check (sender_id = auth.uid());

create policy "thoughts readable" on public.pet_thoughts for select to authenticated using (true);
-- pet_thoughts has no write policies: only the service role (pet brain worker) writes it.

-- ---------- shared world settings (one row; admin picks layout / time of day / weather for everyone) ----------
create table public.world_settings (
  id int primary key default 1 check (id = 1),
  layout text not null default 'apartment' check (layout in ('apartment', 'villa')),
  time_of_day text not null default 'live' check (time_of_day in ('live', 'sunrise', 'morning', 'afternoon', 'sunset', 'evening', 'night')),
  weather text not null default 'clear' check (weather in ('clear', 'cloudy', 'rain', 'storm', 'snow', 'fog')),
  updated_at timestamptz not null default now()
);
insert into public.world_settings default values;
alter table public.world_settings enable row level security;
create policy "settings readable" on public.world_settings for select to authenticated using (true);
create policy "admins change settings" on public.world_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- pet messes (random pee / poop events; anyone can clean them up with E) ----------
create table public.pet_messes (
  id bigint generated always as identity primary key,
  pet_id uuid references public.pets (id) on delete cascade,
  kind text not null check (kind in ('pee', 'poop')),
  x real not null,
  z real not null,
  created_at timestamptz not null default now()
);
alter table public.pet_messes enable row level security;
create policy "messes readable" on public.pet_messes for select to authenticated using (true);
create policy "anyone cleans up" on public.pet_messes for delete to authenticated using (true);
-- inserts come only from the pet worker (secret key bypasses RLS)

-- ---------- feeding: refilling the bowl resets hunger for your pets and wild pets ----------
-- security definer so it can touch the brain-only hunger column; it only ever lowers hunger.
create or replace function public.feed_pets() returns int
language sql security definer set search_path = public as $$
  with fed as (
    update public.pets set hunger = 0, mood = 'happy'
    where owner_id = auth.uid() or owner_id is null
    returning 1
  ) select count(*)::int from fed;
$$;
revoke all on function public.feed_pets() from public, anon;
grant execute on function public.feed_pets() to authenticated;

-- ---------- Realtime ----------
alter publication supabase_realtime add table public.pets, public.pet_thoughts, public.messages, public.world_settings, public.pet_messes;

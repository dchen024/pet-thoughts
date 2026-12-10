-- Moves the admin rule to an allowlist table (no email in the repo). Same as 20261210020000 for fresh projects.
-- The allowlist has RLS on and no policies, so only the secret key / SQL can read or change it,
-- and the email itself never lives in this public repo (scripts/make-admin.mjs reads ADMIN_EMAIL from worker/.env).
create table if not exists public.admin_allowlist (email text primary key);
alter table public.admin_allowlist enable row level security;

create or replace function public.admins_only_owner() returns trigger
language plpgsql security definer set search_path = public, auth as $$
begin
  if not exists (
    select 1 from auth.users u join public.admin_allowlist a on lower(a.email) = lower(u.email)
    where u.id = new.user_id
  ) then
    raise exception 'this account is not allowed to be an admin';
  end if;
  return new;
end $$;
drop trigger if exists admins_only_owner on public.admins;
create trigger admins_only_owner before insert or update on public.admins
  for each row execute function public.admins_only_owner();

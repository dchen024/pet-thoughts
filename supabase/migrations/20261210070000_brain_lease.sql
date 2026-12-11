-- One pet brain at a time: whoever holds the lease drives the pets (Edge Function or a backup worker).
create table if not exists public.brain_lease (
  id int primary key default 1 check (id = 1),
  holder text,
  expires_at timestamptz not null default 'epoch'
);
insert into public.brain_lease (id) values (1) on conflict do nothing;
alter table public.brain_lease enable row level security; -- no policies: only the service role touches it

create or replace function public.acquire_brain_lease(p_holder text, p_seconds int) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.brain_lease set holder = p_holder, expires_at = now() + make_interval(secs => p_seconds)
   where id = 1 and (expires_at < now() or holder = p_holder);
  return found;
end $$;

create or replace function public.release_brain_lease(p_holder text) returns void
language sql security definer set search_path = public as $$
  update public.brain_lease set expires_at = 'epoch' where id = 1 and holder = p_holder;
$$;

revoke all on function public.acquire_brain_lease(text, int) from public, anon, authenticated;
revoke all on function public.release_brain_lease(text) from public, anon, authenticated;
grant execute on function public.acquire_brain_lease(text, int) to service_role;
grant execute on function public.release_brain_lease(text) to service_role;

-- Gamertags are only held while you're active: the game heartbeats profiles.last_seen every minute,
-- and a tag whose holder has been quiet for 10+ minutes can be claimed by someone else.

alter table public.profiles add column if not exists last_seen timestamptz not null default now();

create or replace function public.claim_gamertag(tag text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  -- release the tag if whoever holds it has gone inactive (their pets become wild)
  delete from public.profiles p
   where p.gamertag = tag::citext and p.id <> uid and p.last_seen < now() - interval '10 minutes';
  insert into public.profiles (id, gamertag, last_seen) values (uid, tag, now())
    on conflict (id) do update set gamertag = excluded.gamertag, last_seen = now();
  return tag;
end $$;
revoke all on function public.claim_gamertag(text) from public, anon;
grant execute on function public.claim_gamertag(text) to authenticated;

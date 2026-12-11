-- Recycle gamertags quickly: a tag is free once its holder has been inactive for 2 minutes
-- (the game heartbeats every 30s while open). Their pets become wild.
create or replace function public.claim_gamertag(tag text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not signed in'; end if;
  delete from public.profiles p
   where p.gamertag = tag::citext and p.id <> uid and p.last_seen < now() - interval '2 minutes';
  insert into public.profiles (id, gamertag, last_seen) values (uid, tag, now())
    on conflict (id) do update set gamertag = excluded.gamertag, last_seen = now();
  return tag;
end $$;

-- Each species has its own feeding station: refilling one feeds every pet of that species.
-- security definer so it can touch the brain-only hunger column; it only ever lowers hunger.
drop function if exists public.feed_pets();
create or replace function public.feed_pets(p_species text default null) returns int
language sql security definer set search_path = public as $$
  with fed as (
    update public.pets set hunger = 0, mood = 'happy'
    where p_species is null or species = p_species
    returning 1
  ) select count(*)::int from fed;
$$;
revoke all on function public.feed_pets(text) from public, anon;
grant execute on function public.feed_pets(text) to authenticated;

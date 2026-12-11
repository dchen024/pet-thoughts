-- Observability for the pet brain: each run records its heartbeat (service role only).
create table if not exists public.brain_runs (
  id bigint generated always as identity primary key,
  holder text not null,
  started_at timestamptz not null default now(),
  last_beat timestamptz not null default now(),
  ticks int not null default 0,
  online int,
  status text
);
alter table public.brain_runs enable row level security;
create index if not exists brain_runs_recent on public.brain_runs (started_at desc);

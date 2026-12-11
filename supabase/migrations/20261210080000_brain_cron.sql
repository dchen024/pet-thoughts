-- Run the pet brain Edge Function every minute (each run drives the pets ~57s, then hands over).
-- The function URL is this project's public API URL (it's in the frontend bundle anyway).
-- On a fresh project, replace the ref below with yours.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.unschedule('pet-brain') where exists (select 1 from cron.job where jobname = 'pet-brain');
select cron.schedule(
  'pet-brain',
  '* * * * *',
  $$ select net.http_post(
       url := 'https://geepauvxjvgxysnnrdvt.supabase.co/functions/v1/pet-brain',
       headers := '{"Content-Type": "application/json"}'::jsonb,
       body := '{}'::jsonb
     ); $$
);

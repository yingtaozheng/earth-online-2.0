-- Scheduled jobs on the live project (pg_cron + pg_net; not run by the PGlite tests, which have neither).
--
-- * Every 10 minutes: call the ai-alerts server function, which emails new Earth Online AI warnings to the owner.
--   The function needs no secret to be called: all it can do is send warnings that are due, once per day each.
-- * Every day at 03:17 UTC: delete guest (anonymous) accounts with no Earth Online AI request in 90 days, with their
--   usage records (token refreshes don't update last_sign_in_at, so last use is read from ai_usage).
--
-- The project URL is this project's. Safe to run more than once: each job is replaced by name.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'ai-alerts',
  '*/10 * * * *',
  $$ select net.http_post(
       url := 'https://nixkfqyedfdgadoyionx.supabase.co/functions/v1/ai-alerts',
       headers := '{"Content-Type": "application/json"}'::jsonb,
       body := '{}'::jsonb,
       timeout_milliseconds := 10000
     ) $$
);

select cron.schedule(
  'delete-old-guests',
  '17 3 * * *',
  $$ delete from auth.users u
     where coalesce(u.is_anonymous, false)
       and u.created_at < now() - interval '90 days'
       and not exists (select 1 from public.ai_usage a where a.user_id = u.id and a.started_at > now() - interval '90 days') $$
);

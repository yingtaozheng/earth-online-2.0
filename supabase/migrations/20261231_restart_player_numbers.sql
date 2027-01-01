-- Owner-only reset of player numbers, for example at the official launch.
--
-- Every account that still has a confirmed email is numbered again from #0001 in sign-up order, and the next
-- confirmed account continues after the last one. To start the launch from #0001, first delete the test accounts
-- in Authentication → Users (their numbers go with them), then run in the SQL editor:
--
--   select public.restart_player_numbers();   -- returns how many accounts were numbered
--
-- Players and the app cannot call it: only the database owner (the SQL editor) and the admin console, through
-- admin_restart_player_numbers() (20261231_memberships.sql), which checks the admin role. Safe to run more than
-- once. Also appended to supabase/schema.sql.

create or replace function public.restart_player_numbers() returns bigint
  language plpgsql security definer set search_path = '' as $$
declare
  numbered bigint;
begin
  -- Hold off new sign-ups for the moment it takes, so none gets a number from the old count.
  lock table public.profiles in exclusive mode;
  delete from public.profiles where true;
  perform setval('public.player_no_seq', 1, false);
  insert into public.profiles (user_id, player_no)
  select u.id, nextval('public.player_no_seq')
  from (
    select id from auth.users
    where email is not null and email_confirmed_at is not null and not coalesce(is_anonymous, false)
    order by created_at, id
  ) u;
  get diagnostics numbered = row_count;
  return numbered;
end $$;

revoke execute on function public.restart_player_numbers() from public, anon, authenticated;

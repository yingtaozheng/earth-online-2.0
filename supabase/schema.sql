-- Cloud sync for Earth Online: one row per player, holding their whole save.
-- Run once in the Supabase dashboard: SQL Editor → New query → paste → Run.
-- Safe to run again.

create table if not exists public.saves (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data       jsonb not null check (octet_length(data::text) < 5000000),
  -- Goes up by one with every write. A device may only write on top of the version it last read.
  version    bigint not null default 1,
  updated_at timestamptz not null default now()
);

-- The app's key is public, so these rules are what keeps players out of each other's saves.
alter table public.saves enable row level security;

drop policy if exists "read own save" on public.saves;
create policy "read own save" on public.saves
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "create own save" on public.saves;
create policy "create own save" on public.saves
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "update own save" on public.saves;
create policy "update own save" on public.saves
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.saves from anon, authenticated;
grant select, insert, update on public.saves to authenticated;

-- The nightly workflow calls this so a free project never pauses for inactivity. It reads nothing.
create or replace function public.keepalive() returns timestamptz
  language sql stable security invoker set search_path = '' as $$ select now() $$;
revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;

-- The dashboard option "Enable RLS on new tables automatically" adds this function. It only runs as an event
-- trigger, so nobody calling the API needs to execute it (Supabase's security advisor flags it otherwise).
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------------
-- Player numbers: every account gets a permanent number (#0001, #0002, …) the moment its email is confirmed.
-- Anonymous accounts get none. Numbers are never reused, and the first 1,000 are "Genesis" players (shown by the
-- app). Safe to run more than once. Also appended to supabase/schema.sql.

create sequence if not exists public.player_no_seq;

create table if not exists public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  player_no  bigint not null unique,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select to authenticated using ((select auth.uid()) = user_id);

-- Players can only read their own row; numbers are handed out by the trigger below, never by the app.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
revoke all on sequence public.player_no_seq from public, anon, authenticated;

create or replace function public.assign_player_no() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if new.email is not null
     and new.email_confirmed_at is not null
     and not coalesce(new.is_anonymous, false)
     and not exists (select 1 from public.profiles p where p.user_id = new.id) then
    insert into public.profiles (user_id, player_no) values (new.id, nextval('public.player_no_seq'));
  end if;
  return new;
end $$;
revoke execute on function public.assign_player_no() from public, anon, authenticated;

drop trigger if exists assign_player_no on auth.users;
create trigger assign_player_no
  after insert or update of email, email_confirmed_at, is_anonymous on auth.users
  for each row execute function public.assign_player_no();

-- Accounts that confirmed their email before this existed are numbered by sign-up order.
insert into public.profiles (user_id, player_no)
select u.id, nextval('public.player_no_seq')
from (
  select id from auth.users
  where email is not null and email_confirmed_at is not null and not coalesce(is_anonymous, false)
    and id not in (select user_id from public.profiles)
  order by created_at, id
) u;

-- Owner-only reset of player numbers, for example at the official launch.
--
-- Every account that still has a confirmed email is numbered again from #0001 in sign-up order, and the next
-- confirmed account continues after the last one. To start the launch from #0001, first delete the test accounts
-- in Authentication → Users (their numbers go with them), then run in the SQL editor:
--
--   select public.restart_player_numbers();   -- returns how many accounts were numbered
--
-- Players and the app cannot call it: only the database owner (the SQL editor) and, later, the admin console's
-- server function with the service role. Safe to run more than once. Also appended to supabase/schema.sql.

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

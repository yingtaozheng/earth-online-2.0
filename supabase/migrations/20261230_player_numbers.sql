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

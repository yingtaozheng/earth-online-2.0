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

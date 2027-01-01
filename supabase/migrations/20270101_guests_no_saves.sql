-- Guests (anonymous accounts, made for Earth Online AI) use the same `authenticated` role as signed-in players, so the
-- saves rules now also require a real account: a guest cannot store a save in the cloud, even by calling the API
-- directly. The app never syncs as a guest; this only keeps the table to players who signed in with an email.
-- The profiles rule gets the same condition (guests have no player number anyway; Supabase's advisor flags it).
--
-- Safe to run more than once. Also in supabase/schema.sql.

drop policy if exists "read own save" on public.saves;
create policy "read own save" on public.saves
  for select to authenticated
  using ((select auth.uid()) = user_id and not coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false));

drop policy if exists "create own save" on public.saves;
create policy "create own save" on public.saves
  for insert to authenticated
  with check ((select auth.uid()) = user_id and not coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false));

drop policy if exists "update own save" on public.saves;
create policy "update own save" on public.saves
  for update to authenticated
  using ((select auth.uid()) = user_id and not coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false))
  with check ((select auth.uid()) = user_id and not coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false));

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = user_id and not coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false));

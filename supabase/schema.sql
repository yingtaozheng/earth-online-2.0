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

-- Guests (anonymous accounts for Earth Online AI) share the `authenticated` role, so the rules also require a real
-- account (20270101_guests_no_saves.sql).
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

-- Guests (anonymous accounts) are left out, as for saves (20270101_guests_no_saves.sql).
drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = user_id and not coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false));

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

-- ---------------------------------------------------------------------------------------------------
-- Memberships (roadmap phase 3): tiers, license keys, devices and the admin console's database side.
--
-- * A player's tier is the highest active entitlement: developer > pro > beta > free. Free needs no row.
-- * Entitlements come from a source (redeem / admin now, payment later); the app only asks what tier someone has.
-- * License keys look like EARTH-XXXX-XXXX-XXXX. Only their SHA-256 is stored; the code is shown once when made.
-- * Each device (a random ID in the browser, hashed here) is listed under its account, up to 10. A paid tier counts
--   on the first `max_devices` devices by first use; later ones wait until one is removed. Players can remove one
--   device every 30 days; the admin can at any time. This is what the app shows; anything that later spends money on
--   a tier (the hosted Game Master) must check the device on the server too.
-- * Five wrong codes in a row within 15 minutes pause redeeming for 15 minutes.
-- * Everything goes through the functions below. Players only reach their own rows. Admin functions check
--   app_metadata.role = 'admin' in the caller's token (set only in the database, see the end of this file) and
--   write every change to admin_audit_log. Nothing here reads the saves table.
--
-- Safe to run more than once. Also appended to supabase/schema.sql.

-- ─── Tables ──────────────────────────────────────────────────────────────────────────────────────────────────────

create table if not exists public.license_keys (
  id          bigint generated always as identity primary key,
  code_hash   text not null unique,                       -- sha256 of 'EARTH' + the 12 characters, hex
  hint        text not null,                              -- last 4 characters, so the admin can tell codes apart
  tier        text not null check (tier in ('pro', 'beta', 'developer')),
  days        int check (days is null or days > 0),        -- null: permanent
  max_devices int not null default 1 check (max_devices between 1 and 3),
  max_uses    int not null default 1 check (max_uses >= 1),
  uses        int not null default 0,
  expires_at  timestamptz,                                -- the code itself stops working after this
  revoked     boolean not null default false,
  note        text,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete set null
);

create table if not exists public.entitlements (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references auth.users (id) on delete cascade,
  tier           text not null check (tier in ('pro', 'beta', 'developer')),
  source         text not null check (source in ('redeem', 'admin', 'payment')),
  license_key_id bigint references public.license_keys (id) on delete set null,
  starts_at      timestamptz not null default now(),
  ends_at        timestamptz,                             -- null: permanent
  status         text not null default 'active' check (status in ('active', 'paused', 'revoked')),
  max_devices    int not null default 1 check (max_devices between 1 and 3),
  limits         jsonb,                                   -- per-player AI limit overrides (phase 4)
  note           text,
  created_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete set null
);
create index if not exists entitlements_user on public.entitlements (user_id);

create table if not exists public.redemptions (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references auth.users (id) on delete cascade,
  license_key_id bigint references public.license_keys (id) on delete set null,
  ok             boolean not null,
  reason         text,                                    -- why it failed: invalid, used, expired, revoked, already
  at             timestamptz not null default now()
);
create index if not exists redemptions_user_at on public.redemptions (user_id, at desc);

create table if not exists public.devices (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  device_hash text not null,                              -- sha256 of the random ID kept in that browser
  label       text not null default 'Device',             -- e.g. "Chrome on macOS"; the admin can rename it
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  unique (user_id, device_hash)
);

-- When a player removed a device themselves (the 30-day rule).
create table if not exists public.device_unbinds (
  id      bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  label   text,
  at      timestamptz not null default now()
);

-- The admin's private note per account. Kept apart from profiles, which restart_player_numbers() rebuilds.
create table if not exists public.admin_notes (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  note       text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.admin_audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  admin_id    uuid,
  action      text not null,
  target_user uuid,
  details     jsonb
);

-- No direct access for anyone but the database owner: everything goes through the functions below.
do $$
declare t text;
begin
  foreach t in array array['license_keys', 'entitlements', 'redemptions', 'devices', 'device_unbinds', 'admin_notes', 'admin_audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ─── Helpers (not callable by players) ────────────────────────────────────────────────────────────────────────────

create or replace function public.tier_rank(tier text) returns int
  language sql immutable set search_path = '' as $$
  select case tier when 'developer' then 3 when 'pro' then 2 when 'beta' then 1 else 0 end
$$;

create or replace function public.is_admin() returns boolean
  language sql stable set search_path = '' as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false)
$$;

create or replace function public.require_admin() returns uuid
  language plpgsql stable set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

-- The entitlement that decides someone's tier right now, or no row for Free.
create or replace function public.current_entitlement(uid uuid) returns public.entitlements
  language sql stable security definer set search_path = '' as $$
  select e.* from public.entitlements e
  where e.user_id = uid and e.status = 'active' and e.starts_at <= now() and (e.ends_at is null or e.ends_at > now())
  order by public.tier_rank(e.tier) desc, e.max_devices desc, e.ends_at desc nulls first, e.id
  limit 1
$$;

-- A device's place among its account's devices (1 = first used).
create or replace function public.device_position(uid uuid, did bigint) returns bigint
  language sql stable security definer set search_path = '' as $$
  select n from (
    select id, row_number() over (order by first_seen, id) as n from public.devices where user_id = uid
  ) d where d.id = did
$$;

-- 'EARTH-ab12-…' → 'EARTHAB12…' (letters and digits only, upper case), or null when it is not a code at all.
create or replace function public.normalize_license_key(code text) returns text
  language sql immutable set search_path = '' as $$
  select case when c ~ '^EARTH[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{12}$' then c end
  from (select upper(regexp_replace(coalesce(code, ''), '[^A-Za-z0-9]', '', 'g')) as c) s
$$;

create or replace function public.license_key_hash(normalized text) returns text
  language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(normalized, 'UTF8')), 'hex')
$$;

-- 12 random characters from the 31 that cannot be mistaken for each other (no 0/O, 1/I/L): about 59 bits.
create or replace function public.random_license_key() returns text
  language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  body text := '';
  b int;
begin
  while length(body) < 12 loop
    b := get_byte(uuid_send(gen_random_uuid()), 0);
    if b < 248 then -- 248 = 31 × 8, so every character is equally likely
      body := body || substr(alphabet, b % 31 + 1, 1);
    end if;
  end loop;
  return 'EARTH-' || substr(body, 1, 4) || '-' || substr(body, 5, 4) || '-' || substr(body, 9, 4);
end $$;

create or replace function public.audit(action text, target uuid, details jsonb) returns void
  language sql volatile security definer set search_path = '' as $$
  insert into public.admin_audit_log (admin_id, action, target_user, details) values (auth.uid(), action, target, details)
$$;

-- What a player (or the admin, about a player) sees: tier, expiry and devices. For a player (`for_player`), a paid
-- tier applies only on a listed device within the limit; the admin's view has no "this device".
drop function if exists public.membership_of(uuid, bigint);
create or replace function public.membership_of(uid uuid, this_device bigint, for_player boolean default true) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare
  ent public.entitlements;
  lim int;
  last_unbind timestamptz;
begin
  ent := public.current_entitlement(uid);
  lim := case when ent.id is null then null else ent.max_devices end;
  select max(at) into last_unbind from public.device_unbinds where user_id = uid;
  return jsonb_build_object(
    'tier', coalesce(ent.tier, 'free'),
    'source', ent.source,
    'endsAt', ent.ends_at,
    'maxDevices', lim,
    'deviceActive', lim is null or (case when this_device is null then not for_player else public.device_position(uid, this_device) <= lim end),
    'nextUnbindAt', case when last_unbind > now() - interval '30 days' then last_unbind + interval '30 days' end,
    'devices', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'label', d.label, 'firstSeen', d.first_seen, 'lastSeen', d.last_seen,
        'thisDevice', d.id = this_device, 'active', lim is null or d.n <= lim
      ) order by d.n)
      from (select *, row_number() over (order by first_seen, id) as n from public.devices where user_id = uid) d
    ), '[]'::jsonb)
  );
end $$;

revoke execute on function public.tier_rank(text), public.current_entitlement(uuid), public.device_position(uuid, bigint),
  public.normalize_license_key(text), public.license_key_hash(text), public.random_license_key(),
  public.audit(text, uuid, jsonb), public.membership_of(uuid, bigint, boolean), public.require_admin()
  from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated;

-- ─── Player functions ────────────────────────────────────────────────────────────────────────────────────────────

-- Called when the app opens signed in: lists this device under the account (or updates when it was last seen)
-- and returns the membership. `device` is the browser's random ID; only its hash is kept.
create or replace function public.my_membership(device text default null, label text default null) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  did bigint;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if length(coalesce(device, '')) between 16 and 128 then
    update public.devices set last_seen = now()
    where user_id = uid and device_hash = encode(sha256(convert_to(device, 'UTF8')), 'hex')
    returning id into did;
    -- A new device is listed while the account has fewer than 10; past that it is not listed (and not counted).
    if did is null and (select count(*) from public.devices where user_id = uid) < 10 then
      insert into public.devices (user_id, device_hash, label)
      values (uid, encode(sha256(convert_to(device, 'UTF8')), 'hex'), left(coalesce(nullif(trim(label), ''), 'Device'), 60))
      on conflict (user_id, device_hash) do update set last_seen = now()
      returning id into did;
    end if;
  end if;
  return public.membership_of(uid, did);
end $$;

-- Redeems a license key for the signed-in player. Returns { ok: true, membership } or { ok: false, error }, where
-- error is one of: email (no confirmed email), locked (with retryAt), invalid, used, expired, revoked, already.
create or replace function public.redeem_license_key(code text, device text default null) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  normalized text := public.normalize_license_key(code);
  k public.license_keys;
  fails int;
  fifth timestamptz;
  failure text;
  did bigint;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users where id = uid and email_confirmed_at is not null and not coalesce(is_anonymous, false)) then
    return jsonb_build_object('ok', false, 'error', 'email');
  end if;

  -- Five failures in a row (since the last success) within 15 minutes pause redeeming until 15 minutes after the fifth.
  select count(*), max(at) into fails, fifth from (
    select at from public.redemptions
    where user_id = uid and not ok and at > now() - interval '15 minutes'
      and at > coalesce((select max(at) from public.redemptions where user_id = uid and ok), '-infinity')
    order by at desc limit 5
  ) f;
  if fails >= 5 then
    return jsonb_build_object('ok', false, 'error', 'locked', 'retryAt', fifth + interval '15 minutes');
  end if;

  if normalized is not null then
    select * into k from public.license_keys where code_hash = public.license_key_hash(normalized) for update;
  end if;
  failure := case
    when k.id is null then 'invalid'
    when k.revoked then 'revoked'
    when k.expires_at is not null and k.expires_at <= now() then 'expired'
    when exists (select 1 from public.redemptions where user_id = uid and license_key_id = k.id and ok) then 'already'
    when k.uses >= k.max_uses then 'used'
  end;
  if failure is not null then
    insert into public.redemptions (user_id, license_key_id, ok, reason) values (uid, k.id, false, failure);
    return jsonb_build_object('ok', false, 'error', failure);
  end if;

  update public.license_keys set uses = uses + 1 where id = k.id;
  insert into public.entitlements (user_id, tier, source, license_key_id, ends_at, max_devices)
  values (uid, k.tier, 'redeem', k.id, case when k.days is null then null else now() + make_interval(days => k.days) end, k.max_devices);
  insert into public.redemptions (user_id, license_key_id, ok) values (uid, k.id, true);

  if length(coalesce(device, '')) between 16 and 128 then
    select id into did from public.devices where user_id = uid and device_hash = encode(sha256(convert_to(device, 'UTF8')), 'hex');
  end if;
  return jsonb_build_object('ok', true, 'membership', public.membership_of(uid, did));
end $$;

-- Removes one of the player's devices (frees its place for another). Allowed once every 30 days, except for a
-- device that is waiting for a place anyway. Returns { ok, membership } or { ok: false, error: 'wait', retryAt }.
create or replace function public.remove_my_device(device_id bigint, device text default null) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  d public.devices;
  lim int;
  last_unbind timestamptz;
  did bigint;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  select * into d from public.devices where id = device_id and user_id = uid;
  if d.id is null then
    return jsonb_build_object('ok', false, 'error', 'missing');
  end if;
  lim := (public.current_entitlement(uid)).max_devices;
  if lim is not null and public.device_position(uid, d.id) <= lim then
    select max(at) into last_unbind from public.device_unbinds where user_id = uid;
    if last_unbind > now() - interval '30 days' then
      return jsonb_build_object('ok', false, 'error', 'wait', 'retryAt', last_unbind + interval '30 days');
    end if;
    insert into public.device_unbinds (user_id, label) values (uid, d.label);
  end if;
  delete from public.devices where id = d.id;
  if length(coalesce(device, '')) between 16 and 128 then
    select id into did from public.devices where user_id = uid and device_hash = encode(sha256(convert_to(device, 'UTF8')), 'hex');
  end if;
  return jsonb_build_object('ok', true, 'membership', public.membership_of(uid, did));
end $$;

revoke execute on function public.my_membership(text, text), public.redeem_license_key(text, text),
  public.remove_my_device(bigint, text) from public, anon;
grant execute on function public.my_membership(text, text), public.redeem_license_key(text, text),
  public.remove_my_device(bigint, text) to authenticated;

-- ─── Admin functions (each checks the admin role and writes the audit log) ───────────────────────────────────────

create or replace function public.admin_list_users() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', u.id, 'email', u.email, 'playerNo', p.player_no, 'note', n.note,
      'createdAt', u.created_at, 'lastSignInAt', u.last_sign_in_at, 'confirmed', u.email_confirmed_at is not null,
      'tier', coalesce(e.tier, 'free'), 'entitlementId', e.id, 'source', e.source, 'endsAt', e.ends_at,
      'maxDevices', e.max_devices,
      'devices', (select count(*) from public.devices d where d.user_id = u.id),
      'failedRedeems24h', (select count(*) from public.redemptions r where r.user_id = u.id and not r.ok and r.at > now() - interval '24 hours')
    ) order by p.player_no nulls last, u.created_at)
    from auth.users u
    left join public.profiles p on p.user_id = u.id
    left join public.admin_notes n on n.user_id = u.id
    left join lateral (select * from public.current_entitlement(u.id)) e on true
    where not coalesce(u.is_anonymous, false)
  ), '[]'::jsonb);
end $$;

create or replace function public.admin_user_detail(target uuid) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return jsonb_build_object(
    'membership', public.membership_of(target, null, false),
    'entitlements', coalesce((select jsonb_agg(to_jsonb(e) order by e.created_at desc) from public.entitlements e where e.user_id = target), '[]'::jsonb),
    'redemptions', coalesce((
      select jsonb_agg(jsonb_build_object('at', r.at, 'ok', r.ok, 'reason', r.reason, 'hint', k.hint) order by r.at desc)
      from (select * from public.redemptions where user_id = target order by at desc limit 50) r
      left join public.license_keys k on k.id = r.license_key_id
    ), '[]'::jsonb),
    'unbinds', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'label', label) order by at desc) from public.device_unbinds where user_id = target), '[]'::jsonb)
  );
end $$;

-- Gives a player a tier. days null = permanent.
create or replace function public.admin_grant(target uuid, tier text, days int default null, max_devices int default 1, note text default null) returns bigint
  language plpgsql volatile security definer set search_path = '' as $$
declare
  admin uuid := public.require_admin();
  new_id bigint;
begin
  insert into public.entitlements (user_id, tier, source, ends_at, max_devices, note, created_by)
  values (target, tier, 'admin', case when days is null then null else now() + make_interval(days => days) end, max_devices, note, admin)
  returning id into new_id;
  perform public.audit('grant', target, jsonb_build_object('entitlement', new_id, 'tier', tier, 'days', days, 'maxDevices', max_devices, 'note', note));
  return new_id;
end $$;

-- Changes an entitlement: any of tier, end date (clear_end makes it permanent), status, device count.
create or replace function public.admin_update_entitlement(
  entitlement_id bigint, new_tier text default null, new_ends_at timestamptz default null, clear_end boolean default false,
  new_status text default null, new_max_devices int default null
) returns void
  language plpgsql volatile security definer set search_path = '' as $$
declare
  before public.entitlements;
  after public.entitlements;
begin
  perform public.require_admin();
  select * into before from public.entitlements where id = entitlement_id for update;
  if before.id is null then
    raise exception 'No such entitlement';
  end if;
  update public.entitlements set
    tier = coalesce(new_tier, tier),
    ends_at = case when clear_end then null else coalesce(new_ends_at, ends_at) end,
    status = coalesce(new_status, status),
    max_devices = coalesce(new_max_devices, max_devices)
  where id = entitlement_id
  returning * into after;
  perform public.audit('update_entitlement', before.user_id, jsonb_build_object(
    'entitlement', entitlement_id,
    'before', jsonb_build_object('tier', before.tier, 'endsAt', before.ends_at, 'status', before.status, 'maxDevices', before.max_devices),
    'after', jsonb_build_object('tier', after.tier, 'endsAt', after.ends_at, 'status', after.status, 'maxDevices', after.max_devices)
  ));
end $$;

-- Removes one device (device_id) or all of a player's devices (device_id null). No 30-day rule for the admin.
create or replace function public.admin_reset_devices(target uuid, device_id bigint default null) returns int
  language plpgsql volatile security definer set search_path = '' as $$
declare
  removed int;
begin
  perform public.require_admin();
  delete from public.devices where user_id = target and (device_id is null or id = device_id);
  get diagnostics removed = row_count;
  perform public.audit('reset_devices', target, jsonb_build_object('device', device_id, 'removed', removed));
  return removed;
end $$;

create or replace function public.admin_rename_device(device_id bigint, new_label text) returns void
  language plpgsql volatile security definer set search_path = '' as $$
declare
  owner uuid;
begin
  perform public.require_admin();
  update public.devices set label = left(trim(new_label), 60) where id = device_id returning user_id into owner;
  perform public.audit('rename_device', owner, jsonb_build_object('device', device_id, 'label', new_label));
end $$;

create or replace function public.admin_set_note(target uuid, note text) returns void
  language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.require_admin();
  if nullif(trim(note), '') is null then
    delete from public.admin_notes where user_id = target;
  else
    insert into public.admin_notes (user_id, note) values (target, trim(note))
    on conflict (user_id) do update set note = excluded.note, updated_at = now();
  end if;
  perform public.audit('set_note', target, jsonb_build_object('note', note));
end $$;

-- Makes `how_many` new codes and returns them. This is the only time they exist in readable form.
create or replace function public.admin_create_license_keys(
  how_many int, tier text, days int default null, max_devices int default 1, max_uses int default 1,
  expires_at timestamptz default null, note text default null
) returns setof text
  language plpgsql volatile security definer set search_path = '' as $$
declare
  admin uuid := public.require_admin();
  code text;
  made int := 0;
begin
  if how_many not between 1 and 200 then
    raise exception 'Make between 1 and 200 codes at a time';
  end if;
  while made < how_many loop
    code := public.random_license_key();
    begin
      insert into public.license_keys (code_hash, hint, tier, days, max_devices, max_uses, expires_at, note, created_by)
      values (public.license_key_hash(public.normalize_license_key(code)), right(code, 4), tier, days, max_devices, max_uses, expires_at, note, admin);
    exception when unique_violation then
      continue; -- astronomically unlikely; make another
    end;
    made := made + 1;
    return next code;
  end loop;
  perform public.audit('create_license_keys', null, jsonb_build_object(
    'count', how_many, 'tier', tier, 'days', days, 'maxDevices', max_devices, 'maxUses', max_uses, 'expiresAt', expires_at, 'note', note));
end $$;

create or replace function public.admin_list_license_keys() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', k.id, 'hint', k.hint, 'tier', k.tier, 'days', k.days, 'maxDevices', k.max_devices, 'maxUses', k.max_uses,
      'uses', k.uses, 'expiresAt', k.expires_at, 'revoked', k.revoked, 'note', k.note, 'createdAt', k.created_at,
      'redeemedBy', (
        select coalesce(jsonb_agg(coalesce('#' || lpad(p.player_no::text, 4, '0'), u.email) order by r.at), '[]'::jsonb)
        from public.redemptions r join auth.users u on u.id = r.user_id left join public.profiles p on p.user_id = r.user_id
        where r.license_key_id = k.id and r.ok
      )
    ) order by k.created_at desc, k.id desc)
    from public.license_keys k
  ), '[]'::jsonb);
end $$;

-- Stops a code from being redeemed. Tiers already given by it stay (change those on the player).
create or replace function public.admin_revoke_license_key(key_id bigint) returns void
  language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.require_admin();
  update public.license_keys set revoked = true where id = key_id;
  perform public.audit('revoke_license_key', null, jsonb_build_object('key', key_id));
end $$;

create or replace function public.admin_audit_log_recent(how_many int default 100) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'admin', au.email, 'target', tu.email,
      'targetPlayerNo', p.player_no, 'details', a.details) order by a.at desc, a.id desc)
    from (select * from public.admin_audit_log order by at desc, id desc limit least(how_many, 500)) a
    left join auth.users au on au.id = a.admin_id
    left join auth.users tu on tu.id = a.target_user
    left join public.profiles p on p.user_id = a.target_user
  ), '[]'::jsonb);
end $$;

-- The admin console's button for restart_player_numbers() (see that migration): renumbers from #0001.
create or replace function public.admin_restart_player_numbers() returns bigint
  language plpgsql volatile security definer set search_path = '' as $$
declare
  numbered bigint;
begin
  perform public.require_admin();
  numbered := public.restart_player_numbers();
  perform public.audit('restart_player_numbers', null, jsonb_build_object('numbered', numbered));
  return numbered;
end $$;

revoke execute on function
  public.admin_list_users(), public.admin_user_detail(uuid), public.admin_grant(uuid, text, int, int, text),
  public.admin_update_entitlement(bigint, text, timestamptz, boolean, text, int), public.admin_reset_devices(uuid, bigint),
  public.admin_rename_device(bigint, text), public.admin_set_note(uuid, text),
  public.admin_create_license_keys(int, text, int, int, int, timestamptz, text), public.admin_list_license_keys(),
  public.admin_revoke_license_key(bigint), public.admin_audit_log_recent(int), public.admin_restart_player_numbers()
  from public, anon;
grant execute on function
  public.admin_list_users(), public.admin_user_detail(uuid), public.admin_grant(uuid, text, int, int, text),
  public.admin_update_entitlement(bigint, text, timestamptz, boolean, text, int), public.admin_reset_devices(uuid, bigint),
  public.admin_rename_device(bigint, text), public.admin_set_note(uuid, text),
  public.admin_create_license_keys(int, text, int, int, int, timestamptz, text), public.admin_list_license_keys(),
  public.admin_revoke_license_key(bigint), public.admin_audit_log_recent(int), public.admin_restart_player_numbers()
  to authenticated;

-- ─── Making yourself the admin (run once in the SQL editor, with your own email) ─────────────────────────────────
--
--   update auth.users set raw_app_meta_data = raw_app_meta_data || '{"role": "admin"}' where email = 'you@example.com';
--
-- Then sign out and in again in the app, so the new role is in your session. Players cannot change app_metadata.

-- ---------------------------------------------------------------------------------------------------
-- Hosted Game Master (roadmap phase 4): Earth Online AI, paid for by the owner, limited by tier.
--
-- * The server function `game-master` (supabase/functions/game-master) asks ai_begin() whether a request may go
--   ahead, calls OpenAI, then records the token counts with ai_finish(). Both run with the service role only, so a
--   player cannot fake their own usage. Journals are never stored: ai_usage holds counts and cost, nothing else.
-- * Limits, models and prices live in ai_settings.config, editable in the admin console without a code change.
--   Developer entitlements can override any limit through entitlements.limits.
-- * "Per week" means the last 7 days (the server cannot trust a week start sent by the browser); "per month" is
--   the calendar month in UTC. Requests that failed do not count against the limits.
-- * A paid tier applies only on one of the account's first `max_devices` devices; elsewhere the Free limits apply.
-- * The whole site stops for the rest of the UTC day once its AI cost reaches dailyStopUsd, and the admin console
--   warns from dailyNotifyUsd. Players who use their own API key are not affected by any of this.
--
-- Builds on 20261231_memberships.sql. Safe to run more than once. Also appended to supabase/schema.sql.

create table if not exists public.ai_settings (
  id         int primary key default 1 check (id = 1),
  config     jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.ai_settings (id, config) values (1, '{
  "enabled": true,
  "models": {
    "luna":  { "id": "gpt-6-luna",    "input": 0.10, "output": 0.50, "reasoning": "none" },
    "terra": { "id": "gpt-6.1-terra", "input": 1.00, "output": 5.00, "reasoning": "none" }
  },
  "tiers": {
    "free":      { "checkin": 2,  "quests": 1,  "rules": 10,  "chars": 3000,  "interval": 10, "concurrent": 1, "monthlyCost": 0.05, "maxOutput": 1000, "model": "luna" },
    "beta":      { "checkin": 10, "quests": 5,  "rules": 50,  "chars": 10000, "interval": 5,  "concurrent": 1, "monthlyCost": 0.50, "maxOutput": 1000, "model": "luna" },
    "pro":       { "checkin": 20, "quests": 10, "rules": 100, "chars": 10000, "interval": 3,  "concurrent": 2, "monthlyCost": 1.00, "maxOutput": 1000, "model": "terra", "fallback": "luna" },
    "developer": { "checkin": 50, "quests": 25, "rules": 200, "chars": 20000, "interval": 2,  "concurrent": 3, "monthlyCost": 5.00, "maxOutput": 2000, "model": "terra", "fallback": "luna" }
  },
  "promptOverhead": 12000,
  "ipPerDay": 30,
  "dailyNotifyUsd": 5,
  "dailyStopUsd": 10
}') on conflict (id) do nothing;

create table if not exists public.ai_usage (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references auth.users (id) on delete cascade,
  kind          text not null check (kind in ('checkin', 'quests', 'rules')),
  tier          text not null,
  model         text not null,
  input_price   numeric not null,                 -- dollars per million tokens when the request was made
  output_price  numeric not null,
  status        text not null default 'running' check (status in ('running', 'ok', 'error')),
  input_tokens  int,
  output_tokens int,
  cost_usd      numeric not null default 0,
  ip_hash       text,                             -- sha256 of the IP address and the UTC day: counts per IP, nothing more
  started_at    timestamptz not null default now(),
  finished_at   timestamptz
);
create index if not exists ai_usage_user_started on public.ai_usage (user_id, started_at desc);
create index if not exists ai_usage_started on public.ai_usage (started_at);
create index if not exists ai_usage_ip on public.ai_usage (ip_hash, started_at);

-- Accounts the admin has stopped from using the hosted AI (their own key still works).
create table if not exists public.ai_blocks (
  user_id uuid primary key references auth.users (id) on delete cascade,
  reason  text,
  at      timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['ai_settings', 'ai_usage', 'ai_blocks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ─── Helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────

-- Lists a device under an account (if it has fewer than 10) or marks it seen; returns its id, or null.
create or replace function public.register_device(uid uuid, device text, label text default null) returns bigint
  language plpgsql volatile security definer set search_path = '' as $$
declare
  hash text;
  did bigint;
begin
  if length(coalesce(device, '')) not between 16 and 128 then
    return null;
  end if;
  hash := encode(sha256(convert_to(device, 'UTF8')), 'hex');
  update public.devices set last_seen = now() where user_id = uid and device_hash = hash returning id into did;
  if did is null and (select count(*) from public.devices where user_id = uid) < 10 then
    insert into public.devices (user_id, device_hash, label)
    values (uid, hash, left(coalesce(nullif(trim(label), ''), 'Device'), 60))
    on conflict (user_id, device_hash) do update set last_seen = now()
    returning id into did;
  end if;
  return did;
end $$;

-- my_membership now shares register_device.
create or replace function public.my_membership(device text default null, label text default null) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  return public.membership_of(uid, public.register_device(uid, device, label));
end $$;

create or replace function public.ai_config() returns jsonb
  language sql stable security definer set search_path = '' as $$
  select config from public.ai_settings where id = 1
$$;

-- The tier and limits that apply to `uid` on `device` right now: a paid tier off its devices falls back to Free.
create or replace function public.ai_limits(uid uuid, device text) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare
  cfg jsonb := public.ai_config();
  ent public.entitlements := public.current_entitlement(uid);
  tier text := coalesce(ent.tier, 'free');
  did bigint;
  waiting boolean := false;
  limits jsonb;
begin
  if ent.id is not null then
    did := public.register_device(uid, device, null);
    if did is null or public.device_position(uid, did) > ent.max_devices then
      tier := 'free';
      waiting := true;
    end if;
  end if;
  limits := coalesce(cfg -> 'tiers' -> tier, cfg -> 'tiers' -> 'free');
  if tier = ent.tier and ent.limits is not null then
    limits := limits || ent.limits;
  end if;
  return jsonb_build_object('tier', tier, 'deviceWaiting', waiting, 'limits', limits);
end $$;

create or replace function public.ai_site_cost_today() returns numeric
  language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cost_usd), 0) from public.ai_usage where started_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'
$$;

create or replace function public.ai_month_start() returns timestamptz
  language sql stable set search_path = '' as $$
  select date_trunc('month', now() at time zone 'utc') at time zone 'utc'
$$;

-- Usage counted against the limits: requests that are running or went through.
create or replace function public.ai_used(uid uuid, what text, since timestamptz) returns int
  language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.ai_usage
  where user_id = uid and kind = what and started_at >= since and status in ('running', 'ok')
$$;

create or replace function public.ai_month_cost(uid uuid) returns numeric
  language sql stable security definer set search_path = '' as $$
  select coalesce(sum(cost_usd), 0) from public.ai_usage where user_id = uid and started_at >= public.ai_month_start()
$$;

-- What the player sees in Settings, and what comes back with every reply.
create or replace function public.ai_usage_summary(uid uuid, device text) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare
  cfg jsonb := public.ai_config();
  l jsonb := public.ai_limits(uid, device);
  lim jsonb := l -> 'limits';
  week_ago timestamptz := now() - interval '7 days';
  over_cost boolean := public.ai_month_cost(uid) >= (lim ->> 'monthlyCost')::numeric;
  oldest timestamptz;
begin
  return jsonb_build_object(
    'tier', l ->> 'tier',
    'deviceWaiting', (l ->> 'deviceWaiting')::boolean,
    'enabled', coalesce((cfg ->> 'enabled')::boolean, false),
    'sitePaused', public.ai_site_cost_today() >= (cfg ->> 'dailyStopUsd')::numeric,
    'blocked', exists (select 1 from public.ai_blocks where user_id = uid),
    'model', case when over_cost and lim ? 'fallback' then lim ->> 'fallback' else lim ->> 'model' end,
    'costCapReached', over_cost and not (lim ? 'fallback'),
    'chars', (lim ->> 'chars')::int,
    'limits', jsonb_build_object('checkin', (lim ->> 'checkin')::int, 'quests', (lim ->> 'quests')::int, 'rules', (lim ->> 'rules')::int),
    'used', jsonb_build_object(
      'checkin', public.ai_used(uid, 'checkin', week_ago),
      'quests', public.ai_used(uid, 'quests', week_ago),
      'rules', public.ai_used(uid, 'rules', public.ai_month_start())
    ),
    -- When the oldest counted check-in / quest request leaves the 7-day window.
    'nextFree', jsonb_build_object(
      'checkin', (select min(started_at) + interval '7 days' from public.ai_usage where user_id = uid and kind = 'checkin' and started_at >= week_ago and status in ('running', 'ok')),
      'quests', (select min(started_at) + interval '7 days' from public.ai_usage where user_id = uid and kind = 'quests' and started_at >= week_ago and status in ('running', 'ok')),
      'rules', public.ai_month_start() + interval '1 month'
    )
  );
end $$;

revoke execute on function public.register_device(uuid, text, text), public.ai_config(), public.ai_limits(uuid, text),
  public.ai_site_cost_today(), public.ai_month_start(), public.ai_used(uuid, text, timestamptz), public.ai_month_cost(uuid),
  public.ai_usage_summary(uuid, text)
  from public, anon, authenticated;

-- ─── The server function's two calls (service role only) ─────────────────────────────────────────────────────────

-- Decides whether a request may go ahead. Returns { ok: true, usageId, model, reasoning, maxOutput, tier } or
-- { ok: false, error, … } where error is one of: disabled, site_paused, blocked, too_long, limit (with resetAt),
-- too_soon (retryAt), busy, ip, cost.
create or replace function public.ai_begin(uid uuid, kind text, device text, chars int, ip_hash text) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare
  cfg jsonb := public.ai_config();
  l jsonb;
  lim jsonb;
  tier text;
  model_key text;
  model jsonb;
  last_start timestamptz;
  since timestamptz;
  used int;
  new_id bigint;
begin
  if kind not in ('checkin', 'quests', 'rules') then
    raise exception 'Unknown kind %', kind;
  end if;
  if not coalesce((cfg ->> 'enabled')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'disabled');
  end if;
  if public.ai_site_cost_today() >= (cfg ->> 'dailyStopUsd')::numeric then
    return jsonb_build_object('ok', false, 'error', 'site_paused');
  end if;
  if exists (select 1 from public.ai_blocks where user_id = uid) then
    return jsonb_build_object('ok', false, 'error', 'blocked');
  end if;

  -- Serialise this account's requests so the counts below can't be raced.
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));

  l := public.ai_limits(uid, device);
  lim := l -> 'limits';
  tier := l ->> 'tier';

  if chars > (lim ->> 'chars')::int + coalesce((cfg ->> 'promptOverhead')::int, 12000) then
    return jsonb_build_object('ok', false, 'error', 'too_long', 'chars', (lim ->> 'chars')::int, 'tier', tier);
  end if;

  since := case when kind = 'rules' then public.ai_month_start() else now() - interval '7 days' end;
  used := public.ai_used(uid, kind, since);
  if used >= (lim ->> kind)::int then
    return jsonb_build_object('ok', false, 'error', 'limit', 'kind', kind, 'limit', (lim ->> kind)::int, 'tier', tier,
      'deviceWaiting', (l ->> 'deviceWaiting')::boolean,
      'resetAt', case when kind = 'rules' then public.ai_month_start() + interval '1 month' else (
        select min(started_at) + interval '7 days' from public.ai_usage
        where ai_usage.user_id = uid and ai_usage.kind = ai_begin.kind and ai_usage.started_at >= since and ai_usage.status in ('running', 'ok')) end);
  end if;

  select max(started_at) into last_start from public.ai_usage where user_id = uid;
  if last_start > now() - make_interval(secs => (lim ->> 'interval')::int) then
    return jsonb_build_object('ok', false, 'error', 'too_soon', 'retryAt', last_start + make_interval(secs => (lim ->> 'interval')::int));
  end if;

  -- Requests still running after two minutes are treated as failed.
  update public.ai_usage set status = 'error', finished_at = now()
  where user_id = uid and status = 'running' and started_at < now() - interval '2 minutes';
  if (select count(*) from public.ai_usage where user_id = uid and status = 'running') >= (lim ->> 'concurrent')::int then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;

  if ip_hash is not null and (select count(*) from public.ai_usage
      where ai_usage.ip_hash = ai_begin.ip_hash and started_at >= now() - interval '1 day') >= (cfg ->> 'ipPerDay')::int then
    return jsonb_build_object('ok', false, 'error', 'ip');
  end if;

  model_key := lim ->> 'model';
  if public.ai_month_cost(uid) >= (lim ->> 'monthlyCost')::numeric then
    if lim ? 'fallback' then
      model_key := lim ->> 'fallback';
    else
      return jsonb_build_object('ok', false, 'error', 'cost', 'tier', tier, 'resetAt', public.ai_month_start() + interval '1 month');
    end if;
  end if;
  model := cfg -> 'models' -> model_key;
  if model is null then
    raise exception 'ai_settings names no model %', model_key;
  end if;

  insert into public.ai_usage (user_id, kind, tier, model, input_price, output_price, ip_hash)
  values (uid, kind, tier, model ->> 'id', (model ->> 'input')::numeric, (model ->> 'output')::numeric, ip_hash)
  returning id into new_id;
  return jsonb_build_object('ok', true, 'usageId', new_id, 'tier', tier, 'model', model ->> 'id',
    'reasoning', model ->> 'reasoning', 'maxOutput', (lim ->> 'maxOutput')::int);
end $$;

-- Records how a request ended and what it cost. Returns the cost in dollars.
create or replace function public.ai_finish(usage_id bigint, input_tokens int, output_tokens int, ok boolean) returns numeric
  language plpgsql volatile security definer set search_path = '' as $$
declare
  cost numeric;
begin
  update public.ai_usage set
    status = case when ok then 'ok' else 'error' end,
    input_tokens = coalesce(ai_finish.input_tokens, 0),
    output_tokens = coalesce(ai_finish.output_tokens, 0),
    cost_usd = (coalesce(ai_finish.input_tokens, 0) * input_price + coalesce(ai_finish.output_tokens, 0) * output_price) / 1000000,
    finished_at = now()
  where id = usage_id and status = 'running'
  returning cost_usd into cost;
  return coalesce(cost, 0);
end $$;

revoke execute on function public.ai_begin(uuid, text, text, int, text), public.ai_finish(bigint, int, int, boolean)
  from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ai_begin(uuid, text, text, int, text), public.ai_finish(bigint, int, int, boolean),
      public.ai_usage_summary(uuid, text) to service_role;
  end if;
end $$;

-- ─── Player ──────────────────────────────────────────────────────────────────────────────────────────────────────

create or replace function public.my_ai_usage(device text default null) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  return public.ai_usage_summary(auth.uid(), device);
end $$;
revoke execute on function public.my_ai_usage(text) from public, anon;
grant execute on function public.my_ai_usage(text) to authenticated;

-- ─── Admin ───────────────────────────────────────────────────────────────────────────────────────────────────────

create or replace function public.admin_ai_settings() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return public.ai_config();
end $$;

-- Replaces the whole config. Checks its shape so a typo can't switch the AI off by accident.
create or replace function public.admin_set_ai_settings(config jsonb) returns void
  language plpgsql volatile security definer set search_path = '' as $$
declare
  before jsonb;
  t text;
  f text;
begin
  perform public.require_admin();
  if jsonb_typeof(config -> 'models') <> 'object' or jsonb_typeof(config -> 'tiers') <> 'object' then
    raise exception 'The settings need "models" and "tiers"';
  end if;
  foreach t in array array['free', 'beta', 'pro', 'developer'] loop
    foreach f in array array['checkin', 'quests', 'rules', 'chars', 'interval', 'concurrent', 'monthlyCost', 'maxOutput'] loop
      if jsonb_typeof(config -> 'tiers' -> t -> f) <> 'number' then
        raise exception 'tiers.%.% must be a number', t, f;
      end if;
    end loop;
    if not (config -> 'models') ? (config -> 'tiers' -> t ->> 'model') then
      raise exception 'tiers.%.model names no model in "models"', t;
    end if;
  end loop;
  foreach f in array array['promptOverhead', 'ipPerDay', 'dailyNotifyUsd', 'dailyStopUsd'] loop
    if jsonb_typeof(config -> f) <> 'number' then
      raise exception '% must be a number', f;
    end if;
  end loop;
  select s.config into before from public.ai_settings s where id = 1;
  update public.ai_settings set config = admin_set_ai_settings.config, updated_at = now() where id = 1;
  perform public.audit('set_ai_settings', null, jsonb_build_object('before', before, 'after', config));
end $$;

create or replace function public.admin_set_ai_blocked(target uuid, blocked boolean, reason text default null) returns void
  language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.require_admin();
  if blocked then
    insert into public.ai_blocks (user_id, reason) values (target, reason)
    on conflict (user_id) do update set reason = excluded.reason, at = now();
  else
    delete from public.ai_blocks where user_id = target;
  end if;
  perform public.audit(case when blocked then 'block_ai' else 'unblock_ai' end, target, jsonb_build_object('reason', reason));
end $$;

-- Costs and the warnings from roadmap §5.3 (only warnings: nothing here pauses anyone).
create or replace function public.admin_ai_overview() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := public.ai_config();
  today numeric := public.ai_site_cost_today();
begin
  perform public.require_admin();
  return jsonb_build_object(
    'today', today,
    'month', (select coalesce(sum(cost_usd), 0) from public.ai_usage where started_at >= public.ai_month_start()),
    'requestsToday', (select count(*) from public.ai_usage where started_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'),
    'notifyAt', (cfg ->> 'dailyNotifyUsd')::numeric,
    'stopAt', (cfg ->> 'dailyStopUsd')::numeric,
    'sitePaused', today >= (cfg ->> 'dailyStopUsd')::numeric,
    'enabled', coalesce((cfg ->> 'enabled')::boolean, false),
    'topUsers', coalesce((
      select jsonb_agg(x order by (x ->> 'cost')::numeric desc) from (
        select jsonb_build_object('email', u.email, 'playerNo', p.player_no, 'cost', sum(a.cost_usd), 'requests', count(*)) as x
        from public.ai_usage a join auth.users u on u.id = a.user_id left join public.profiles p on p.user_id = a.user_id
        where a.started_at >= public.ai_month_start()
        group by u.email, p.player_no
        order by sum(a.cost_usd) desc limit 20
      ) t
    ), '[]'::jsonb),
    'alerts', coalesce((
      select jsonb_agg(alert) from (
        select jsonb_build_object('kind', 'site_cost', 'text', format('Site AI cost today is $%s (warning from $%s, stop at $%s)',
          round(today, 2), cfg ->> 'dailyNotifyUsd', cfg ->> 'dailyStopUsd')) as alert
        where today >= (cfg ->> 'dailyNotifyUsd')::numeric
        union all
        select jsonb_build_object('kind', 'burst', 'email', u.email, 'text', format('%s hosted AI requests in the last hour', count(*)))
        from public.ai_usage a join auth.users u on u.id = a.user_id
        where a.started_at > now() - interval '1 hour' group by u.email having count(*) > 20
        union all
        select jsonb_build_object('kind', 'day_cost', 'email', u.email, 'text', format('$%s of AI today, over half of the %s monthly cap', round(sum(a.cost_usd), 3), coalesce(e.tier, 'free')))
        from public.ai_usage a join auth.users u on u.id = a.user_id
        left join lateral (select * from public.current_entitlement(u.id)) e on true
        where a.started_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'
        group by u.email, e.tier
        having sum(a.cost_usd) > 0.5 * (cfg -> 'tiers' -> coalesce(e.tier, 'free') ->> 'monthlyCost')::numeric
        union all
        select jsonb_build_object('kind', 'devices', 'email', u.email, 'text', format('%s new devices in 24 hours', count(*)))
        from public.devices d join auth.users u on u.id = d.user_id
        left join lateral (select * from public.current_entitlement(u.id)) e on true
        where d.first_seen > now() - interval '24 hours'
        group by u.email, e.max_devices having count(*) > 2 * coalesce(e.max_devices, 1)
        union all
        select jsonb_build_object('kind', 'shared_code', 'text', format('Code …%s tried by %s accounts in 24 hours', k.hint, count(distinct r.user_id)))
        from public.redemptions r join public.license_keys k on k.id = r.license_key_id
        where r.at > now() - interval '24 hours' group by k.hint having count(distinct r.user_id) >= 3
      ) alerts
    ), '[]'::jsonb)
  );
end $$;

-- The players list gains this month's AI cost, last-7-day requests and whether the AI is blocked for them.
create or replace function public.admin_list_users() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', u.id, 'email', u.email, 'playerNo', p.player_no, 'note', n.note,
      'createdAt', u.created_at, 'lastSignInAt', u.last_sign_in_at, 'confirmed', u.email_confirmed_at is not null,
      'tier', coalesce(e.tier, 'free'), 'entitlementId', e.id, 'source', e.source, 'endsAt', e.ends_at,
      'maxDevices', e.max_devices,
      'devices', (select count(*) from public.devices d where d.user_id = u.id),
      'failedRedeems24h', (select count(*) from public.redemptions r where r.user_id = u.id and not r.ok and r.at > now() - interval '24 hours'),
      'aiCostMonth', public.ai_month_cost(u.id),
      'aiRequests7d', (select count(*) from public.ai_usage a where a.user_id = u.id and a.started_at > now() - interval '7 days'),
      'aiBlocked', exists (select 1 from public.ai_blocks b where b.user_id = u.id)
    ) order by p.player_no nulls last, u.created_at)
    from auth.users u
    left join public.profiles p on p.user_id = u.id
    left join public.admin_notes n on n.user_id = u.id
    left join lateral (select * from public.current_entitlement(u.id)) e on true
    where not coalesce(u.is_anonymous, false)
  ), '[]'::jsonb);
end $$;

revoke execute on function public.admin_ai_settings(), public.admin_set_ai_settings(jsonb),
  public.admin_set_ai_blocked(uuid, boolean, text), public.admin_ai_overview() from public, anon;
grant execute on function public.admin_ai_settings(), public.admin_set_ai_settings(jsonb),
  public.admin_set_ai_blocked(uuid, boolean, text), public.admin_ai_overview() to authenticated;

-- ---------------------------------------------------------------------------------------------------

-- Guests and email warnings for Earth Online AI (builds on 20270101_hosted_ai.sql).
--
-- * Guests: a player who hasn't signed in gets an anonymous Supabase account the first time they ask Earth Online AI
--   (the app keeps it in its own session, apart from sync). Anonymous accounts get the "guest" tier, whatever else
--   they have: a small allowance that the admin console can change. They have no player number and cannot redeem
--   codes. The per-IP and daily site caps still apply; there is no human check (the owner's choice).
-- * Warnings by email: ai_alerts() lists the warnings the admin console shows (roadmap §5.3) plus "site paused". The
--   ai-alerts server function, called every 10 minutes by pg_cron (20270101_hosted_ai_alert_schedule.sql), emails the
--   ones not yet sent today and records them in ai_alert_log, so each warning is mailed at most once per UTC day.
--
-- Safe to run more than once. Also appended to supabase/schema.sql.

update public.ai_settings
set config = jsonb_set(config, '{tiers,guest}',
  '{ "checkin": 1, "quests": 1, "rules": 3, "chars": 3000, "interval": 15, "concurrent": 1, "monthlyCost": 0.02, "maxOutput": 1000, "model": "luna" }')
where id = 1 and not (config -> 'tiers') ? 'guest';

-- Anonymous accounts always get the guest tier; everyone else as before.
create or replace function public.ai_limits(uid uuid, device text) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare
  cfg jsonb := public.ai_config();
  ent public.entitlements;
  tier text;
  did bigint;
  waiting boolean := false;
  limits jsonb;
begin
  if exists (select 1 from auth.users where id = uid and coalesce(is_anonymous, false)) then
    return jsonb_build_object('tier', 'guest', 'deviceWaiting', false,
      'limits', coalesce(cfg -> 'tiers' -> 'guest', cfg -> 'tiers' -> 'free'));
  end if;
  ent := public.current_entitlement(uid);
  tier := coalesce(ent.tier, 'free');
  if ent.id is not null then
    did := public.register_device(uid, device, null);
    if did is null or public.device_position(uid, did) > ent.max_devices then
      tier := 'free';
      waiting := true;
    end if;
  end if;
  limits := coalesce(cfg -> 'tiers' -> tier, cfg -> 'tiers' -> 'free');
  if tier = ent.tier and ent.limits is not null then
    limits := limits || ent.limits;
  end if;
  return jsonb_build_object('tier', tier, 'deviceWaiting', waiting, 'limits', limits);
end $$;

-- The settings check now covers the guest tier too.
create or replace function public.admin_set_ai_settings(config jsonb) returns void
  language plpgsql volatile security definer set search_path = '' as $$
declare
  before jsonb;
  t text;
  f text;
begin
  perform public.require_admin();
  if jsonb_typeof(config -> 'models') <> 'object' or jsonb_typeof(config -> 'tiers') <> 'object' then
    raise exception 'The settings need "models" and "tiers"';
  end if;
  foreach t in array array['guest', 'free', 'beta', 'pro', 'developer'] loop
    foreach f in array array['checkin', 'quests', 'rules', 'chars', 'interval', 'concurrent', 'monthlyCost', 'maxOutput'] loop
      if jsonb_typeof(config -> 'tiers' -> t -> f) <> 'number' then
        raise exception 'tiers.%.% must be a number', t, f;
      end if;
    end loop;
    if not (config -> 'models') ? (config -> 'tiers' -> t ->> 'model') then
      raise exception 'tiers.%.model names no model in "models"', t;
    end if;
  end loop;
  foreach f in array array['promptOverhead', 'ipPerDay', 'dailyNotifyUsd', 'dailyStopUsd'] loop
    if jsonb_typeof(config -> f) <> 'number' then
      raise exception '% must be a number', f;
    end if;
  end loop;
  select s.config into before from public.ai_settings s where id = 1;
  update public.ai_settings set config = admin_set_ai_settings.config, updated_at = now() where id = 1;
  perform public.audit('set_ai_settings', null, jsonb_build_object('before', before, 'after', config));
end $$;

-- How a player is named in warnings and lists: their email, or "guest" and the start of their account id.
create or replace function public.ai_who(uid uuid) returns text
  language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(u.email, ''), 'guest ' || left(u.id::text, 8)) from auth.users u where u.id = uid
$$;

-- Every warning that holds right now. `key` identifies it for the once-a-day email.
create or replace function public.ai_alerts() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := public.ai_config();
  today numeric := public.ai_site_cost_today();
  day_start timestamptz := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
begin
  return coalesce((
    select jsonb_agg(alert) from (
      select jsonb_build_object('kind', 'site_paused', 'key', 'site_paused',
        'text', format('Earth Online AI is paused for the rest of today (UTC): today''s cost $%s reached the $%s stop', round(today, 2), cfg ->> 'dailyStopUsd')) as alert
      where today >= (cfg ->> 'dailyStopUsd')::numeric
      union all
      select jsonb_build_object('kind', 'site_cost', 'key', 'site_cost',
        'text', format('Site AI cost today is $%s (warning from $%s, stop at $%s)', round(today, 2), cfg ->> 'dailyNotifyUsd', cfg ->> 'dailyStopUsd'))
      where today >= (cfg ->> 'dailyNotifyUsd')::numeric and today < (cfg ->> 'dailyStopUsd')::numeric
      union all
      select jsonb_build_object('kind', 'burst', 'key', 'burst:' || a.user_id, 'email', public.ai_who(a.user_id),
        'text', format('%s hosted AI requests in the last hour', count(*)))
      from public.ai_usage a
      where a.started_at > now() - interval '1 hour' group by a.user_id having count(*) > 20
      union all
      select jsonb_build_object('kind', 'day_cost', 'key', 'day_cost:' || a.user_id, 'email', public.ai_who(a.user_id),
        'text', format('$%s of AI today, over half of the %s monthly cap', round(sum(a.cost_usd), 3), (array_agg(a.tier order by a.started_at desc))[1]))
      from public.ai_usage a
      where a.started_at >= day_start
      group by a.user_id
      having sum(a.cost_usd) > 0.5 * (cfg -> 'tiers' -> (array_agg(a.tier order by a.started_at desc))[1] ->> 'monthlyCost')::numeric
      union all
      select jsonb_build_object('kind', 'devices', 'key', 'devices:' || d.user_id, 'email', public.ai_who(d.user_id),
        'text', format('%s new devices in 24 hours', count(*)))
      from public.devices d
      left join lateral (select * from public.current_entitlement(d.user_id)) e on true
      where d.first_seen > now() - interval '24 hours'
      group by d.user_id, e.max_devices having count(*) > 2 * coalesce(e.max_devices, 1)
      union all
      select jsonb_build_object('kind', 'shared_code', 'key', 'shared_code:' || k.id,
        'text', format('Code …%s tried by %s accounts in 24 hours', k.hint, count(distinct r.user_id)))
      from public.redemptions r join public.license_keys k on k.id = r.license_key_id
      where r.at > now() - interval '24 hours' group by k.id, k.hint having count(distinct r.user_id) >= 3
    ) alerts
  ), '[]'::jsonb);
end $$;

create table if not exists public.ai_alert_log (
  key     text not null,
  day     date not null,
  text    text not null,
  sent_at timestamptz not null default now(),
  primary key (key, day)
);
alter table public.ai_alert_log enable row level security;
revoke all on public.ai_alert_log from anon, authenticated;

-- For the ai-alerts function: the warnings not yet mailed today. ai_alerts_sent() records them once mailed, so a
-- failed email is tried again next time.
create or replace function public.ai_alerts_pending() returns jsonb
  language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(a), '[]'::jsonb)
  from jsonb_array_elements(public.ai_alerts()) a
  where not exists (select 1 from public.ai_alert_log l where l.key = a ->> 'key' and l.day = (now() at time zone 'utc')::date)
$$;

create or replace function public.ai_alerts_sent(alerts jsonb) returns void
  language sql volatile security definer set search_path = '' as $$
  insert into public.ai_alert_log (key, day, text)
  select a ->> 'key', (now() at time zone 'utc')::date, a ->> 'text' from jsonb_array_elements(alerts) a
  on conflict (key, day) do nothing
$$;

revoke execute on function public.ai_who(uuid), public.ai_alerts(), public.ai_alerts_pending(), public.ai_alerts_sent(jsonb)
  from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ai_alerts_pending(), public.ai_alerts_sent(jsonb) to service_role;
  end if;
end $$;

-- The admin overview: the same warnings, guests named as such, guest totals, and the emails sent today.
create or replace function public.admin_ai_overview() returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := public.ai_config();
  today numeric := public.ai_site_cost_today();
  month_start timestamptz := public.ai_month_start();
begin
  perform public.require_admin();
  return jsonb_build_object(
    'today', today,
    'month', (select coalesce(sum(cost_usd), 0) from public.ai_usage where started_at >= month_start),
    'requestsToday', (select count(*) from public.ai_usage where started_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'),
    'notifyAt', (cfg ->> 'dailyNotifyUsd')::numeric,
    'stopAt', (cfg ->> 'dailyStopUsd')::numeric,
    'sitePaused', today >= (cfg ->> 'dailyStopUsd')::numeric,
    'enabled', coalesce((cfg ->> 'enabled')::boolean, false),
    'guests', jsonb_build_object(
      'accounts', (select count(*) from auth.users where coalesce(is_anonymous, false)),
      'month', (select coalesce(sum(a.cost_usd), 0) from public.ai_usage a where a.tier = 'guest' and a.started_at >= month_start),
      'requests', (select count(*) from public.ai_usage a where a.tier = 'guest' and a.started_at >= month_start)
    ),
    'topUsers', coalesce((
      select jsonb_agg(x order by (x ->> 'cost')::numeric desc) from (
        select jsonb_build_object('email', public.ai_who(a.user_id), 'playerNo', p.player_no, 'cost', sum(a.cost_usd), 'requests', count(*)) as x
        from public.ai_usage a left join public.profiles p on p.user_id = a.user_id
        where a.started_at >= month_start
        group by a.user_id, p.player_no
        order by sum(a.cost_usd) desc limit 20
      ) t
    ), '[]'::jsonb),
    'alerts', public.ai_alerts(),
    'emailed', coalesce((
      select jsonb_agg(jsonb_build_object('text', l.text, 'at', l.sent_at) order by l.sent_at desc)
      from public.ai_alert_log l where l.day = (now() at time zone 'utc')::date
    ), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------------------------------------

-- Guests (anonymous accounts for Earth Online AI) share the `authenticated` role, so they could call my_membership.
-- They can't get a membership, so it now lists no device for them (redeem_license_key already
-- refuses guests, and ai_limits never registers their devices). Safe to run more than once. Also in schema.sql.

create or replace function public.my_membership(device text default null, label text default null) returns jsonb
  language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  did bigint;
begin
  if uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) then
    return public.membership_of(uid, null);
  end if;
  if length(coalesce(device, '')) between 16 and 128 then
    update public.devices set last_seen = now()
    where user_id = uid and device_hash = encode(sha256(convert_to(device, 'UTF8')), 'hex')
    returning id into did;
    -- A new device is listed while the account has fewer than 10; past that it is not listed (and not counted).
    if did is null and (select count(*) from public.devices where user_id = uid) < 10 then
      insert into public.devices (user_id, device_hash, label)
      values (uid, encode(sha256(convert_to(device, 'UTF8')), 'hex'), left(coalesce(nullif(trim(label), ''), 'Device'), 60))
      on conflict (user_id, device_hash) do update set last_seen = now()
      returning id into did;
    end if;
  end if;
  return public.membership_of(uid, did);
end $$;

-- ═══ 20270102_sponsor_tier.sql ═══
-- Sponsor tier (owner's decision, 2027-01-02): a public tier between Pro and Developer, with the Earth Online AI
-- allowance Developer had until now. Developer stays, but is no longer offered to players: only the admin grants it,
-- and only its holder sees its name. Order: free < beta < pro < sponsor < developer.
--
-- Safe to run more than once. Also appended to supabase/schema.sql.

-- License keys and entitlements may now name the sponsor tier.
alter table public.license_keys drop constraint if exists license_keys_tier_check;
alter table public.license_keys add constraint license_keys_tier_check check (tier in ('pro', 'beta', 'sponsor', 'developer'));
alter table public.entitlements drop constraint if exists entitlements_tier_check;
alter table public.entitlements add constraint entitlements_tier_check check (tier in ('pro', 'beta', 'sponsor', 'developer'));

create or replace function public.tier_rank(tier text) returns int
  language sql immutable set search_path = '' as $$
  select case tier when 'developer' then 4 when 'sponsor' then 3 when 'pro' then 2 when 'beta' then 1 else 0 end
$$;

-- Sponsor starts with a copy of Developer's current Earth Online AI limits. Without an entry, ai_limits would fall back
-- to Free's, so this must run before anyone is given the tier.
-- (Skipped where the hosted AI tables don't exist yet.)
do $$
begin
  if to_regclass('public.ai_settings') is not null then
    update public.ai_settings
       set config = jsonb_set(config, '{tiers,sponsor}', config -> 'tiers' -> 'developer'), updated_at = now()
     where id = 1 and not (config -> 'tiers') ? 'sponsor' and (config -> 'tiers') ? 'developer';
  end if;
end $$;

-- The settings check now requires a sponsor column too. It also refuses a tier or field that is missing altogether:
-- before, a missing one compared as null and slipped through.
create or replace function public.admin_set_ai_settings(config jsonb) returns void
  language plpgsql volatile security definer set search_path = '' as $$
declare
  before jsonb;
  t text;
  f text;
begin
  perform public.require_admin();
  if jsonb_typeof(config -> 'models') is distinct from 'object' or jsonb_typeof(config -> 'tiers') is distinct from 'object' then
    raise exception 'The settings need "models" and "tiers"';
  end if;
  foreach t in array array['guest', 'free', 'beta', 'pro', 'sponsor', 'developer'] loop
    foreach f in array array['checkin', 'quests', 'rules', 'chars', 'interval', 'concurrent', 'monthlyCost', 'maxOutput'] loop
      if jsonb_typeof(config -> 'tiers' -> t -> f) is distinct from 'number' then
        raise exception 'tiers.%.% must be a number', t, f;
      end if;
    end loop;
    if not coalesce((config -> 'models') ? (config -> 'tiers' -> t ->> 'model'), false) then
      raise exception 'tiers.%.model names no model in "models"', t;
    end if;
  end loop;
  foreach f in array array['promptOverhead', 'ipPerDay', 'dailyNotifyUsd', 'dailyStopUsd'] loop
    if jsonb_typeof(config -> f) is distinct from 'number' then
      raise exception '% must be a number', f;
    end if;
  end loop;
  select s.config into before from public.ai_settings s where id = 1;
  update public.ai_settings set config = admin_set_ai_settings.config, updated_at = now() where id = 1;
  perform public.audit('set_ai_settings', null, jsonb_build_object('before', before, 'after', config));
end $$;

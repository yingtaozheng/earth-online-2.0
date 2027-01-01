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

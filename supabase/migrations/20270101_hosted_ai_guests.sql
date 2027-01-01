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

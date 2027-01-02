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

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

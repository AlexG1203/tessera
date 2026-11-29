-- 0012 fn_door
-- Tessera Door, online only. The TypeScript layer has ALREADY verified the token's signature and expiry (before any
-- database read); these functions decide what the CURRENT database state says about the ticket.
--   check_in            scan or manual entry (one 'entered' row per ticket, enforced by a partial unique index)
--   record_invalid_scan forged / malformed / expired tokens (no ticket exists to attach)
--   door_lookup         name or ticket-code search, minimal fields, this event only
--   door_occupancy      entered count vs capacity
-- Staff scope is re-checked HERE as well as in the route handler: a scanner of event A can never act on event B.

create or replace function public._staff_role(p_user uuid, p_event uuid)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select role from public.event_staff where event_id = p_event and user_id = p_user
$$;

-- Result payload. wrong_event and invalid results NEVER carry holder, tier or code.
create or replace function public._door_payload(p_event uuid, p_result text, p_detail text, p_ticket uuid, p_holder boolean)
returns jsonb
language sql
stable
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
           'result', p_result,
           'detail', p_detail,
           'occupancy', jsonb_build_object(
              'entered', (select count(*) from public.check_ins where event_id = p_event and result = 'entered'),
              'capacity', (select capacity from public.events where id = p_event)))
      || case when p_holder and p_ticket is not null then coalesce((
           select jsonb_build_object('holder', public.short_name(t.attendee_name), 'tier', tt.name, 'ticket_code', t.code)
             from public.tickets t join public.ticket_types tt on tt.id = t.ticket_type_id
            where t.id = p_ticket), '{}'::jsonb) else '{}'::jsonb end
      || case when p_result = 'duplicate' then coalesce((
           select jsonb_build_object('first_scan', jsonb_build_object('at', c.scanned_at, 'gate', c.gate, 'method', c.method))
             from public.check_ins c where c.ticket_id = p_ticket and c.result = 'entered' limit 1), '{}'::jsonb) else '{}'::jsonb end
$$;

create or replace function public.check_in(
  p_scanner uuid, p_event uuid, p_ticket uuid, p_token_event uuid, p_token_ver integer,
  p_gate text default 'Main', p_method text default 'scan', p_reason text default null,
  p_always_open boolean default false, p_window_minutes integer default 120)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text; ev public.events%rowtype; t public.tickets%rowtype;
  v_gate text := left(coalesce(nullif(btrim(p_gate), ''), 'Main'), 20);
  v_open_from timestamptz;
begin
  v_role := public._staff_role(p_scanner, p_event);
  if v_role is null then perform public.app_error('forbidden', 'TS403'); end if;
  if p_method not in ('scan', 'manual') then perform public.app_error('bad_method', 'TS400'); end if;
  if p_method = 'manual' then
    if v_role <> 'lead' then perform public.app_error('forbidden', 'TS403'); end if;
    if length(btrim(coalesce(p_reason, ''))) < 3 then perform public.app_error('reason_required', 'TS422'); end if;
  end if;

  select * into ev from public.events where id = p_event;

  -- A token for another event: refused, recorded against THIS scanner's event, no holder data returned.
  if p_method = 'scan' and p_token_event is distinct from p_event then
    insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result)
    values ((select id from public.tickets where id = p_ticket), p_event, p_scanner, v_gate, 'scan', 'wrong_event');
    return public._door_payload(p_event, 'wrong_event', null, null, false);
  end if;

  -- Lock the ticket row: concurrent scans of one ticket serialise here and the loser sees status 'used'.
  select * into t from public.tickets where id = p_ticket for update;
  if not found then
    insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result, detail, reason)
    values (null, p_event, p_scanner, v_gate, p_method, 'invalid', 'ticket_not_found', p_reason);
    return public._door_payload(p_event, 'invalid', 'ticket_not_found', null, false);
  end if;

  if t.event_id <> p_event then
    insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result, reason)
    values (t.id, p_event, p_scanner, v_gate, p_method, 'wrong_event', p_reason);
    return public._door_payload(p_event, 'wrong_event', null, null, false);
  end if;

  -- Entry window (decision R-31); a cancelled event is never open. The demo flag skips only the time window.
  if ev.status = 'cancelled' then
    insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result, detail, reason)
    values (t.id, p_event, p_scanner, v_gate, p_method, 'invalid', 'event_not_open', p_reason);
    return public._door_payload(p_event, 'invalid', 'event_not_open', null, false);
  end if;
  if not p_always_open then
    v_open_from := coalesce(ev.doors_at, ev.starts_at) - make_interval(mins => p_window_minutes);
    if public.app_now() < v_open_from or public.app_now() > ev.ends_at + interval '2 hours' then
      insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result, detail, reason)
      values (t.id, p_event, p_scanner, v_gate, p_method, 'invalid', 'outside_entry_window', p_reason);
      return public._door_payload(p_event, 'invalid', 'outside_entry_window', null, false);
    end if;
  end if;

  -- Live status first (a refunded ticket is "refunded" even with an old credential version), then the version.
  if t.status in ('refunded', 'cancelled') then
    insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result, detail, reason)
    values (t.id, p_event, p_scanner, v_gate, p_method, 'refunded', t.status, p_reason);
    return public._door_payload(p_event, 'refunded', t.status, t.id, true);
  end if;
  if p_method = 'scan' and p_token_ver is distinct from t.credential_version then
    insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result, detail)
    values (t.id, p_event, p_scanner, v_gate, 'scan', 'invalid', 'stale_credential');
    return public._door_payload(p_event, 'invalid', 'stale_credential', null, false);
  end if;

  if t.status = 'used' then
    insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result, reason)
    values (t.id, p_event, p_scanner, v_gate, p_method, 'duplicate', p_reason);
    return public._door_payload(p_event, 'duplicate', null, t.id, true);   -- includes the FIRST scan's time and gate
  end if;

  -- status = 'valid': admit. The partial unique index check_ins_one_entry is the final backstop.
  begin
    update public.tickets set status = 'used' where id = t.id;
    insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result, reason)
    values (t.id, p_event, p_scanner, v_gate, p_method, 'entered', p_reason);
  exception when unique_violation then
    insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result, reason)
    values (t.id, p_event, p_scanner, v_gate, p_method, 'duplicate', p_reason);
    return public._door_payload(p_event, 'duplicate', null, t.id, true);
  end;

  if p_method = 'manual' then
    perform public.audit(p_scanner, 'checkin.manual', 'ticket', t.id, jsonb_build_object('event_id', p_event, 'reason', btrim(p_reason), 'gate', v_gate));
  end if;
  return public._door_payload(p_event, 'entered', null, t.id, true);
end
$$;

create or replace function public.record_invalid_scan(p_scanner uuid, p_event uuid, p_detail text, p_gate text default 'Main')
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if public._staff_role(p_scanner, p_event) is null then perform public.app_error('forbidden', 'TS403'); end if;
  if p_detail not in ('bad_signature', 'malformed', 'expired', 'unknown_kid') then perform public.app_error('bad_detail', 'TS400'); end if;
  insert into public.check_ins (ticket_id, event_id, scanned_by, gate, method, result, detail)
  values (null, p_event, p_scanner, left(coalesce(nullif(btrim(p_gate), ''), 'Main'), 20), 'scan', 'invalid', p_detail);
  return public._door_payload(p_event, 'invalid', p_detail, null, false);
end
$$;

-- Name or ticket-code search for THIS event only. Returns minimal fields: first name + last initial, tier, code, status.
create or replace function public.door_lookup(p_staff uuid, p_event uuid, p_query text, p_limit integer default 10)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_role text; v_q text := btrim(coalesce(p_query, '')); v_pat text; v_out jsonb;
begin
  v_role := public._staff_role(p_staff, p_event);
  if v_role is null then perform public.app_error('forbidden', 'TS403'); end if;
  if length(v_q) < 2 then perform public.app_error('query_too_short', 'TS400'); end if;
  p_limit := least(greatest(coalesce(p_limit, 10), 1), 25);
  v_pat := '%' || replace(replace(replace(public.f_unaccent(lower(v_q)), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.ord, x.holder), '[]'::jsonb) into v_out from (
    select t.id as ticket_id, t.code, public.short_name(t.attendee_name) as holder, tt.name as tier, t.status,
           (select c.scanned_at from public.check_ins c where c.ticket_id = t.id and c.result = 'entered' limit 1) as entered_at,
           (v_role = 'lead' and t.status = 'valid') as can_manual,
           (public.f_unaccent(lower(t.attendee_name)) = public.f_unaccent(lower(v_q)) or upper(t.code) = upper(v_q)) as ord
      from public.tickets t join public.ticket_types tt on tt.id = t.ticket_type_id
     where t.event_id = p_event
       and ( (upper(v_q) like 'TSR-%' and t.code like upper(replace(replace(v_q, '%', ''), '_', '')) || '%')
          or (upper(v_q) not like 'TSR-%' and public.f_unaccent(lower(t.attendee_name)) like v_pat escape '\') )
     order by 8 desc, t.attendee_name
     limit p_limit
  ) x;
  return v_out;
end
$$;

create or replace function public.door_occupancy(p_staff uuid, p_event uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_entered bigint; v_cap integer;
begin
  if public._staff_role(p_staff, p_event) is null then perform public.app_error('forbidden', 'TS403'); end if;
  select count(*) into v_entered from public.check_ins where event_id = p_event and result = 'entered';
  select capacity into v_cap from public.events where id = p_event;
  return jsonb_build_object(
    'entered', v_entered, 'capacity', v_cap,
    'percent', case when coalesce(v_cap, 0) > 0 then round(100.0 * v_entered / v_cap, 1) else 0 end,
    'last_entries', coalesce((
        select jsonb_agg(jsonb_build_object('holder', public.short_name(t.attendee_name), 'at', c.scanned_at) order by c.scanned_at desc)
          from (select * from public.check_ins where event_id = p_event and result = 'entered' order by scanned_at desc limit 5) c
          join public.tickets t on t.id = c.ticket_id), '[]'::jsonb));
end
$$;

select public.lock_function_privileges();

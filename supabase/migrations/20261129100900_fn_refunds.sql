-- 0010 fn_refunds
-- Refund lifecycle (blueprint §10 "Late payment, refund failure and reconciliation"):
--   queued -> processing -> succeeded | failed(retry with backoff) ; after the last attempt: needs_manual.
-- A failed refund never rewrites payment history and never silently marks the order refunded (T10).
-- Decision R-11: refunds do NOT restock tickets, so quantity_sold is never touched here.

create or replace function public._refund_backoff(p_attempts integer)
returns interval
language sql
immutable
as $$
  -- attempt 1 -> 1 min, 2 -> 5 min, 3 -> 30 min, 4 and beyond -> 60 min (blueprint: 1, 5, 30 minutes, then hourly)
  select case when p_attempts <= 1 then interval '1 minute'
              when p_attempts = 2  then interval '5 minutes'
              when p_attempts = 3  then interval '30 minutes'
              else interval '60 minutes' end
$$;

create or replace function public._finish_refund(p_refund uuid)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare r public.refunds%rowtype; o public.orders%rowtype; v_refunded int;
begin
  select * into r from public.refunds where id = p_refund for update;
  if not found or r.status = 'succeeded' then return; end if;
  select * into o from public.orders where id = r.order_id for update;                      -- L5
  perform 1 from public.payments where id = r.payment_id for update;                         -- L6

  if r.status in ('queued', 'failed') then
    update public.refunds set status = 'processing' where id = p_refund;   -- keep the state machine honest (webhook may arrive first)
  end if;
  update public.refunds set status = 'succeeded', last_error = null, next_attempt_at = null, needs_manual = false where id = p_refund;
  update public.payments set status = 'refunded' where id = r.payment_id and status = 'succeeded';

  -- A duplicate payment is refunded on its own; the order it duplicated is untouched.
  if r.reason <> 'duplicate_payment' and o.status in ('paid', 'refund_required', 'cancelled', 'partially_refunded') then
    select coalesce(sum(amount_cents), 0) into v_refunded
      from public.refunds where order_id = o.id and status = 'succeeded' and reason <> 'duplicate_payment';
    update public.orders set status = case when v_refunded >= o.total_cents then 'refunded' else 'partially_refunded' end where id = o.id;
  end if;
  perform public.audit(null, 'refund.succeeded', 'refund', p_refund, jsonb_build_object('order_id', r.order_id, 'reason', r.reason, 'amount_cents', r.amount_cents));
end
$$;

create or replace function public._fail_refund(p_refund uuid, p_error text, p_max_attempts integer)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
declare r public.refunds%rowtype;
begin
  select * into r from public.refunds where id = p_refund for update;
  if not found or r.status <> 'processing' then return; end if;
  update public.refunds
     set status = 'failed',
         last_error = left(coalesce(p_error, 'unknown error'), 500),
         next_attempt_at = public.app_now() + public._refund_backoff(r.attempts),
         needs_manual = (r.attempts >= p_max_attempts)
   where id = p_refund;
  if r.attempts >= p_max_attempts then
    -- Last attempt used: flag for a human. The order stays refund_required, never silently refunded.
    perform public.audit(null, 'refund.manual_required', 'refund', p_refund,
                         jsonb_build_object('order_id', r.order_id, 'attempts', r.attempts, 'last_error', left(coalesce(p_error, ''), 200)));
  end if;
end
$$;

-- Refund a PAID order (seed, support, and S5 event cancellation). Revokes the tickets immediately so the Door refuses them.
create or replace function public.request_refund(p_actor uuid, p_order uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare o public.orders%rowtype; pay public.payments%rowtype; v_refund uuid; v_n int;
begin
  if p_reason not in ('requested', 'event_cancelled') then perform public.app_error('bad_reason', 'TS400'); end if;
  select * into o from public.orders where id = p_order for update;                          -- L5
  if not found then perform public.app_error('order_not_found', 'TS404'); end if;
  if o.status <> 'paid' then perform public.app_error('order_not_refundable'); end if;
  select * into pay from public.payments where order_id = o.id and status = 'succeeded' order by attempt_no desc limit 1 for update;  -- L6
  if not found then perform public.app_error('order_not_refundable'); end if;
  if p_reason = 'requested' and exists (
       select 1 from public.tickets t join public.order_items oi on oi.id = t.order_item_id where oi.order_id = o.id and t.status = 'used') then
    perform public.app_error('ticket_already_used');
  end if;

  update public.tickets t
     set status = case when p_reason = 'event_cancelled' then 'cancelled' else 'refunded' end,
         credential_version = t.credential_version + 1
   where t.status = 'valid' and t.order_item_id in (select id from public.order_items where order_id = o.id);
  get diagnostics v_n = row_count;

  v_refund := public._queue_refund(o.id, pay.id, pay.amount_cents, p_reason);
  perform public.audit(p_actor, 'refund.requested', 'order', o.id, jsonb_build_object('reason', p_reason, 'tickets_revoked', v_n));
  return jsonb_build_object('refund_id', v_refund, 'tickets_revoked', v_n);
end
$$;

-- The retry job claims due refunds (SKIP LOCKED: concurrent cron runs never take the same one).
create or replace function public.claim_refunds(p_limit integer default 20, p_max_attempts integer default 10)
returns table (id uuid, order_id uuid, payment_id uuid, amount_cents integer, reason text, provider text, payment_ref text, attempts integer)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  return query
  with due as (
    select r.id as rid from public.refunds r
     where (r.status in ('queued', 'failed') and r.next_attempt_at <= public.app_now() and not r.needs_manual and r.attempts < p_max_attempts)
        or (r.status = 'processing' and r.updated_at < public.app_now() - interval '10 minutes')   -- a crashed worker's refund is re-claimed
     order by r.next_attempt_at nulls first
     limit p_limit
     for update skip locked
  ), upd as (
    update public.refunds r set status = 'processing', attempts = r.attempts + 1
      from due where r.id = due.rid
    returning r.*
  )
  select u.id, u.order_id, u.payment_id, u.amount_cents, u.reason, p.provider, p.provider_ref, u.attempts
    from upd u join public.payments p on p.id = u.payment_id;
end
$$;

create or replace function public.record_refund_result(
  p_refund uuid, p_ok boolean, p_provider_ref text, p_error text, p_pending boolean default false, p_max_attempts integer default 10)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare r public.refunds%rowtype;
begin
  select * into r from public.refunds where id = p_refund for update;
  if not found then perform public.app_error('refund_not_found', 'TS404'); end if;
  if r.status <> 'processing' then return jsonb_build_object('status', r.status, 'noop', true); end if;   -- idempotent

  if p_ok and p_pending then
    update public.refunds set provider_ref = coalesce(p_provider_ref, provider_ref) where id = p_refund;    -- provider will confirm by webhook
    return jsonb_build_object('status', 'processing');
  elsif p_ok then
    update public.refunds set provider_ref = coalesce(p_provider_ref, provider_ref) where id = p_refund;
    perform public._finish_refund(p_refund);
    return jsonb_build_object('status', 'succeeded');
  else
    perform public._fail_refund(p_refund, p_error, p_max_attempts);
    return jsonb_build_object('status', 'failed');
  end if;
end
$$;

-- Provider webhook for a refund (looked up by the provider's refund id).
create or replace function public._on_refund_event(p_provider text, p_ref text, p_ok boolean, p_error text)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare v_id uuid; v_status text;
begin
  select r.id, r.status into v_id, v_status
    from public.refunds r join public.payments p on p.id = r.payment_id
   where r.provider_ref = p_ref and p.provider = p_provider;
  if v_id is null then return jsonb_build_object('status', 'retry', 'reason', 'refund_not_found'); end if;   -- provider ref not stored yet
  if v_status = 'succeeded' then return jsonb_build_object('status', 'noop'); end if;
  if p_ok then
    perform public._finish_refund(v_id);
    return jsonb_build_object('status', 'refund_succeeded');
  end if;
  if v_status = 'processing' then perform public._fail_refund(v_id, p_error, 10); end if;
  return jsonb_build_object('status', 'refund_failed');
end
$$;

-- Payments still pending long after they started: input for the reconciliation job (blueprint: 15 minutes).
create or replace function public.list_stale_pending_payments(p_minutes integer default 15)
returns table (payment_id uuid, order_id uuid, provider text, provider_ref text, amount_cents integer)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p.id, p.order_id, p.provider, p.provider_ref, p.amount_cents
    from public.payments p join public.orders o on o.id = p.order_id
   where p.status in ('requires_payment', 'processing') and o.status = 'pending'
     and p.provider_ref is not null
     and p.created_at < public.app_now() - make_interval(mins => p_minutes)
   order by p.created_at
$$;

select public.lock_function_privileges();

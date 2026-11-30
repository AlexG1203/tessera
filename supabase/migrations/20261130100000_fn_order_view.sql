-- 0016 fn_order_view
-- Lazy expiry for one order, and the single read the order page polls. Both are service-role only (not in the API allowlist):
-- the route handler authenticates the user and passes the verified id.

-- expire_order_if_due: if the order's hold is past its deadline, release it now (which expires the pending order and
-- fails its open payment). Correctness never depends on the scheduler (R-09). A payment in flight is protected and skipped.
create or replace function public.expire_order_if_due(p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_hold uuid;
begin
  select hold_id into v_hold from public.orders where id = p_order;
  if not found then return jsonb_build_object('expired', false); end if;
  return public.expire_hold(v_hold);
end
$$;

-- get_order_view: everything the order page needs, plus `ui_state`, the one word the page switches on.
-- Only the owner may read an order; anyone else gets order_not_found (no existence leak).
create or replace function public.get_order_view(p_user uuid, p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  o public.orders%rowtype; pay public.payments%rowtype; rf public.refunds%rowtype; ev public.events%rowtype;
  v_hold_exp timestamptz; v_prot timestamptz; v_ui text; v_tickets jsonb; v_refund jsonb; v_items jsonb;
begin
  select * into o from public.orders where id = p_order;
  if not found or o.user_id <> p_user then perform public.app_error('order_not_found', 'TS404'); end if;

  perform public.expire_order_if_due(p_order);               -- lazy expiry, then read the settled state
  select * into o from public.orders where id = p_order;
  select * into pay from public.payments where order_id = o.id order by attempt_no desc limit 1;
  select h.expires_at, i.protected_until into v_hold_exp, v_prot
    from public.inventory_holds h join public.inventory_hold_items i on i.id = o.hold_item_id where h.id = o.hold_id;
  select * into ev from public.events where id = o.event_id;
  select * into rf from public.refunds where order_id = o.id order by created_at desc limit 1;

  v_ui := case o.status
    when 'paid' then case when o.note = 'late_confirmed' then 'late_confirmed' else 'paid' end
    when 'refund_required' then 'refund_in_progress'
    when 'refunded' then 'refunded'
    when 'partially_refunded' then 'partially_refunded'
    when 'expired' then 'expired'
    when 'cancelled' then 'expired'
    when 'failed' then 'abandoned'
    else case pay.status                                     -- pending: the latest attempt decides
           when 'processing' then 'confirming'
           when 'failed' then 'payment_failed'
           when 'succeeded' then 'confirming'                 -- the event is being applied
           else 'awaiting_payment' end
  end;

  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'code', t.code, 'status', t.status, 'tier', tt.name,
                                               'attendee_name', t.attendee_name, 'seq', t.seq) order by t.seq), '[]'::jsonb)
    into v_tickets
    from public.tickets t
    join public.order_items oi on oi.id = t.order_item_id
    join public.ticket_types tt on tt.id = t.ticket_type_id
   where oi.order_id = o.id;

  select coalesce(jsonb_agg(jsonb_build_object('tier', tt.name, 'quantity', oi.quantity, 'unit_price_cents', oi.unit_price_cents,
                                               'unit_fee_cents', oi.unit_fee_cents)), '[]'::jsonb)
    into v_items from public.order_items oi join public.ticket_types tt on tt.id = oi.ticket_type_id where oi.order_id = o.id;

  v_refund := case when rf.id is null then null
                   else jsonb_build_object('status', rf.status, 'amount_cents', rf.amount_cents, 'reason', rf.reason) end;

  return jsonb_build_object(
    'order', jsonb_build_object('id', o.id, 'status', o.status, 'subtotal_cents', o.subtotal_cents, 'fee_cents', o.fee_cents,
                                'total_cents', o.total_cents, 'currency', o.currency, 'note', o.note, 'created_at', o.created_at,
                                'paid_at', o.paid_at, 'event_id', o.event_id),
    'event', jsonb_build_object('id', ev.id, 'slug', ev.slug, 'title', ev.title, 'starts_at', ev.starts_at, 'ends_at', ev.ends_at),
    'items', v_items,
    'payment', case when pay.id is null then null else jsonb_build_object(
        'id', pay.id, 'provider', pay.provider, 'status', pay.status, 'attempt_no', pay.attempt_no,
        'amount_cents', pay.amount_cents, 'failure_code', pay.failure_code, 'provider_ref', pay.provider_ref) end,
    'tickets', v_tickets,
    'refund', v_refund,
    'ui_state', v_ui,
    -- a payment in flight keeps the seats past the nominal deadline; the page counts down to the later of the two
    'pay_until', greatest(v_hold_exp, coalesce(v_prot, v_hold_exp)),
    'server_now', public.app_now());
end
$$;

select public.lock_function_privileges();

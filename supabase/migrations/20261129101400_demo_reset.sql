-- 0014 demo_reset + invariant_violations
-- demo_reset(): wipe all domain data so the seed can rebuild the demo world. It REFUSES to run in production
-- (app_env() is 'production' unless app_settings says otherwise) and is service-role only: no HTTP route exposes it.
-- invariant_violations(): one row per broken rule; tests call it after every scenario and `seed:assert` runs it.

create or replace function public.demo_reset()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if public.app_env() = 'production' then
    raise exception 'forbidden_in_production' using errcode = 'TS403';
  end if;
  perform set_config('app.allow_audit_reset', 'on', true);   -- the ONLY place the append-only audit log may be cleared

  -- Circular foreign keys are deferrable; truncating the whole set in one statement is safe.
  truncate table
    public.check_ins, public.tickets, public.refunds, public.payments, public.order_items, public.orders,
    public.crew_seats, public.crew_plans, public.inventory_hold_items, public.inventory_holds,
    public.promo_codes, public.ticket_types, public.event_performers, public.events, public.performers, public.venues,
    public.event_staff, public.organization_members, public.organizations, public.webhook_events, public.audit_log
  restart identity cascade;
  delete from public.profiles;
  delete from auth.users where email like '%@demo.tessera.test' or email like '%.demo.test' or email like 'test-%@example.test' or email like '%@seed.demo.test';
end
$$;

create or replace function public.invariant_violations()
returns table (invariant text, entity text, entity_id uuid, detail text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  -- I-01: stock is never oversold
  select 'I-01', 'ticket_type', t.id, format('sold %s + held %s > total %s', t.quantity_sold, public.tier_held(t.id), t.quantity_total)
    from public.ticket_types t where t.quantity_sold + public.tier_held(t.id) > t.quantity_total
  union all
  -- I-16: quantity_sold equals the tickets issued (refunded tickets stay counted: decision R-11; cancelled ones do not)
  select 'I-16', 'ticket_type', t.id, format('quantity_sold %s <> tickets %s', t.quantity_sold, c.n)
    from public.ticket_types t
    join lateral (select count(*) n from public.tickets k where k.ticket_type_id = t.id and k.status in ('valid', 'used', 'refunded')) c on true
   where t.quantity_sold <> c.n
  union all
  -- I-03: a ticket exists only for a settled order
  select 'I-03', 'ticket', k.id, 'ticket of an order that is ' || o.status
    from public.tickets k
    join public.order_items oi on oi.id = k.order_item_id
    join public.orders o on o.id = oi.order_id
   where o.status not in ('paid', 'refunded', 'partially_refunded', 'cancelled', 'refund_required')
  union all
  -- I-03b: ...and for a paid-for order there must be a succeeded or refunded payment
  select 'I-03', 'ticket', k.id, 'ticket without a succeeded/refunded payment'
    from public.tickets k
    join public.order_items oi on oi.id = k.order_item_id
   where not exists (select 1 from public.payments p where p.order_id = oi.order_id and p.status in ('succeeded', 'refunded'))
  union all
  -- I-13: order arithmetic
  select 'I-13', 'order', o.id, 'total <> subtotal + fee - discount'
    from public.orders o where o.total_cents <> o.subtotal_cents + o.fee_cents - o.discount_cents
  union all
  -- I-13b: an order's items add up to its subtotal and fee
  select 'I-13', 'order', o.id, 'items do not add up to the order totals'
    from public.orders o
    join lateral (select coalesce(sum(quantity * unit_price_cents), 0) s, coalesce(sum(quantity * unit_fee_cents), 0) f
                    from public.order_items where order_id = o.id) i on true
   where i.s <> o.subtotal_cents or i.f <> o.fee_cents
  union all
  -- I-14: an open crew plan expires exactly when its hold does
  select 'I-14', 'crew_plan', p.id, 'plan.expires_at <> hold.expires_at'
    from public.crew_plans p join public.inventory_holds h on h.id = p.hold_id
   where p.status = 'open' and p.expires_at <> h.expires_at
  union all
  -- I-20: a ticket belongs to the buyer of its order
  select 'I-20', 'ticket', k.id, 'owner is not the order buyer'
    from public.tickets k
    join public.order_items oi on oi.id = k.order_item_id
    join public.orders o on o.id = oi.order_id
   where k.owner_id <> o.user_id
  union all
  -- one 'entered' row per ticket and it matches the ticket status
  select 'I-07', 'ticket', k.id, 'status used without an entered check-in (or the reverse)'
    from public.tickets k
   where (k.status = 'used') <> exists (select 1 from public.check_ins c where c.ticket_id = k.id and c.result = 'entered')
  union all
  -- hold header agrees with its items
  select 'HOLD', 'hold', h.id, format('hold status %s but %s active / %s consumed items', h.status, c.a, c.c)
    from public.inventory_holds h
    join lateral (select count(*) filter (where status = 'active') a, count(*) filter (where status = 'consumed') c
                    from public.inventory_hold_items where hold_id = h.id) c on true
   where (h.status = 'active' and c.a = 0) or (h.status = 'consumed' and (c.a > 0 or c.c = 0))
$$;

select public.lock_function_privileges();

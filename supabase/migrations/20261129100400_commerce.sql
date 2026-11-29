-- 0005 commerce
-- orders, order_items, payments, refunds, webhook_events.
-- Decision R-03: a failed PAYMENT ATTEMPT does not fail the ORDER. The order stays 'pending' until its hold ends.

create table public.orders (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id),
  event_id        uuid not null references public.events (id),
  status          text not null default 'pending'
                    check (status in ('pending', 'paid', 'failed', 'expired', 'refund_required', 'refunded', 'partially_refunded', 'cancelled')),
  subtotal_cents  integer not null check (subtotal_cents >= 0),
  fee_cents       integer not null check (fee_cents >= 0),
  discount_cents  integer not null default 0 check (discount_cents >= 0),
  total_cents     integer not null,
  currency        char(3) not null default 'EUR' check (currency = 'EUR'),
  promo_code_id   uuid references public.promo_codes (id),
  source          text check (source is null or length(source) <= 40),
  hold_id         uuid not null references public.inventory_holds (id),
  hold_item_id    uuid not null references public.inventory_hold_items (id),
  crew_seat_id    uuid references public.crew_seats (id),
  idempotency_key text not null check (length(idempotency_key) between 8 and 128),
  note            text,
  paid_at         timestamptz,
  created_at      timestamptz not null default public.app_now(),
  updated_at      timestamptz not null default public.app_now(),
  constraint orders_total_identity check (total_cents = subtotal_cents + fee_cents - discount_cents),
  constraint orders_total_positive check (total_cents > 0),            -- free tickets are out of scope (R-32)
  constraint orders_idempotency unique (user_id, idempotency_key),
  constraint orders_one_per_item unique (hold_item_id)                 -- one order per hold item
);
create index orders_user_idx on public.orders (user_id, created_at desc);
create index orders_event_status_idx on public.orders (event_id, status);
create index orders_hold_idx on public.orders (hold_id);
alter table public.orders enable row level security;
create trigger orders_updated_at before update on public.orders for each row execute function public.set_updated_at();

create table public.order_items (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null references public.orders (id) on delete cascade,
  ticket_type_id   uuid not null references public.ticket_types (id),
  quantity         integer not null check (quantity > 0),
  unit_price_cents integer not null check (unit_price_cents >= 0),   -- price snapshot (locked for the hold)
  unit_fee_cents   integer not null check (unit_fee_cents >= 0)
);
create index order_items_order_idx on public.order_items (order_id);
alter table public.order_items enable row level security;

create table public.payments (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null references public.orders (id),
  attempt_no      integer not null default 1 check (attempt_no >= 1),
  idempotency_key text,
  provider        text not null check (provider in ('stripe', 'mock')),
  provider_ref    text,
  status          text not null default 'requires_payment'
                    check (status in ('requires_payment', 'processing', 'succeeded', 'failed', 'refunded')),
  amount_cents    integer not null check (amount_cents > 0),
  failure_code    text,
  started_at      timestamptz,
  created_at      timestamptz not null default public.app_now(),
  updated_at      timestamptz not null default public.app_now(),
  constraint payments_attempt unique (order_id, attempt_no)
);
create index payments_order_idx on public.payments (order_id);
create unique index payments_provider_ref_idx on public.payments (provider, provider_ref) where provider_ref is not null;
create unique index payments_order_idem_idx on public.payments (order_id, idempotency_key) where idempotency_key is not null;
alter table public.payments enable row level security;
create trigger payments_updated_at before update on public.payments for each row execute function public.set_updated_at();

create table public.refunds (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null references public.orders (id),
  payment_id      uuid not null references public.payments (id),
  amount_cents    integer not null check (amount_cents > 0),
  reason          text not null check (reason in ('late_payment_no_stock', 'event_cancelled', 'requested', 'duplicate_payment')),
  status          text not null default 'queued' check (status in ('queued', 'processing', 'succeeded', 'failed')),
  attempts        integer not null default 0 check (attempts >= 0),
  last_error      text,
  next_attempt_at timestamptz,
  provider_ref    text,
  needs_manual    boolean not null default false,
  created_at      timestamptz not null default public.app_now(),
  updated_at      timestamptz not null default public.app_now()
);
create index refunds_due_idx on public.refunds (status, next_attempt_at);
-- At most one in-flight refund per payment and reason (stronger than the blueprint's per-order rule: two duplicate payments on one order must both be refundable).
create unique index refunds_inflight_idx on public.refunds (payment_id, reason) where status <> 'succeeded';
alter table public.refunds enable row level security;
create trigger refunds_updated_at before update on public.refunds for each row execute function public.set_updated_at();

-- webhook_events: idempotency ledger. A webhook counts as handled ONLY when processed_at is set (decision R-13).
create table public.webhook_events (
  provider        text not null,
  event_id        text not null,
  type            text,
  received_at     timestamptz not null default public.app_now(),
  processed_at    timestamptz,
  result          text,
  error           text,
  payload_summary jsonb not null default '{}'::jsonb,
  primary key (provider, event_id)
);
alter table public.webhook_events enable row level security;

-- crew_seats.order_id can now point at orders
alter table public.crew_seats add constraint crew_seats_order_fk foreign key (order_id) references public.orders (id);

select public.lock_function_privileges();

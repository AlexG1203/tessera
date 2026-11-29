-- 0004 inventory_crew
-- inventory_holds (header) + inventory_hold_items (quantities) + crew_plans + crew_seats.
-- Holds and crew plans reference each other, so those four foreign keys are DEFERRABLE INITIALLY DEFERRED:
-- a plan, its hold, its items and its seats are created in ONE transaction and validated at COMMIT.

create table public.inventory_holds (
  id           uuid primary key default gen_random_uuid(),
  event_id     uuid not null references public.events (id),
  user_id      uuid not null references public.profiles (id),
  crew_plan_id uuid,                                   -- FK added below (deferrable)
  expires_at   timestamptz not null,
  status       text not null default 'active'
                 check (status in ('active', 'partially_consumed', 'consumed', 'released', 'expired')),
  created_at   timestamptz not null default public.app_now()
);
create index inventory_holds_expires_idx on public.inventory_holds (expires_at)
  where status in ('active', 'partially_consumed');
create index inventory_holds_user_event_idx on public.inventory_holds (user_id, event_id)
  where crew_plan_id is null and status in ('active', 'partially_consumed');
alter table public.inventory_holds enable row level security;

create table public.inventory_hold_items (
  id              uuid primary key default gen_random_uuid(),
  hold_id         uuid not null references public.inventory_holds (id) on delete cascade,
  ticket_type_id  uuid not null references public.ticket_types (id),
  crew_seat_id    uuid,                                -- FK added below (deferrable)
  quantity        integer not null check (quantity > 0),
  status          text not null default 'active' check (status in ('active', 'consumed', 'released')),
  protected_until timestamptz,                         -- in-flight payment protection (set by begin_payment)
  released_reason text check (released_reason in ('expired', 'user', 'tier_deactivated', 'plan_cancelled', 'seat_removed', 'event_cancelled')),
  consumed_at     timestamptz,
  created_at      timestamptz not null default public.app_now()
);
-- Availability sums only ACTIVE items, so this partial index is the hot path.
create index inventory_hold_items_active_tier_idx on public.inventory_hold_items (ticket_type_id) where status = 'active';
create index inventory_hold_items_hold_idx on public.inventory_hold_items (hold_id);
create unique index inventory_hold_items_seat_idx on public.inventory_hold_items (crew_seat_id) where crew_seat_id is not null;
alter table public.inventory_hold_items enable row level security;

create table public.crew_plans (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references public.events (id),
  host_id         uuid not null references public.profiles (id),
  name            text not null default 'My crew' check (length(btrim(name)) between 1 and 60),
  status          text not null default 'open'
                    check (status in ('open', 'completed', 'partially_completed', 'expired', 'cancelled')),
  hold_id         uuid not null,                       -- FK added below (deferrable)
  expires_at      timestamptz not null,
  extended        boolean not null default false,
  idempotency_key text,
  created_at      timestamptz not null default public.app_now(),
  constraint crew_plans_one_hold unique (hold_id)
);
create index crew_plans_event_idx on public.crew_plans (event_id);
create index crew_plans_host_idx on public.crew_plans (host_id);
create unique index crew_plans_idem_idx on public.crew_plans (host_id, idempotency_key) where idempotency_key is not null;
alter table public.crew_plans enable row level security;

create table public.crew_seats (
  id             uuid primary key default gen_random_uuid(),
  plan_id        uuid not null references public.crew_plans (id) on delete cascade,
  seat_no        integer not null check (seat_no between 1 and 6),
  ticket_type_id uuid not null references public.ticket_types (id),
  user_id        uuid references public.profiles (id),
  display_name   text,
  status         text not null default 'invited'
                   check (status in ('invited', 'claimed', 'paying', 'paid', 'payment_failed', 'released', 'removed', 'declined')),
  hold_item_id   uuid not null,                        -- FK added below (deferrable)
  order_id       uuid,                                 -- FK added with orders (migration 0005)
  paying_since   timestamptz,
  created_at     timestamptz not null default public.app_now(),
  constraint crew_seats_one_item unique (hold_item_id),
  constraint crew_seats_seat_no unique (plan_id, seat_no)
);
create index crew_seats_plan_idx on public.crew_seats (plan_id);
-- One LIVE seat per user per plan (blueprint: two people claim the same seat, one seat per user per plan).
create unique index crew_seats_one_live_seat_per_user on public.crew_seats (plan_id, user_id)
  where user_id is not null and status in ('claimed', 'paying', 'paid', 'payment_failed');
alter table public.crew_seats enable row level security;

-- Circular references, validated at COMMIT.
alter table public.inventory_holds add constraint inventory_holds_plan_fk
  foreign key (crew_plan_id) references public.crew_plans (id) deferrable initially deferred;
alter table public.crew_plans add constraint crew_plans_hold_fk
  foreign key (hold_id) references public.inventory_holds (id) deferrable initially deferred;
alter table public.inventory_hold_items add constraint inventory_hold_items_seat_fk
  foreign key (crew_seat_id) references public.crew_seats (id) deferrable initially deferred;
alter table public.crew_seats add constraint crew_seats_item_fk
  foreign key (hold_item_id) references public.inventory_hold_items (id) deferrable initially deferred;

-- tier_held(): quantity currently reserved against a tier.
-- An item counts iff it is ACTIVE and (its hold has not expired OR its payment is still protected).
-- An item that is 'active' but past both deadlines is clock-expired and treated as released even if the
-- sweep has not run yet, so lazy expiry and the cron sweep are equivalent.
create or replace function public.tier_held(p_tier uuid)
returns integer
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(sum(i.quantity), 0)::integer
    from public.inventory_hold_items i
    join public.inventory_holds h on h.id = i.hold_id
   where i.ticket_type_id = p_tier
     and i.status = 'active'
     and (h.expires_at > public.app_now() or i.protected_until > public.app_now())
$$;

select public.lock_function_privileges();

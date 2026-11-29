-- 0006 tickets_entry_audit
-- tickets (issued only by payment confirmation), check_ins (one 'entered' row per ticket), audit_log (append-only).

-- unaccent() is only STABLE, so it cannot be used in an index. This wrapper pins the dictionary and is IMMUTABLE.
create or replace function public.f_unaccent(p text)
returns text
language sql
immutable
parallel safe
strict
set search_path = public, extensions, pg_temp
as $$ select extensions.unaccent('extensions.unaccent'::regdictionary, p) $$;

create table public.tickets (
  id                 uuid primary key default gen_random_uuid(),
  order_item_id      uuid not null references public.order_items (id),
  event_id           uuid not null references public.events (id),
  ticket_type_id     uuid not null references public.ticket_types (id),
  owner_id           uuid not null references public.profiles (id),
  status             text not null default 'valid' check (status in ('valid', 'used', 'refunded', 'cancelled')),
  credential_version integer not null default 1 check (credential_version >= 1),
  attendee_name      text not null,
  code               text not null unique check (code ~ '^TSR-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$'),
  seq                integer not null default 1 check (seq >= 1),
  issued_at          timestamptz not null default public.app_now(),
  -- A webhook replay can never issue a second set of tickets for the same order item.
  constraint tickets_one_per_seq unique (order_item_id, seq)
);
create index tickets_owner_idx on public.tickets (owner_id);
create index tickets_event_status_idx on public.tickets (event_id, status);
create index tickets_order_item_idx on public.tickets (order_item_id);
create index tickets_name_trgm_idx on public.tickets using gin (public.f_unaccent(lower(attendee_name)) extensions.gin_trgm_ops);
alter table public.tickets enable row level security;

create table public.check_ins (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid references public.tickets (id),        -- null for malformed/forged tokens (R-12)
  event_id   uuid not null references public.events (id), -- ALWAYS the scanner's event
  scanned_by uuid not null references public.profiles (id),
  gate       text not null default 'Main' check (length(gate) <= 20),
  method     text not null default 'scan' check (method in ('scan', 'manual')),
  result     text not null check (result in ('entered', 'duplicate', 'invalid', 'refunded', 'wrong_event')),
  detail     text,
  reason     text,
  scanned_at timestamptz not null default public.app_now(),
  constraint check_ins_manual_needs_reason check (method <> 'manual' or length(btrim(coalesce(reason, ''))) >= 3)
);
-- THE entry rule: a ticket can be entered once, enforced by the database.
create unique index check_ins_one_entry on public.check_ins (ticket_id) where result = 'entered';
create index check_ins_event_time_idx on public.check_ins (event_id, scanned_at desc);
create index check_ins_ticket_idx on public.check_ins (ticket_id);
alter table public.check_ins enable row level security;

create table public.audit_log (
  id        uuid primary key default gen_random_uuid(),
  actor_id  uuid,                                         -- null = system
  action    text not null,
  entity    text not null,
  entity_id uuid,
  metadata  jsonb not null default '{}'::jsonb,
  at        timestamptz not null default public.app_now()
);
create index audit_log_entity_idx on public.audit_log (entity, entity_id);
create index audit_log_at_idx on public.audit_log (at desc);
alter table public.audit_log enable row level security;

-- Append-only: no UPDATE / DELETE / TRUNCATE, except inside demo_reset() in a non-production database.
create or replace function public.audit_log_immutable()
returns trigger
language plpgsql
as $$
begin
  if public.app_env() in ('local', 'demo') and current_setting('app.allow_audit_reset', true) = 'on' then
    if tg_op = 'TRUNCATE' then return null; end if;
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception 'audit_log is append-only' using errcode = 'TS403';
end
$$;
create trigger audit_log_no_change before update or delete on public.audit_log
  for each row execute function public.audit_log_immutable();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function public.audit_log_immutable();

create or replace function public.audit(p_actor uuid, p_action text, p_entity text, p_entity_id uuid, p_meta jsonb default '{}'::jsonb)
returns void
language sql
as $$
  insert into public.audit_log (actor_id, action, entity, entity_id, metadata)
  values (p_actor, p_action, p_entity, p_entity_id, coalesce(p_meta, '{}'::jsonb))
$$;

select public.lock_function_privileges();

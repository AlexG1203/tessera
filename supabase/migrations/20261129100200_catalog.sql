-- 0003 catalog
-- venues, performers, events, event_performers, ticket_types, promo_codes (empty until S1), event_staff,
-- plus the RLS helper functions and the guard triggers that keep organizer edits safe.

create table public.venues (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations (id) on delete set null,
  name            text not null check (length(btrim(name)) > 0),
  city            text not null check (length(btrim(city)) > 0),
  country         char(2) not null default 'RO',
  address         text,
  lat             numeric(9, 6) check (lat between -90 and 90),
  lng             numeric(9, 6) check (lng between -180 and 180),
  capacity        integer not null check (capacity > 0),
  created_at      timestamptz not null default public.app_now()
);
create index venues_city_idx on public.venues (city);
alter table public.venues enable row level security;

create table public.performers (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (length(btrim(name)) > 0),
  kind       text not null check (kind in ('artist', 'speaker', 'team', 'other')),
  tags       text[] not null default '{}',
  image_url  text,
  bio        text,
  created_at timestamptz not null default public.app_now()
);
create index performers_tags_idx on public.performers using gin (tags);
alter table public.performers enable row level security;

create table public.events (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id),
  venue_id              uuid references public.venues (id),
  slug                  text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title                 text not null check (length(btrim(title)) between 3 and 120),
  summary               text check (summary is null or length(summary) <= 240),
  description           text,
  category              text check (category in ('festival', 'concert', 'club', 'conference', 'sports', 'culture')),
  tags                  text[] not null default '{}',
  cover_url             text,
  starts_at             timestamptz,
  ends_at               timestamptz,
  doors_at              timestamptz,
  sales_start_at        timestamptz,
  sales_end_at          timestamptz,
  status                text not null default 'draft' check (status in ('draft', 'published', 'cancelled', 'completed')),
  capacity              integer check (capacity > 0),
  age_min               integer check (age_min between 0 and 99),
  max_tickets_per_order integer not null default 8 check (max_tickets_per_order between 1 and 20),
  refund_policy         text not null default 'until_7_days_before'
                          check (refund_policy in ('none', 'until_7_days_before', 'until_start')),
  faq                   jsonb not null default '[]'::jsonb,
  search_text           text,
  is_featured           boolean not null default false,
  version               integer not null default 1,
  published_at          timestamptz,
  cancelled_at          timestamptz,
  created_at            timestamptz not null default public.app_now(),
  updated_at            timestamptz not null default public.app_now(),

  constraint events_dates_order   check (starts_at is null or ends_at is null or ends_at > starts_at),
  constraint events_doors_order   check (doors_at is null or starts_at is null or doors_at <= starts_at),
  constraint events_sales_order   check (sales_start_at is null or sales_end_at is null or sales_start_at < sales_end_at),
  -- DB keeps the weak rule (R-30); the Zod schema and publish checklist enforce sales_end_at <= starts_at.
  constraint events_sales_end_in_event check (sales_end_at is null or ends_at is null or sales_end_at <= ends_at),
  -- "Lenient draft, strict publish": a non-draft event must be fully formed.
  constraint events_publishable_shape check (
    status = 'draft'
    or (venue_id is not null and category is not null and summary is not null
        and starts_at is not null and ends_at is not null
        and sales_start_at is not null and sales_end_at is not null and capacity is not null)
  )
);
create index events_status_starts_idx on public.events (status, starts_at);
create index events_org_idx on public.events (organization_id);
create index events_venue_idx on public.events (venue_id);
create index events_tags_idx on public.events using gin (tags);
create index events_search_trgm_idx on public.events using gin (search_text extensions.gin_trgm_ops);
alter table public.events enable row level security;

create table public.event_performers (
  event_id     uuid not null references public.events (id) on delete cascade,
  performer_id uuid not null references public.performers (id),
  role         text,
  slot_start   timestamptz,
  headliner    boolean not null default false,
  primary key (event_id, performer_id)
);
alter table public.event_performers enable row level security;

create table public.ticket_types (
  id             uuid primary key default gen_random_uuid(),
  event_id       uuid not null references public.events (id) on delete cascade,
  name           text not null check (length(btrim(name)) between 2 and 60),
  description    text,
  price_cents    integer not null check (price_cents >= 0),
  currency       char(3) not null default 'EUR' check (currency = 'EUR'),
  quantity_total integer not null check (quantity_total >= 0),
  quantity_sold  integer not null default 0,
  per_order_max  integer not null default 8 check (per_order_max >= 1),
  sale_start_at  timestamptz,
  sale_end_at    timestamptz,
  is_active      boolean not null default true,
  sort           integer not null default 0,
  created_at     timestamptz not null default public.app_now(),
  constraint ticket_types_sold_in_range check (quantity_sold between 0 and quantity_total),
  constraint ticket_types_window check (sale_start_at is null or sale_end_at is null or sale_start_at < sale_end_at)
);
create index ticket_types_event_idx on public.ticket_types (event_id, sort);
alter table public.ticket_types enable row level security;

create table public.promo_codes (
  id         uuid primary key default gen_random_uuid(),
  event_id   uuid not null references public.events (id) on delete cascade,
  code       text not null check (length(btrim(code)) between 3 and 30),
  kind       text not null check (kind in ('percent', 'amount')),
  value      integer not null check (value > 0),
  max_uses   integer check (max_uses is null or max_uses > 0),
  used_count integer not null default 0 check (used_count >= 0),
  valid_from timestamptz,
  valid_to   timestamptz,
  is_active  boolean not null default true,
  created_at timestamptz not null default public.app_now(),
  constraint promo_percent_range check (kind <> 'percent' or value <= 100),
  constraint promo_used_within_max check (max_uses is null or used_count <= max_uses)
);
create unique index promo_codes_event_code_idx on public.promo_codes (event_id, lower(code));
alter table public.promo_codes enable row level security;

create table public.event_staff (
  event_id   uuid not null references public.events (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  role       text not null check (role in ('scanner', 'lead')),
  created_at timestamptz not null default public.app_now(),
  primary key (event_id, user_id)
);
create index event_staff_user_idx on public.event_staff (user_id);
alter table public.event_staff enable row level security;

-- ---------------------------------------------------------------------------
-- RLS helpers (current user = auth.uid())
-- ---------------------------------------------------------------------------
create or replace function public.is_event_org_member(p_event uuid, p_roles text[] default null)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
      from public.events e
      join public.organization_members m on m.organization_id = e.organization_id
     where e.id = p_event and m.user_id = auth.uid()
       and (p_roles is null or m.role = any (p_roles))
  )
$$;

create or replace function public.is_event_staff(p_event uuid, p_roles text[] default null)
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.event_staff s
     where s.event_id = p_event and s.user_id = auth.uid()
       and (p_roles is null or s.role = any (p_roles))
  )
$$;

grant execute on function public.is_event_org_member(uuid, text[]) to anon, authenticated, service_role;
grant execute on function public.is_event_staff(uuid, text[]) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Triggers: version bump + search text on events
-- ---------------------------------------------------------------------------
create or replace function public.events_bump_version()
returns trigger
language plpgsql
as $$
begin
  new.version := old.version + 1;
  new.updated_at := public.app_now();
  return new;
end
$$;
create trigger events_bump_version before update on public.events
  for each row execute function public.events_bump_version();

-- search_text = unaccented, lower-cased title + performer names + tags + venue city (blueprint: "trigram search on title and artists")
create or replace function public.refresh_event_search_text(p_event uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare v_text text;
begin
  select lower(extensions.unaccent(concat_ws(' ',
           e.title,
           (select string_agg(p.name, ' ') from public.event_performers ep join public.performers p on p.id = ep.performer_id where ep.event_id = e.id),
           array_to_string(e.tags, ' '),
           v.city)))
    into v_text
    from public.events e left join public.venues v on v.id = e.venue_id
   where e.id = p_event;
  update public.events set search_text = v_text where id = p_event and search_text is distinct from v_text;
end
$$;

create or replace function public.events_search_text_trigger()
returns trigger
language plpgsql
as $$
begin
  new.search_text := lower(extensions.unaccent(concat_ws(' ', new.title,
    (select string_agg(p.name, ' ') from public.event_performers ep join public.performers p on p.id = ep.performer_id where ep.event_id = new.id),
    array_to_string(new.tags, ' '),
    (select v.city from public.venues v where v.id = new.venue_id))));
  return new;
end
$$;
create trigger events_search_text before insert or update of title, tags, venue_id on public.events
  for each row execute function public.events_search_text_trigger();

create or replace function public.event_performers_refresh()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.refresh_event_search_text(coalesce(new.event_id, old.event_id));
  return null;
end
$$;
create trigger event_performers_search after insert or update or delete on public.event_performers
  for each row execute function public.event_performers_refresh();

grant execute on function public.refresh_event_search_text(uuid) to service_role;
grant execute on function public.events_bump_version() to service_role;
grant execute on function public.events_search_text_trigger() to service_role;
grant execute on function public.event_performers_refresh() to service_role;

select public.lock_function_privileges();
grant execute on function public.is_event_org_member(uuid, text[]) to anon, authenticated;
grant execute on function public.is_event_staff(uuid, text[]) to anon, authenticated;

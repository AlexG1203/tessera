-- 0001 extensions_helpers
-- Foundation: extensions, environment guard, controllable clock, error helper, fee formula,
-- display-name and ticket-code helpers. Everything later depends on these.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

-- ---------------------------------------------------------------------------
-- app_settings: service-only key/value. 'environment' decides what demo-only code may do.
-- ---------------------------------------------------------------------------
create table public.app_settings (
  key   text primary key,
  value text not null
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;

-- app_env(): unknown means production (the safe default). demo_reset() and the clock override obey it.
create or replace function public.app_env()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce((select value from public.app_settings where key = 'environment'), 'production')
$$;

-- app_now(): the single clock. Tests and the seed may override it, but ONLY outside production.
create or replace function public.app_now()
returns timestamptz
language sql
volatile
set search_path = public, pg_temp
as $$
  select case
           when public.app_env() <> 'production'
                and nullif(current_setting('app.now_override', true), '') is not null
             then current_setting('app.now_override')::timestamptz
           else clock_timestamp()
         end
$$;

-- app_error(): raise a machine-readable error. message = code, SQLSTATE class TSxxx, detail = context.
create or replace function public.app_error(p_code text, p_sqlstate text default 'TS409', p_detail text default null)
returns void
language plpgsql
as $$
begin
  -- RAISE refuses a NULL option value, so the detail is only attached when there is one.
  if p_detail is null then
    raise exception '%', p_code using errcode = p_sqlstate;
  else
    raise exception '%', p_code using errcode = p_sqlstate, detail = p_detail;
  end if;
end
$$;

-- fee_cents(): 4% of face value rounded half up, plus 40 cents, per ticket. Mirrors src/lib/domain/pricing.ts.
create or replace function public.fee_cents(p_price integer)
returns integer
language sql
immutable
as $$
  select ((p_price * 4 + 50) / 100) + 40
$$;

-- short_name(): "Maya Rusu" -> "Maya R."  (what door staff see; never the full name)
create or replace function public.short_name(p text)
returns text
language sql
immutable
as $$
  select case
           when position(' ' in btrim(p)) > 0
             then split_part(btrim(p), ' ', 1) || ' ' || upper(left(regexp_replace(btrim(p), '^.*\s', ''), 1)) || '.'
           else btrim(p)
         end
$$;

-- gen_ticket_code(): TSR-XXXX-XXXX from an alphabet without look-alikes (no 0 O 1 I L).
create or replace function public.gen_ticket_code()
returns text
language plpgsql
volatile
set search_path = public, extensions, pg_temp
as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';  -- 31 symbols
  b bytea := gen_random_bytes(8);
  s text := '';
  i int;
begin
  for i in 0..7 loop
    s := s || substr(alphabet, (get_byte(b, i) % 31) + 1, 1);
  end loop;
  return 'TSR-' || substr(s, 1, 4) || '-' || substr(s, 5, 4);
end
$$;

-- set_updated_at(): generic trigger function
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := public.app_now();
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- FUNCTION PRIVILEGES (important, found by test on the real Supabase stack)
-- Supabase ships default privileges that grant EXECUTE on every new function in `public` to
-- anon, authenticated and service_role, plus PostgreSQL's own PUBLIC execute. A SECURITY DEFINER
-- function created afterwards would therefore be callable through the public API by anyone.
-- We make the safe behaviour the default for the role that runs our migrations (postgres; it cannot
-- alter supabase_admin's defaults, and does not need to): new functions are NOT executable by API
-- roles, and every grant below/after is explicit. A test (tests/integration/security-grants.test.ts)
-- enforces this, including a probe that creates a fresh SECURITY DEFINER function.
-- ---------------------------------------------------------------------------------------------
alter default privileges for role postgres in schema public revoke execute on functions from public, anon, authenticated;
-- service_role keeps its default EXECUTE (it is the server-only role).

-- Functions created ABOVE this point already received the old defaults: fix them explicitly.
revoke execute on all functions in schema public from public, anon, authenticated;

-- Pure helpers are harmless: allow them everywhere that needs them (RLS expressions, defaults).
grant execute on function public.app_env() to anon, authenticated, service_role;
grant execute on function public.app_now() to anon, authenticated, service_role;
grant execute on function public.fee_cents(integer) to anon, authenticated, service_role;
grant execute on function public.short_name(text) to anon, authenticated, service_role;
grant execute on function public.gen_ticket_code() to service_role;
grant execute on function public.app_error(text, text, text) to service_role;
grant execute on function public.set_updated_at() to service_role;

-- ---------------------------------------------------------------------------------------------
-- lock_function_privileges(): the sweep every later migration calls as its LAST statement.
-- PostgreSQL gives PUBLIC execute on every new function and a default ACL cannot remove that, so we
-- revoke it explicitly after the fact. Functions that must be reachable through the public API are
-- re-granted by name in their own migration AFTER this call. Pattern for a migration:
--     ... create functions ...
--     select public.lock_function_privileges();
--     grant execute on function public.is_org_member(uuid, text[]) to anon, authenticated;  -- allowlisted only
-- ---------------------------------------------------------------------------------------------
create or replace function public.lock_function_privileges()
returns void
language plpgsql
set search_path = public, pg_temp
as $fn$
declare
  r record;
  -- THE allowlist: the only functions the public API roles (anon, authenticated) may execute.
  -- Everything else, in particular every SECURITY DEFINER function that moves money, stock or entry, is service_role only.
  -- Keep this list identical to PUBLIC_API_ALLOWLIST in tests/integration/security-grants.test.ts.
  allowlist constant text[] := array[
    'app_env', 'app_now', 'fee_cents', 'short_name', 'tier_held',
    'is_org_member', 'is_event_org_member', 'is_event_staff', 'is_plan_member',
    'get_availability', 'search_events',
    '_is_trusted_writer'   -- called by the guard triggers in the caller's own role; only compares current_user to a fixed list
  ];
begin
  for r in
    select p.oid::regprocedure as sig, p.proname as name
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname <> 'lock_function_privileges'
       and p.prokind in ('f', 'p')
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')  -- skip extension-owned
  loop
    execute format('revoke all on function %s from public, anon, authenticated', r.sig);
    execute format('grant execute on function %s to service_role', r.sig);
    if r.name = any (allowlist) then
      execute format('grant execute on function %s to anon, authenticated', r.sig);
    end if;
  end loop;
end
$fn$;
revoke all on function public.lock_function_privileges() from public, anon, authenticated;
grant execute on function public.lock_function_privileges() to service_role;

-- Sweep now (functions above), then re-grant the pure helpers that RLS expressions and defaults need.
select public.lock_function_privileges();
grant execute on function public.app_env() to anon, authenticated;
grant execute on function public.app_now() to anon, authenticated;
grant execute on function public.fee_cents(integer) to anon, authenticated;
grant execute on function public.short_name(text) to anon, authenticated;

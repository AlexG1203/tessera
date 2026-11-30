-- 0019 allowlist: studio_update_event may be called by signed-in organizers (it is SECURITY INVOKER, so it adds no privilege).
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
    '_is_trusted_writer',   -- called by the guard triggers in the caller's own role; only compares current_user to a fixed list
    'studio_update_event'   -- SECURITY INVOKER: runs as the organizer, so RLS, grants and guard triggers still decide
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

select public.lock_function_privileges();

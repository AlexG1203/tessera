-- The expiry sweep runs every minute. It compared expires_at with the VOLATILE public.app_now() per row, which stops
-- Postgres using the partial index on expires_at. Capture the instant ONCE so the index can be used as the table grows.
create or replace function public.expire_holds(p_limit integer default 200)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare h record; v_n int := 0; v_err int := 0; r jsonb; v_now timestamptz := public.app_now();
begin
  for h in
    select id from public.inventory_holds
     where status in ('active', 'partially_consumed') and expires_at <= v_now
     order by expires_at limit p_limit
  loop
    begin
      r := public.expire_hold(h.id);
      v_n := v_n + coalesce((r ->> 'released')::int, 0);
    exception when others then
      v_err := v_err + 1;
      raise warning 'expire_hold % failed: %', h.id, sqlerrm;
    end;
  end loop;
  return jsonb_build_object('released_items', v_n, 'errors', v_err);
end
$$;
select public.lock_function_privileges();

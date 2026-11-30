-- 0036 order view: include the event's status, so the page can say "the event was cancelled" even after the refund has finished and the order is
-- simply 'refunded' (a refund for a cancelled event reads differently from a refund for a missed payment window).
-- Patched from the live definition, with a guard that aborts the migration if the replacement did not apply.
do $patch$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'get_order_view';
  if position('''status'', ev.status' in d) = 0 then
    d := replace(d, E'''event'', jsonb_build_object(''id'', ev.id, ''slug'', ev.slug, ''title'', ev.title, ''starts_at'', ev.starts_at, ''ends_at'', ev.ends_at)',
                    E'''event'', jsonb_build_object(''id'', ev.id, ''slug'', ev.slug, ''title'', ev.title, ''starts_at'', ev.starts_at, ''ends_at'', ev.ends_at, ''status'', ev.status)');
    if position('''status'', ev.status' in d) = 0 then raise exception 'get_order_view event status patch did not apply'; end if;
    execute d;
  end if;
end
$patch$;

select public.lock_function_privileges();

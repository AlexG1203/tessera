-- 0035 order view: a buyer whose event was CANCELLED must be told so, not "your checkout expired" or "your payment arrived after the hold expired".
-- Two orders can be in this situation: one that was paid and then cancelled with its event (status cancelled, later refunded), and one whose
-- payment landed after the cancellation (status refund_required, refund reason event_cancelled). Both get the ui_state 'event_cancelled' until the
-- refund is complete, after which the order is 'refunded' like any other (and the page still says why, from the event's own status).
-- Patched from the live definition, with a guard that aborts the migration if the replacement did not apply.
do $patch$
declare d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'get_order_view';
  if position('event_cancelled' in d) = 0 then
    d := replace(d, E'    when ''refund_required'' then ''refund_in_progress''\n',
                    E'    when ''refund_required'' then case when o.note = ''event_cancelled'' then ''event_cancelled'' else ''refund_in_progress'' end\n');
    d := replace(d, E'    when ''cancelled'' then ''expired''\n', E'    when ''cancelled'' then ''event_cancelled''\n');
    if position('event_cancelled' in d) = 0 or position('then ''expired''' in d) = 0 and position('when ''expired'' then ''expired''' in d) = 0 then
      raise exception 'get_order_view patch did not apply';
    end if;
    if position('when ''cancelled'' then ''event_cancelled''' in d) = 0 then raise exception 'get_order_view cancelled branch did not apply'; end if;
    execute d;
  end if;
end
$patch$;

select public.lock_function_privileges();

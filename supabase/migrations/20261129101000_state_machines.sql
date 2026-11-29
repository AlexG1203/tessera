-- 0010b state_machines (T12)
-- Every status column may only move along the edges listed here. A direct UPDATE that skips a state, or a bug in a
-- function, raises `illegal_transition` instead of corrupting data. The same table is mirrored in
-- src/lib/domain/state-machines.ts and a test diffs the two so they cannot drift.

create or replace function public.allowed_transitions(p_machine text)
returns table (from_status text, to_status text)
language sql
immutable
as $$
  select t.from_status, t.to_status from (values
    -- order (R-03, R-04): payment failure does NOT fail the order; late success may lift expired/failed
    ('order','pending','paid'), ('order','pending','failed'), ('order','pending','expired'), ('order','pending','refund_required'),
    ('order','expired','paid'), ('order','expired','refund_required'),
    ('order','failed','paid'), ('order','failed','refund_required'),
    ('order','paid','refunded'), ('order','paid','partially_refunded'), ('order','paid','cancelled'),
    ('order','partially_refunded','refunded'), ('order','refund_required','refunded'), ('order','cancelled','refunded'),
    -- payment: provider-confirmed success may follow a failure (cancel-vs-confirm race)
    ('payment','requires_payment','processing'), ('payment','requires_payment','succeeded'), ('payment','requires_payment','failed'),
    ('payment','processing','succeeded'), ('payment','processing','failed'),
    ('payment','failed','succeeded'), ('payment','succeeded','refunded'),
    -- ticket
    ('ticket','valid','used'), ('ticket','valid','refunded'), ('ticket','valid','cancelled'),
    -- hold item: released -> consumed only in the late-payment re-reserve path
    ('hold_item','active','consumed'), ('hold_item','active','released'), ('hold_item','released','consumed'),
    -- crew seat
    ('seat','invited','claimed'), ('seat','invited','removed'), ('seat','invited','declined'), ('seat','invited','released'),
    ('seat','claimed','paying'), ('seat','claimed','removed'), ('seat','claimed','declined'), ('seat','claimed','released'),
    ('seat','paying','paid'), ('seat','paying','payment_failed'), ('seat','paying','released'),
    ('seat','payment_failed','paying'), ('seat','payment_failed','released'), ('seat','payment_failed','paid'),
    ('seat','released','paid'),
    -- crew plan: late payments may move expired/partially_completed forward
    ('plan','open','completed'), ('plan','open','partially_completed'), ('plan','open','expired'), ('plan','open','cancelled'),
    ('plan','expired','partially_completed'), ('plan','expired','completed'), ('plan','partially_completed','completed'),
    -- refund
    ('refund','queued','processing'), ('refund','processing','succeeded'), ('refund','processing','failed'), ('refund','failed','processing')
  ) as t(machine, from_status, to_status)
  where t.machine = p_machine
$$;

create or replace function public.enforce_transition()
returns trigger
language plpgsql
as $$
declare v_machine text := tg_argv[0]; v_old text; v_new text;
begin
  v_old := to_jsonb(old) ->> 'status';
  v_new := to_jsonb(new) ->> 'status';
  if v_old is distinct from v_new then
    if not exists (select 1 from public.allowed_transitions(v_machine) t where t.from_status = v_old and t.to_status = v_new) then
      raise exception 'illegal_transition' using errcode = 'TS409', detail = v_machine || ': ' || v_old || ' -> ' || v_new;
    end if;
  end if;
  return new;
end
$$;

create trigger orders_transition        before update of status on public.orders               for each row execute function public.enforce_transition('order');
create trigger payments_transition      before update of status on public.payments             for each row execute function public.enforce_transition('payment');
create trigger tickets_transition       before update of status on public.tickets              for each row execute function public.enforce_transition('ticket');
create trigger hold_items_transition    before update of status on public.inventory_hold_items for each row execute function public.enforce_transition('hold_item');
create trigger crew_seats_transition    before update of status on public.crew_seats           for each row execute function public.enforce_transition('seat');
create trigger crew_plans_transition    before update of status on public.crew_plans           for each row execute function public.enforce_transition('plan');
create trigger refunds_transition       before update of status on public.refunds              for each row execute function public.enforce_transition('refund');

select public.lock_function_privileges();

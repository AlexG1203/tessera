import type { Client } from "pg";
import { mulberry32, shuffle } from "./prng";
import { EVENTS } from "./world";
import type { SeededWorld } from "./catalog";
import { at } from "./dates";

/**
 * Seed v2, step 2: the parts of the story the demo scenarios rely on, all written through the real SQL functions.
 *   - the refunded Nocturne ticket (Radu Barbu): credential version 2, refund succeeded, order refunded, STILL counted as sold (R-11)
 *   - the two completed events: refunds (12 and 9) and door check-ins (950 and 400), using the real check_in function
 * Nocturne has NO check-ins: Scenario 3 starts with the occupancy bar at 0.
 */
export interface FinishContext {
  client: Client;
  world: SeededWorld;
  now: Date;
  shiftWeeks: number;
  refunds: Array<{ order: string; user: string }>;
  log: (m: string) => void;
}

async function refund(c: Client, orderId: string, reason: "requested") {
  const r = (await c.query("select public.request_refund(null, $1, $2) r", [orderId, reason])).rows[0].r;
  const claimed = (await c.query("select * from public.claim_refunds(5, 10) where id = $1", [r.refund_id])).rows[0];
  if (!claimed) throw new Error(`refund ${r.refund_id} was not claimable`);
  await c.query("select public.record_refund_result($1, true, $2, null, false, 10)", [r.refund_id, `re_seed_${r.refund_id.slice(0, 8)}`]);
  return r.refund_id as string;
}

export async function finishHistory(ctx: FinishContext) {
  const { client: c, world, shiftWeeks, log } = ctx;
  const rng = mulberry32(20261130 + 2);

  // ---- the refunded Nocturne ticket
  for (const r of ctx.refunds) {
    await c.query("select set_config('app.now_override', $1, false)", [new Date(ctx.now.getTime() - 3 * 86_400_000).toISOString()]);
    await refund(c, r.order, "requested");
  }
  log(`demo refunded tickets: ${ctx.refunds.length}`);

  // ---- completed events: refunds, then check-ins through the real door function
  for (const e of EVENTS.filter((x) => x.status === "completed")) {
    const ev = world.events[e.key]!;
    const eventStart = at(e.start, shiftWeeks);
    // A scanner for the event (an event_staff row), so check_in's staff check passes exactly as it does in production.
    const scanner = (await c.query("insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current, phone_change, phone_change_token, reauthentication_token) values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated','authenticated', $1, '{\"display_name\":\"Seed Scanner\"}'::jsonb, now(), now(), '','','','','','','','') returning id", [`scanner-${e.key}@seed.demo.test`])).rows[0].id as string;
    await c.query("insert into event_staff (event_id, user_id, role) values ($1,$2,'lead')", [ev.id, scanner]);

    // Refunds: whole single-ticket orders first, so a refund revokes exactly one ticket each.
    const singles = (await c.query(
      `select o.id, o.user_id from orders o join order_items oi on oi.order_id = o.id
        where o.event_id = $1 and o.status = 'paid' and oi.quantity = 1 order by o.id`, [ev.id])).rows as Array<{ id: string; user_id: string }>;
    const toRefund = shuffle(rng, singles).slice(0, e.refunded ?? 0);
    if (toRefund.length < (e.refunded ?? 0)) throw new Error(`${e.key}: not enough single-ticket orders to refund`);
    await c.query("select set_config('app.now_override', $1, false)", [new Date(eventStart.getTime() - 86_400_000).toISOString()]);
    for (const o of toRefund) await refund(c, o.id, "requested");

    // Check-ins: valid tickets only, chosen at random, scanned through check_in with a realistic spread over the doors window.
    const valid = (await c.query("select id, event_id, credential_version from tickets where event_id = $1 and status = 'valid'", [ev.id])).rows as Array<{ id: string; event_id: string; credential_version: number }>;
    const target = e.checkins ?? 0;
    if (valid.length < target) throw new Error(`${e.key}: ${valid.length} valid tickets, cannot check in ${target}`);
    const chosen = shuffle(rng, valid).slice(0, target);
    const gates = ["Main", "North", "Main", "East"];
    // Same check_in call per ticket, same clock per scan, run inside the database in batches (one round trip per batch; see history.ts for why).
    await c.query(`
      create or replace function pg_temp.seed_scans(p jsonb) returns jsonb language plpgsql as $f$
      declare it jsonb; r jsonb; bad jsonb := '[]'::jsonb;
      begin
        for it in select * from jsonb_array_elements(p) loop
          perform set_config('app.now_override', it->>'at', false);
          r := public.check_in((it->>'scanner')::uuid, (it->>'event')::uuid, (it->>'ticket')::uuid, (it->>'event')::uuid,
                               (it->>'ver')::int, it->>'gate', 'scan', null, true, 120);
          if r->>'result' <> 'entered' then bad := bad || jsonb_build_array(jsonb_build_object('i', (it->>'i')::int, 'result', r->>'result')); end if;
        end loop;
        return bad;
      end $f$`);
    const SCAN_BATCH = 250;
    for (let start = 0; start < chosen.length; start += SCAN_BATCH) {
      const payload = chosen.slice(start, start + SCAN_BATCH).map((t, k) => {
        const i = start + k;
        return {
          i, scanner, event: t.event_id, ticket: t.id, ver: t.credential_version, gate: gates[i % gates.length],
          at: new Date(eventStart.getTime() - 3_600_000 + (i / chosen.length) * 3 * 3_600_000).toISOString(),
        };
      });
      const bad = (await c.query("select pg_temp.seed_scans($1::jsonb) r", [JSON.stringify(payload)])).rows[0].r as Array<{ i: number; result: string }>;
      if (bad.length) throw new Error(`${e.key}: seed scan ${bad[0]!.i} returned ${bad[0]!.result}`);
    }
    log(`${e.key}: ${e.refunded} refunded, ${target} checked in`);
  }
  await c.query("select set_config('app.now_override', '', false)");
  // Finished events stop being on sale only AFTER their history, refunds and check-ins exist.
  for (const e of EVENTS.filter((x) => x.status === "completed")) await c.query("update events set status = 'completed' where id = $1", [world.events[e.key]!.id]);
}

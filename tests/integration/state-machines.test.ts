import { afterAll, describe, expect, it } from "vitest";
import { closePool, expectError, inRollback, q, uid } from "../helpers/db";
import { makePublishedEvent, makeTier, makeUser } from "../helpers/fixtures";
import { STATUSES, TRANSITIONS, assertTransition, canTransition, type Machine } from "@/lib/domain/state-machines";
import type { PoolClient } from "pg";

afterAll(closePool);

describe("T12 — the TypeScript and SQL transition tables are identical", () => {
  for (const machine of Object.keys(TRANSITIONS) as Machine[]) {
    it(`${machine}: same allowed edges in SQL and TypeScript`, async () => {
      const rows = await q<{ from_status: string; to_status: string }>("select from_status, to_status from allowed_transitions($1)", [machine]);
      const sql = new Set(rows.map((r) => `${r.from_status}>${r.to_status}`));
      const ts = new Set(TRANSITIONS[machine].map(([f, t]) => `${f}>${t}`));
      expect([...sql].sort()).toEqual([...ts].sort());
    });
  }

  it("every edge connects two known statuses", () => {
    for (const machine of Object.keys(TRANSITIONS) as Machine[])
      for (const [f, t] of TRANSITIONS[machine]) {
        expect(STATUSES[machine]).toContain(f);
        expect(STATUSES[machine]).toContain(t);
      }
  });

  it("terminal statuses have no outgoing edge (used, refunded/cancelled tickets; consumed items; succeeded refunds)", () => {
    const out = (m: Machine, s: string) => TRANSITIONS[m].filter(([f]) => f === s).length;
    for (const s of ["used", "refunded", "cancelled"]) expect(out("ticket", s)).toBe(0);
    expect(out("hold_item", "consumed")).toBe(0);
    expect(out("refund", "succeeded")).toBe(0);
    expect(out("payment", "refunded")).toBe(0);
  });
});

describe("TypeScript guard", () => {
  it("assertTransition accepts legal moves and no-ops, rejects everything else", () => {
    expect(() => assertTransition("order", "pending", "paid")).not.toThrow();
    expect(() => assertTransition("order", "paid", "paid")).not.toThrow();
    expect(() => assertTransition("order", "paid", "pending")).toThrow(/illegal_transition/);
    expect(() => assertTransition("ticket", "used", "valid")).toThrow(/illegal_transition/);
    expect(canTransition("payment", "failed", "succeeded")).toBe(true); // provider-confirmed success wins
    expect(canTransition("order", "pending", "pending")).toBe(false);
  });
});

/** Create one row of a machine in a given starting status. */
async function seedRow(c: PoolClient, machine: Machine, status: string): Promise<{ table: string; id: string }> {
  const { event } = await makePublishedEvent(c);
  const tier = await makeTier(c, event, { total: 50 });
  const u = (await makeUser(c)).id;
  const h = (await c.query("insert into inventory_holds (event_id,user_id,expires_at) values ($1,$2,now()+interval '10 min') returning id", [event, u])).rows[0].id;
  const item = (await c.query("insert into inventory_hold_items (hold_id,ticket_type_id,quantity) values ($1,$2,1) returning id", [h, tier])).rows[0].id;
  if (machine === "hold_item") {
    // set the status directly without going through the trigger
    await c.query("set constraints all immediate");
    await c.query("alter table inventory_hold_items disable trigger hold_items_transition");
    await c.query("update inventory_hold_items set status=$2 where id=$1", [item, status]);
    await c.query("alter table inventory_hold_items enable trigger hold_items_transition");
    return { table: "inventory_hold_items", id: item };
  }
  const order = (await c.query("insert into orders (user_id,event_id,subtotal_cents,fee_cents,total_cents,hold_id,hold_item_id,idempotency_key) values ($1,$2,2800,152,2952,$3,$4,$5) returning id", [u, event, h, item, `k-${uid()}-aaaa`])).rows[0].id;
  const force = async (table: string, trg: string, id: string) => {
    await c.query("set constraints all immediate"); // flush deferred FK checks: ALTER TABLE refuses while any are pending
    await c.query(`alter table ${table} disable trigger ${trg}`);
    await c.query(`update ${table} set status=$2 where id=$1`, [id, status]);
    await c.query(`alter table ${table} enable trigger ${trg}`);
    return { table, id };
  };
  if (machine === "order") return force("orders", "orders_transition", order);
  const pay = (await c.query("insert into payments (order_id,provider,amount_cents) values ($1,'mock',2952) returning id", [order])).rows[0].id;
  if (machine === "payment") return force("payments", "payments_transition", pay);
  if (machine === "refund") {
    const r = (await c.query("insert into refunds (order_id,payment_id,amount_cents,reason) values ($1,$2,2952,'requested') returning id", [order, pay])).rows[0].id;
    return force("refunds", "refunds_transition", r);
  }
  if (machine === "ticket") {
    const oi = (await c.query("insert into order_items (order_id,ticket_type_id,quantity,unit_price_cents,unit_fee_cents) values ($1,$2,1,2800,152) returning id", [order, tier])).rows[0].id;
    const t = (await c.query("insert into tickets (order_item_id,event_id,ticket_type_id,owner_id,attendee_name,code) values ($1,$2,$3,$4,'x',gen_ticket_code()) returning id", [oi, event, tier, u])).rows[0].id;
    return force("tickets", "tickets_transition", t);
  }
  if (machine === "seat" || machine === "plan") {
    const plan = (await c.query("select gen_random_uuid() id")).rows[0].id;
    const hp = (await c.query("insert into inventory_holds (event_id,user_id,crew_plan_id,expires_at) values ($1,$2,$3,now()+interval '10 min') returning id", [event, u, plan])).rows[0].id;
    await c.query("insert into crew_plans (id,event_id,host_id,hold_id,expires_at) values ($1,$2,$3,$4,now()+interval '10 min')", [plan, event, u, hp]);
    const seat = (await c.query("select gen_random_uuid() id")).rows[0].id;
    const it2 = (await c.query("insert into inventory_hold_items (hold_id,ticket_type_id,crew_seat_id,quantity) values ($1,$2,$3,1) returning id", [hp, tier, seat])).rows[0].id;
    await c.query("insert into crew_seats (id,plan_id,seat_no,ticket_type_id,hold_item_id) values ($1,$2,1,$3,$4)", [seat, plan, tier, it2]);
    return machine === "plan" ? force("crew_plans", "crew_plans_transition", plan) : force("crew_seats", "crew_seats_transition", seat);
  }
  throw new Error("unreachable");
}

describe("T12 — the database refuses every illegal edge and allows every legal one", () => {
  // One test per machine; inside, every (from, to) pair of statuses is tried on a real row.
  for (const machine of Object.keys(TRANSITIONS) as Machine[]) {
    it(`${machine}: all ${STATUSES[machine].length ** 2 - STATUSES[machine].length} off-diagonal pairs behave exactly as the table says`, async () => {
      let checked = 0;
      for (const from of STATUSES[machine]) {
        for (const to of STATUSES[machine]) {
          if (from === to) continue;
          await inRollback(async (c) => {
            const row = await seedRow(c, machine, from);
            if (canTransition(machine, from, to)) {
              await c.query("savepoint s");
              try { await c.query(`update ${row.table} set status=$2 where id=$1`, [row.id, to]); }
              catch (e) { throw new Error(`${machine} ${from}->${to} should be ALLOWED but failed: ${(e as Error).message}`); }
            } else {
              const e = await expectError(c, `update ${row.table} set status=$2 where id=$1`, [row.id, to]);
              expect(e.message, `${machine} ${from}->${to}`).toBe("illegal_transition");
            }
            checked++;
          });
        }
      }
      expect(checked).toBe(STATUSES[machine].length ** 2 - STATUSES[machine].length);
    }, 120_000);
  }
});

import type { Client, PoolClient } from "pg";
import { pool, q, uid } from "./db";
import { makePublishedEvent, makeTier, makeUser } from "./fixtures";

type Db = Client | PoolClient;

export interface World {
  org: string;
  event: string;
  tier: string;
  users: string[];
}

/** Committed fixtures for tests that need multiple connections. Call cleanup() in afterAll. */
export class Fixtures {
  private orgs: string[] = [];
  private users: string[] = [];

  async world(opts: { total?: number; price?: number; users?: number; perOrderMax?: number } = {}): Promise<World> {
    const c = await pool.connect();
    try {
      await c.query("begin");
      const ev = await makePublishedEvent(c, { capacity: Math.max(opts.total ?? 10, 1000) });
      const tier = await makeTier(c, ev.event, { total: opts.total ?? 10, priceCents: opts.price ?? 2800, perOrderMax: opts.perOrderMax ?? 8 });
      await c.query("update events set max_tickets_per_order = 20 where id=$1", [ev.event]);
      const users: string[] = [];
      for (let i = 0; i < (opts.users ?? 2); i++) users.push((await makeUser(c, `Buyer ${i} Test`)).id);
      await c.query("commit");
      this.orgs.push(ev.org);
      this.users.push(...users);
      return { org: ev.org, event: ev.event, tier, users };
    } catch (e) {
      await c.query("rollback");
      throw e;
    } finally {
      c.release();
    }
  }

  /** Register users created outside world() so cleanup() also removes their holds and orders. */
  adopt(userIds: string[]) { this.users.push(...userIds); }

  /** Remove everything this instance created (children first). */
  async cleanup() {
    if (this.users.length === 0 && this.orgs.length === 0) return;
    const u = this.users, o = this.orgs;
    const ev = "select id from events where organization_id = any($1)";
    // ONE transaction: plans and holds reference each other through DEFERRED foreign keys (checked at COMMIT), so they can only be
    // removed together. Separate autocommit statements would each fail the check.
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("update crew_seats set order_id = null where plan_id in (select id from crew_plans where event_id in (" + ev + "))", [o]);
      await c.query("delete from check_ins where event_id in (" + ev + ")", [o]);
      await c.query("delete from tickets where event_id in (" + ev + ")", [o]);
      await c.query("delete from refunds where order_id in (select id from orders where event_id in (" + ev + "))", [o]);
      await c.query("delete from payments where order_id in (select id from orders where event_id in (" + ev + "))", [o]);
      await c.query("delete from order_items where order_id in (select id from orders where event_id in (" + ev + "))", [o]);
      await c.query("delete from orders where event_id in (" + ev + ")", [o]);
      await c.query("delete from crew_seats where plan_id in (select id from crew_plans where event_id in (" + ev + "))", [o]);
      await c.query("delete from crew_plans where event_id in (" + ev + ")", [o]);
      await c.query("delete from inventory_hold_items where hold_id in (select id from inventory_holds where user_id = any($1) or event_id in (" + ev.replace("$1", "$2") + "))", [u, o]);
      await c.query("delete from inventory_holds where user_id = any($1) or event_id in (" + ev.replace("$1", "$2") + ")", [u, o]);
      await c.query("delete from webhook_events where event_id like 'test-%'");
      await c.query("delete from ticket_types where event_id in (" + ev + ")", [o]);
      await c.query("delete from events where organization_id = any($1)", [o]);
      await c.query("delete from venues where organization_id = any($1)", [o]);
      await c.query("delete from organizations where id = any($1)", [o]);
      await c.query("delete from auth.users where id = any($1)", [u]);
      await c.query("commit");
    } catch (e) {
      await c.query("rollback").catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }
}

export const rpc = async <T = Record<string, any>>(c: Db, fn: string, ...args: unknown[]): Promise<T> => {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(",");
  const r = await c.query(`select public.${fn}(${placeholders}) as r`, args);
  return r.rows[0].r as T;
};

export const idemKey = () => `idem-${uid()}-0000`;

/** Hold + order + payment attempt for one buyer. Returns ids. */
export async function startOrder(c: Db, w: World, userIdx = 0, qty = 1, provider: "mock" | "stripe" = "mock", promo: string | null = null) {
  const user = w.users[userIdx]!;
  const hold = await rpc<any>(c, "reserve_inventory", user, w.tier, qty, 600);
  const order = await rpc<any>(c, "create_order", user, idemKey(), hold.hold_id, provider, promo, null);
  return { user, hold, order, orderId: order.order.id as string, paymentId: order.payment.id as string };
}

let evt = 0;
export const eventId = () => `test-evt-${uid()}-${evt++}`;

/** Deliver a payment event through the same function the webhook route will call. */
export async function payEvent(
  c: Db,
  type: "payment_succeeded" | "payment_failed" | "payment_canceled" | "payment_processing",
  payment: { id: string; amount?: number; ref?: string },
  opts: { eventId?: string; provider?: string; failure?: string } = {},
) {
  return rpc<any>(c, "apply_payment_event", opts.provider ?? "mock", opts.eventId ?? eventId(), type, payment.ref ?? null, payment.id, payment.amount ?? null, opts.failure ?? null, "{}");
}

/** A fully paid order. Returns the order and its tickets. */
export async function paidOrder(c: Db, w: World, userIdx = 0, qty = 1) {
  const s = await startOrder(c, w, userIdx, qty);
  await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: s.order.order.total_cents });
  const tickets = await q<any>("select t.* from tickets t join order_items oi on oi.id = t.order_item_id where oi.order_id = $1 order by t.seq", [s.orderId]);
  return { ...s, tickets };
}

/** Assign a user as door staff for an event. */
export async function addStaff(event: string, user: string, role: "scanner" | "lead") {
  await q("insert into event_staff (event_id, user_id, role) values ($1,$2,$3) on conflict (event_id, user_id) do update set role = excluded.role", [event, user, role]);
}

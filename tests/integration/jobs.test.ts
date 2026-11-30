import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { Fixtures, payEvent, rpc, startOrder, type World } from "../helpers/commerce";
import { runExpireHolds, runRetryRefunds } from "@/lib/jobs";

/**
 * The scheduled jobs: the TypeScript runner between the database and the payment provider. The SQL (claim, back-off, manual flag)
 * is covered by refunds.test.ts; this proves the runner uses it correctly with a provider that succeeds, fails, throws, or is slow.
 */
const fx = new Fixtures();
const clients: Client[] = [];
async function conn() { const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect(); clients.push(c); return c; }

beforeAll(async () => {
  await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value");
  Object.assign(process.env, { NEXT_PUBLIC_SITE_URL: "http://localhost:3000", ALLOWED_ORIGINS: "http://localhost:3000", REFUND_MAX_ATTEMPTS: "3" });
});
afterAll(async () => { await Promise.all(clients.map((c) => c.end().catch(() => undefined))); await fx.cleanup(); await closePool(); });

/** A paid order whose late success had no stock: refund_required, with ONE queued refund that is due now. */
async function queuedRefund(w: World, c: Client) {
  const a = await startOrder(c, w, 0, 1);
  await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [a.hold.hold_id]);
  await rpc(c, "expire_holds", 200);
  await q("update ticket_types set quantity_sold = quantity_total where id=$1", [w.tier]);
  await payEvent(c, "payment_succeeded", { id: a.paymentId, amount: a.order.order.total_cents });
  await q("update payments set provider_ref = $2 where id = $1", [a.paymentId, `mock_pi_${a.paymentId.slice(0, 8)}`]);
  const refund = (await q<any>("select * from refunds where order_id=$1", [a.orderId]))[0];
  await q("update refunds set next_attempt_at = now() - interval '1 second' where id=$1", [refund.id]);
  return { ...a, refundId: refund.id as string };
}
const refund = async (id: string) => (await q<any>("select * from refunds where id=$1", [id]))[0];
const order = async (id: string) => (await q<any>("select * from orders where id=$1", [id]))[0];

describe("runRetryRefunds", () => {
  it("sends a due refund once: refund succeeded, order refunded, and the provider was asked with a stable key", async () => {
    const w = await fx.world({ total: 5, users: 1 });
    const c = await conn();
    const o = await queuedRefund(w, c);
    const calls: Array<{ paymentRef: string; amountCents: number; idempotencyKey: string }> = [];
    const spy = { async refund(i: { paymentRef: string; amountCents: number; idempotencyKey: string }) { calls.push(i); return { ok: true as const, providerRef: "re_1", pending: false }; } };
    const r = await runRetryRefunds({ provider: spy });
    expect(r.succeeded).toBeGreaterThanOrEqual(1);
    const mine = calls.find((x) => x.idempotencyKey === `refund:${o.refundId}`);
    expect(mine).toMatchObject({ amountCents: 2952 });
    expect(await refund(o.refundId)).toMatchObject({ status: "succeeded", provider_ref: "re_1" });
    expect((await order(o.orderId)).status).toBe("refunded");
    // a second run finds nothing left for it
    const again = await runRetryRefunds({ provider: spy });
    expect(calls.filter((x) => x.idempotencyKey === `refund:${o.refundId}`)).toHaveLength(1);
    void again;
  });

  it("a provider that FAILS leaves the order refund_required and schedules a retry; the batch continues", async () => {
    const w = await fx.world({ total: 5, users: 1 });
    const w2 = await fx.world({ total: 5, users: 1 });
    const c = await conn();
    const bad = await queuedRefund(w, c), good = await queuedRefund(w2, c);
    const provider = { async refund(i: { idempotencyKey: string }) { return i.idempotencyKey === `refund:${bad.refundId}` ? { ok: false as const, error: "card network down" } : { ok: true as const, providerRef: "re_ok", pending: false }; } };
    await runRetryRefunds({ provider });
    expect(await refund(bad.refundId)).toMatchObject({ status: "failed", last_error: "card network down", attempts: 1 });
    expect(new Date((await refund(bad.refundId)).next_attempt_at).getTime()).toBeGreaterThan(Date.now()); // backing off
    expect((await order(bad.orderId)).status).toBe("refund_required"); // never silently "refunded"
    expect(await refund(good.refundId)).toMatchObject({ status: "succeeded" }); // one failure did not stop the next
    expect((await order(good.orderId)).status).toBe("refunded");
  });

  it("a provider that THROWS is a failure, not a crash of the job", async () => {
    const w = await fx.world({ total: 5, users: 1 });
    const c = await conn();
    const o = await queuedRefund(w, c);
    const boom = { async refund(): Promise<never> { throw new Error("socket hang up"); } };
    const r = await runRetryRefunds({ provider: boom });
    expect(r.failed).toBeGreaterThanOrEqual(1);
    expect(await refund(o.refundId)).toMatchObject({ status: "failed", last_error: "socket hang up" });
    expect((await order(o.orderId)).status).toBe("refund_required");
  });

  it("after the maximum attempts it is flagged for a person, and the job stops touching it", async () => {
    const w = await fx.world({ total: 5, users: 1 });
    const c = await conn();
    const o = await queuedRefund(w, c);
    const down = { async refund() { return { ok: false as const, error: "still down" }; } };
    for (let i = 0; i < 3; i++) {
      await q("update refunds set next_attempt_at = now() - interval '1 second' where id=$1", [o.refundId]);
      await runRetryRefunds({ provider: down });
    }
    expect(await refund(o.refundId)).toMatchObject({ status: "failed", attempts: 3, needs_manual: true });
    expect((await order(o.orderId)).status).toBe("refund_required");
    await q("update refunds set next_attempt_at = now() - interval '1 second' where id=$1", [o.refundId]);
    const calls: string[] = [];
    await runRetryRefunds({ provider: { async refund(i: { idempotencyKey: string }) { calls.push(i.idempotencyKey); return { ok: true as const, providerRef: "x", pending: false }; } } });
    expect(calls).not.toContain(`refund:${o.refundId}`); // a person must look at it first
    expect((await q<any>("select count(*)::int n from audit_log where action = 'refund.manual_required' and entity_id = $1", [o.refundId]))[0].n).toBe(1);
  });

  it("a refund the provider accepts but has not finished stays processing until it confirms", async () => {
    const w = await fx.world({ total: 5, users: 1 });
    const c = await conn();
    const o = await queuedRefund(w, c);
    await runRetryRefunds({ provider: { async refund() { return { ok: true as const, providerRef: "re_pending", pending: true }; } } });
    expect(await refund(o.refundId)).toMatchObject({ status: "processing", provider_ref: "re_pending" });
    expect((await order(o.orderId)).status).toBe("refund_required");
    // the provider's confirmation arrives later, through the same event door the webhook uses
    await rpc(c, "apply_payment_event", "mock", `test-refund-${o.refundId}`, "refund_succeeded", "re_pending", null, null, null, "{}");
    expect(await refund(o.refundId)).toMatchObject({ status: "succeeded" });
    expect((await order(o.orderId)).status).toBe("refunded");
  });

  it("two jobs running at once never send the same refund twice", async () => {
    const w = await fx.world({ total: 5, users: 1 });
    const c = await conn();
    const o = await queuedRefund(w, c);
    let sent = 0;
    const slow = { async refund(i: { idempotencyKey: string }) { if (i.idempotencyKey === `refund:${o.refundId}`) sent++; await new Promise((r) => setTimeout(r, 150)); return { ok: true as const, providerRef: "re_race", pending: false }; } };
    await Promise.all([runRetryRefunds({ provider: slow }), runRetryRefunds({ provider: slow }), runRetryRefunds({ provider: slow })]);
    expect(sent).toBe(1);
  });
});

describe("runExpireHolds", () => {
  it("releases an overdue hold and leaves a protected one alone", async () => {
    const w = await fx.world({ total: 5, users: 2 });
    const c = await conn();
    const idle = await startOrder(c, w, 0, 1);
    const paying = await startOrder(c, w, 1, 1);
    await rpc(c, "begin_payment", w.users[1], paying.orderId, paying.paymentId, 600);
    await q("update inventory_holds set expires_at = now() - interval '1 second' where id = any($1)", [[idle.hold.hold_id, paying.hold.hold_id]]);
    const r = await runExpireHolds();
    expect(r.errors).toBe(0);
    const items = await q<any>("select hold_id, status from inventory_hold_items where hold_id = any($1)", [[idle.hold.hold_id, paying.hold.hold_id]]);
    expect(items.find((i) => i.hold_id === idle.hold.hold_id).status).toBe("released");
    expect(items.find((i) => i.hold_id === paying.hold.hold_id).status).toBe("active"); // a payment in flight is never cut off
  });
});

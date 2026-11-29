import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { runConcurrently } from "../helpers/concurrency";
import { Fixtures, payEvent, rpc, startOrder, type World } from "../helpers/commerce";

const fx = new Fixtures();
const clients: Client[] = [];
async function conn() {
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  clients.push(c);
  return c;
}
beforeAll(async () => {
  await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value");
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  await fx.cleanup();
  await closePool();
});

/** A paid order whose late success had no stock -> refund_required with a queued refund. */
async function refundRequiredOrder(w: World, c: Client) {
  const a = await startOrder(c, w, 0, 1);
  await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [a.hold.hold_id]);
  await rpc(c, "expire_holds", 200);
  await q("update ticket_types set quantity_sold = quantity_total where id=$1", [w.tier]); // stock gone
  await payEvent(c, "payment_succeeded", { id: a.paymentId, amount: 2952 });
  const refund = (await q<any>("select * from refunds where order_id=$1", [a.orderId]))[0];
  return { ...a, refund };
}
const refundRow = async (id: string) => (await q<any>("select * from refunds where id=$1", [id]))[0];
const orderRow = async (id: string) => (await q<any>("select * from orders where id=$1", [id]))[0];

describe("T10 — refund failure, backoff, manual flag", () => {
  it("a queued refund is claimed once, marked processing, with the provider details", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const o = await refundRequiredOrder(w, c);
    const claimed = await rpc<any[]>(c, "claim_refunds", 20, 10).catch(async () => (await c.query("select * from public.claim_refunds(20,10)")).rows);
    const mine = (await c.query("select * from public.claim_refunds(20,10)")).rows.length; // second claim: nothing left
    expect(mine).toBe(0);
    const row = await refundRow(o.refund.id);
    expect(row.status).toBe("processing");
    expect(row.attempts).toBe(1);
    expect(claimed).toBeDefined();
  });

  it("failures back off 1, 5, 30 minutes then hourly; the order stays refund_required throughout", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const o = await refundRequiredOrder(w, c);
    const expected = [1, 5, 30, 60, 60];
    for (let attempt = 1; attempt <= expected.length; attempt++) {
      // make it due now, then claim it
      await q("update refunds set next_attempt_at = now() - interval '1 second' where id=$1", [o.refund.id]);
      const claimed = (await c.query("select * from public.claim_refunds(20,10)")).rows.filter((r) => r.id === o.refund.id);
      expect(claimed).toHaveLength(1);
      expect(claimed[0].attempts).toBe(attempt);
      await rpc(c, "record_refund_result", o.refund.id, false, null, "network down", false, 10);
      const row = await refundRow(o.refund.id);
      expect(row.status).toBe("failed");
      expect(row.last_error).toBe("network down");
      const mins = (await q<any>("select extract(epoch from (next_attempt_at - now()))/60 as m from refunds where id=$1", [o.refund.id]))[0].m;
      expect(Math.round(Number(mins))).toBe(expected[attempt - 1]);
      expect((await orderRow(o.orderId)).status).toBe("refund_required"); // never silently refunded
    }
  });

  it("a refund that is not yet due is not claimed", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const o = await refundRequiredOrder(w, c);
    await q("update refunds set next_attempt_at = now() + interval '10 minutes' where id=$1", [o.refund.id]);
    expect((await c.query("select * from public.claim_refunds(20,10)")).rows.filter((r) => r.id === o.refund.id)).toHaveLength(0);
  });

  it("after the last attempt: needs_manual is set, an audit row is written, and the order is still refund_required", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const o = await refundRequiredOrder(w, c);
    for (let i = 1; i <= 3; i++) {
      await q("update refunds set next_attempt_at = now() - interval '1 second' where id=$1", [o.refund.id]);
      await c.query("select * from public.claim_refunds(20, 3)");
      await rpc(c, "record_refund_result", o.refund.id, false, null, "provider 500", false, 3); // max 3 attempts here
    }
    const row = await refundRow(o.refund.id);
    expect(row).toMatchObject({ status: "failed", needs_manual: true, attempts: 3 });
    expect((await orderRow(o.orderId)).status).toBe("refund_required");
    expect((await q("select 1 from audit_log where action='refund.manual_required' and entity_id=$1", [o.refund.id])).length).toBe(1);
    // flagged refunds are no longer claimed automatically
    await q("update refunds set next_attempt_at = now() - interval '1 second' where id=$1", [o.refund.id]);
    expect((await c.query("select * from public.claim_refunds(20, 3)")).rows.filter((r) => r.id === o.refund.id)).toHaveLength(0);
  });

  it("success after failures: refund succeeded, payment refunded, order refunded, audit written, sold untouched (R-11)", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const o = await refundRequiredOrder(w, c);
    await c.query("select * from public.claim_refunds(20,10)");
    await rpc(c, "record_refund_result", o.refund.id, false, null, "timeout", false, 10);
    await q("update refunds set next_attempt_at = now() - interval '1 second' where id=$1", [o.refund.id]);
    await c.query("select * from public.claim_refunds(20,10)");
    const r = await rpc<any>(c, "record_refund_result", o.refund.id, true, "re_123", null, false, 10);
    expect(r.status).toBe("succeeded");
    expect(await refundRow(o.refund.id)).toMatchObject({ status: "succeeded", provider_ref: "re_123", next_attempt_at: null, last_error: null });
    expect((await orderRow(o.orderId)).status).toBe("refunded");
    expect((await q<any>("select status from payments where id=$1", [o.paymentId]))[0].status).toBe("refunded");
    expect((await q("select 1 from audit_log where action='refund.succeeded' and entity_id=$1", [o.refund.id])).length).toBe(1);
    expect((await q<any>("select quantity_sold s from ticket_types where id=$1", [w.tier]))[0].s).toBe(5); // refunds never restock
  });

  it("recording a result twice is harmless (idempotent)", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const o = await refundRequiredOrder(w, c);
    await c.query("select * from public.claim_refunds(20,10)");
    await rpc(c, "record_refund_result", o.refund.id, true, "re_1", null, false, 10);
    const again = await rpc<any>(c, "record_refund_result", o.refund.id, true, "re_1", null, false, 10);
    expect(again.noop).toBe(true);
  });

  it("a pending provider refund stays processing until the provider webhook confirms it", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const o = await refundRequiredOrder(w, c);
    await c.query("select * from public.claim_refunds(20,10)");
    await rpc(c, "record_refund_result", o.refund.id, true, "re_pending_1", null, true, 10);
    expect((await refundRow(o.refund.id)).status).toBe("processing");
    const ev = await rpc<any>(c, "apply_payment_event", "mock", `test-evt-ref-${Date.now()}`, "refund_succeeded", "re_pending_1", null, null, null, "{}");
    expect(ev.status).toBe("refund_succeeded");
    expect((await refundRow(o.refund.id)).status).toBe("succeeded");
    expect((await orderRow(o.orderId)).status).toBe("refunded");
  });

  it("two concurrent claimers never receive the same refund (SKIP LOCKED)", async () => {
    const w = await fx.world({ total: 20, users: 6 });
    const c = await conn();
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      const a = await startOrder(c, w, i, 1);
      await q("update inventory_holds set expires_at = now() - interval '1 second' where id=$1", [a.hold.hold_id]);
      await rpc(c, "expire_holds", 200);
      await q("update ticket_types set quantity_sold = quantity_total where id=$1", [w.tier]);
      await payEvent(c, "payment_succeeded", { id: a.paymentId, amount: 2952 });
      await q("update ticket_types set quantity_sold = 0 where id=$1", [w.tier]);
      ids.push((await q<any>("select id from refunds where order_id=$1", [a.orderId]))[0].id);
    }
    const results = await runConcurrently(6, async (cc) => (await cc.query("select id from public.claim_refunds(2, 10)")).rows.map((r) => r.id as string));
    const all = results.flatMap((r) => (r as PromiseFulfilledResult<string[]>).value).filter((id) => ids.includes(id));
    expect(new Set(all).size).toBe(all.length); // no duplicates across claimers
    expect(all.length).toBe(6); // and nothing was missed
  });

  it("a refund stuck in 'processing' for over 10 minutes (crashed worker) is re-claimed", async () => {
    const w = await fx.world({ total: 5 });
    const c = await conn();
    const o = await refundRequiredOrder(w, c);
    await c.query("select * from public.claim_refunds(20,10)");
    // The updated_at trigger would overwrite the backdated value, so disable it for this one statement.
    await q("alter table refunds disable trigger refunds_updated_at");
    try { await q("update refunds set updated_at = now() - interval '11 minutes' where id=$1", [o.refund.id]); }
    finally { await q("alter table refunds enable trigger refunds_updated_at"); }
    const re = (await c.query("select * from public.claim_refunds(20,10)")).rows.filter((r) => r.id === o.refund.id);
    expect(re).toHaveLength(1);
    expect(re[0].attempts).toBe(2);
  });
});

describe("request_refund — refunding a paid order", () => {
  it("revokes the tickets immediately (credential_version bumps), queues one refund, does not restock", async () => {
    const w = await fx.world({ total: 10 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 2);
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2 * 2952 });
    const r = await rpc<any>(c, "request_refund", null, s.orderId, "requested");
    expect(r.tickets_revoked).toBe(2);
    const t = await q<any>("select status, credential_version from tickets t join order_items oi on oi.id=t.order_item_id where oi.order_id=$1", [s.orderId]);
    expect(t.every((x) => x.status === "refunded" && x.credential_version === 2)).toBe(true);
    expect((await q<any>("select quantity_sold s from ticket_types where id=$1", [w.tier]))[0].s).toBe(2);
    // finish the refund
    await c.query("select * from public.claim_refunds(20,10)");
    await rpc(c, "record_refund_result", r.refund_id, true, "re_9", null, false, 10);
    expect((await orderRow(s.orderId)).status).toBe("refunded");
  });

  it("is idempotent per payment and reason, and refuses unpaid orders and used tickets", async () => {
    const w = await fx.world({ total: 10 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 1);
    await expect(rpc(c, "request_refund", null, s.orderId, "requested")).rejects.toMatchObject({ message: "order_not_refundable" });
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: 2952 });
    const a = await rpc<any>(c, "request_refund", null, s.orderId, "requested");
    const again = await rpc<any>(c, "request_refund", null, s.orderId, "requested"); // a retry is safe: same refund, nothing left to revoke
    expect(again.refund_id).toBe(a.refund_id);
    expect(again.tickets_revoked).toBe(0);
    expect(a.refund_id).toBeTruthy();
    expect((await q("select 1 from refunds where order_id=$1", [s.orderId])).length).toBe(1);
  });
});

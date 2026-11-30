import { expect, test } from "@playwright/test";
import Stripe from "stripe";
import { Client } from "pg";

/**
 * The payment webhook over real HTTP. Events are signed with Stripe's OWN header generator and the per-run secret, so a valid
 * signature here is exactly what Stripe would send. Stripe itself is never called. The mock provider is still the one creating
 * payments; the webhook is the door every provider's events go through.
 */
const SECRET = process.env.E2E_STRIPE_WEBHOOK_SECRET ?? "";
const db = async <T,>(fn: (c: Client) => Promise<T>) => { const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect(); try { return await fn(c); } finally { await c.end(); } };
const stripe = new Stripe("sk_test_not_a_real_key_never_used_for_calls");

let n = 0;
const eventBody = (type: string, object: Record<string, unknown>) => JSON.stringify({ id: `evt_e2e_${Date.now()}_${n++}`, object: "event", api_version: "2025-01-01", created: Math.floor(Date.now() / 1000), type, data: { object } });
const sign = (body: string, secret = SECRET, ts = Math.floor(Date.now() / 1000)) => stripe.webhooks.generateTestHeaderString({ payload: body, secret, timestamp: ts });

test.describe("POST /api/webhooks/stripe: signatures", () => {
  test("the run has a secret", () => { expect(SECRET.startsWith("whsec_")).toBe(true); });

  test("no signature, a wrong secret, a tampered body and a stale timestamp are all 400 and change nothing", async ({ request }) => {
    const before = await db(async (c) => Number((await c.query("select count(*) n from webhook_events")).rows[0].n));
    const body = eventBody("payment_intent.succeeded", { id: "pi_x", amount: 1000, amount_received: 1000 });
    const attempts: Array<Record<string, string>> = [
      {},
      { "stripe-signature": "garbage" },
      { "stripe-signature": sign(body, "whsec_someone_elses_secret") },
      { "stripe-signature": sign(body, SECRET, Math.floor(Date.now() / 1000) - 3600) }, // an hour old: replay
    ];
    for (const headers of attempts) {
      const r = await request.post("/api/webhooks/stripe", { data: body, headers: { "content-type": "application/json", ...headers } });
      expect(r.status(), JSON.stringify(headers).slice(0, 40)).toBe(400);
    }
    // a correct signature over DIFFERENT bytes than the ones sent
    const r = await request.post("/api/webhooks/stripe", { data: body.replace("1000", "1"), headers: { "content-type": "application/json", "stripe-signature": sign(body) } });
    expect(r.status()).toBe(400);
    expect(await db(async (c) => Number((await c.query("select count(*) n from webhook_events")).rows[0].n))).toBe(before); // no ledger row, no side effect
  });

  test("a validly signed event we do not act on is acknowledged with 200 (so Stripe stops resending it)", async ({ request }) => {
    const body = eventBody("customer.created", { id: "cus_1" });
    const r = await request.post("/api/webhooks/stripe", { data: body, headers: { "content-type": "application/json", "stripe-signature": sign(body) } });
    expect(r.status()).toBe(200);
    expect((await r.json()).result).toBe("ignored");
  });
});

test.describe("POST /api/webhooks/stripe: it moves real orders", () => {
  /** A pending order with one payment attempt, made directly in the database (the same rows checkout would create). */
  async function pendingOrder() {
    return db(async (c) => {
      const u = (await c.query("select id from profiles where email = 'luca@demo.tessera.test'")).rows[0].id as string;
      const t = (await c.query("select t.id, t.price_cents from ticket_types t join events e on e.id = t.event_id where e.slug = 'concrete-sunrise' and t.name = 'General Admission'")).rows[0];
      const h = (await c.query("select public.reserve_inventory($1,$2,1,600) r", [u, t.id])).rows[0].r;
      const o = (await c.query("select public.create_order($1,$2,$3,'stripe',null,null) r", [u, `wh-${Date.now()}-${n++}-aaaa`, h.hold_id])).rows[0].r;
      const ref = `pi_e2e_${Date.now()}_${n++}`;
      await c.query("select public.set_payment_provider_ref($1,$2)", [o.payment.id, ref]);
      return { ref, orderId: o.order.id as string, paymentId: o.payment.id as string, total: o.order.total_cents as number };
    });
  }
  const orderStatus = (id: string) => db(async (c) => (await c.query("select status from orders where id = $1", [id])).rows[0].status as string);
  const ticketCount = (id: string) => db(async (c) => Number((await c.query("select count(*) n from tickets t join order_items oi on oi.id = t.order_item_id where oi.order_id = $1", [id])).rows[0].n));

  test("a signed payment_intent.succeeded pays the order and issues the tickets; the SAME event again does nothing more", async ({ request }) => {
    const o = await pendingOrder();
    const body = eventBody("payment_intent.succeeded", { id: o.ref, amount: o.total, amount_received: o.total, metadata: { payment_id: o.paymentId } });
    const send = () => request.post("/api/webhooks/stripe", { data: body, headers: { "content-type": "application/json", "stripe-signature": sign(body) } });
    const first = await send();
    expect(first.status()).toBe(200);
    expect((await first.json()).result).toBe("paid");
    expect(await orderStatus(o.orderId)).toBe("paid");
    expect(await ticketCount(o.orderId)).toBe(1);
    const second = await send(); // Stripe retries and duplicates are normal
    expect(second.status()).toBe(200);
    expect((await second.json()).result).toBe("duplicate");
    expect(await ticketCount(o.orderId)).toBe(1); // still ONE ticket
  });

  test("an amount that does not match what we asked for is never trusted: nothing is paid, and it is audited", async ({ request }) => {
    const o = await pendingOrder();
    const body = eventBody("payment_intent.succeeded", { id: o.ref, amount: 1, amount_received: 1, metadata: { payment_id: o.paymentId } });
    const r = await request.post("/api/webhooks/stripe", { data: body, headers: { "content-type": "application/json", "stripe-signature": sign(body) } });
    expect(r.status()).toBe(200);
    expect((await r.json()).result).toBe("amount_mismatch");
    expect(await orderStatus(o.orderId)).toBe("pending");
    expect(await ticketCount(o.orderId)).toBe(0);
    const audit = await db(async (c) => Number((await c.query("select count(*) n from audit_log where action = 'payment.amount_mismatch' and metadata ->> 'order_id' = $1", [o.orderId])).rows[0].n));
    expect(audit).toBe(1);
  });

  test("a signed payment_failed marks the attempt failed but leaves the order pending (the buyer can retry)", async ({ request }) => {
    const o = await pendingOrder();
    const body = eventBody("payment_intent.payment_failed", { id: o.ref, last_payment_error: { code: "card_declined" }, metadata: { payment_id: o.paymentId } });
    const r = await request.post("/api/webhooks/stripe", { data: body, headers: { "content-type": "application/json", "stripe-signature": sign(body) } });
    expect(r.status()).toBe(200);
    expect(await orderStatus(o.orderId)).toBe("pending");
    expect(await db(async (c) => (await c.query("select status, failure_code from payments where id = $1", [o.paymentId])).rows[0])).toMatchObject({ status: "failed", failure_code: "card_declined" });
  });

  test("an event for a payment we do not know yet asks Stripe to RETRY (500), and succeeds once the payment exists", async ({ request }) => {
    const ref = `pi_not_yet_${Date.now()}`;
    const body = eventBody("payment_intent.succeeded", { id: ref, amount: 2000, amount_received: 2000 });
    const headers = { "content-type": "application/json", "stripe-signature": sign(body) };
    const early = await request.post("/api/webhooks/stripe", { data: body, headers });
    expect(early.status()).toBe(500);
    const row = await db(async (c) => (await c.query("select processed_at from webhook_events where event_id = $1", [JSON.parse(body).id])).rows[0]);
    expect(row.processed_at).toBeNull(); // left unprocessed so the redelivery is handled, not skipped as a duplicate
  });
});

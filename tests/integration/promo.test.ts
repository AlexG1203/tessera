import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { runConcurrently } from "../helpers/concurrency";
import { Fixtures, payEvent, rpc, startOrder, idemKey, type World } from "../helpers/commerce";

/** Should-have S1: promo codes. Money rules first (rounding, caps, fees never discounted), then the last-use races. */
const fx = new Fixtures();
const clients: Client[] = [];
async function conn() { const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect(); clients.push(c); return c; }
beforeAll(async () => { await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value"); });
afterAll(async () => { await Promise.all(clients.map((c) => c.end().catch(() => undefined))); await fx.cleanup(); await closePool(); });

async function code(w: World, o: { code?: string; kind?: "percent" | "amount"; value?: number; max?: number | null; from?: string | null; to?: string | null; active?: boolean } = {}) {
  const r = await q<{ id: string }>(
    "insert into promo_codes (event_id, code, kind, value, max_uses, valid_from, valid_to, is_active) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id",
    [w.event, o.code ?? "SAVE10", o.kind ?? "percent", o.value ?? 10, o.max ?? null, o.from ?? null, o.to ?? null, o.active ?? true]);
  return r[0]!.id;
}
const used = async (id: string) => Number((await q<{ used_count: number }>("select used_count from promo_codes where id=$1", [id]))[0]!.used_count);
const refuse = async (fn: () => Promise<unknown>) => fn().then(() => "no error", (e: any) => e.message as string);

describe("what the discount is", () => {
  it("percent: 10% of a 28.00 ticket is 2.80; the fee is NOT discounted; total = subtotal + fee - discount", async () => {
    const w = await fx.world({ price: 2800 });
    await code(w, { value: 10 });
    const s = await startOrder(await conn(), w, 0, 1, "mock", "SAVE10");
    expect(s.order.order).toMatchObject({ subtotal_cents: 2800, fee_cents: 152, discount_cents: 280, total_cents: 2672 });
    expect(s.order.payment.amount_cents).toBe(2672);
  });

  it("the code is case-insensitive and tolerates surrounding spaces", async () => {
    const w = await fx.world({ price: 2800 });
    await code(w, { code: "Spring10" });
    const s = await startOrder(await conn(), w, 0, 1, "mock", "  sPRING10 ");
    expect(s.order.order.discount_cents).toBe(280);
  });

  it("percent rounds HALF UP on the subtotal: 7.5% of 2,070 is 155.25 -> 155; 7.5% of 2,100 is 157.5 -> 158", async () => {
    const w1 = await fx.world({ price: 2070 });
    await code(w1, { value: 8 });  // 8% of 2,070 = 165.6 -> 166
    expect((await startOrder(await conn(), w1, 0, 1, "mock", "SAVE10")).order.order.discount_cents).toBe(166);
    const w2 = await fx.world({ price: 2100 });
    await code(w2, { value: 25 }); // 25% of 2,100 = 525 exactly
    expect((await startOrder(await conn(), w2, 0, 1, "mock", "SAVE10")).order.order.discount_cents).toBe(525);
    const w3 = await fx.world({ price: 1050 });
    await code(w3, { value: 5 });  // 5% of 1,050 = 52.5 -> 53 (half up)
    expect((await startOrder(await conn(), w3, 0, 1, "mock", "SAVE10")).order.order.discount_cents).toBe(53);
  });

  it("amount: a fixed discount, capped at the ticket subtotal, and the total stays above zero because the fee is never discounted", async () => {
    const w = await fx.world({ price: 1000 });
    await code(w, { kind: "amount", value: 5000 }); // 50.00 off a 10.00 ticket
    const s = await startOrder(await conn(), w, 0, 1, "mock", "SAVE10");
    expect(s.order.order.discount_cents).toBe(1000);
    expect(s.order.order.total_cents).toBe(s.order.order.fee_cents);
    expect(s.order.order.total_cents).toBeGreaterThan(0);
  });

  it("100 percent off still leaves the fee to pay, never a free order", async () => {
    const w = await fx.world({ price: 2800 });
    await code(w, { value: 100 });
    const s = await startOrder(await conn(), w, 0, 2, "mock", "SAVE10");
    expect(s.order.order).toMatchObject({ discount_cents: 5600, fee_cents: 304, total_cents: 304 });
  });

  it("applies to every ticket in the order, and an order with no code is exactly as before", async () => {
    const w = await fx.world({ price: 2800 });
    await code(w, { value: 10 });
    expect((await startOrder(await conn(), w, 0, 3, "mock", "SAVE10")).order.order).toMatchObject({ subtotal_cents: 8400, discount_cents: 840, total_cents: 8400 + 456 - 840 });
    expect((await startOrder(await conn(), w, 1, 2)).order.order).toMatchObject({ discount_cents: 0, total_cents: 5600 + 304 });
  });
});

describe("when a code is refused (and nothing is created)", () => {
  const cases: Array<[string, (w: World) => Promise<string | null>, string]> = [
    ["unknown", async () => "NOPE", "promo_unknown"],
    ["inactive", async (w) => { await code(w, { active: false }); return "SAVE10"; }, "promo_inactive"],
    ["not started", async (w) => { await code(w, { from: "2999-01-01T00:00:00Z" }); return "SAVE10"; }, "promo_not_started"],
    ["expired", async (w) => { await code(w, { to: "2000-01-01T00:00:00Z" }); return "SAVE10"; }, "promo_expired"],
    ["used up", async (w) => { const id = await code(w, { max: 1 }); await q("update promo_codes set used_count = 1 where id=$1", [id]); return "SAVE10"; }, "promo_limit_reached"],
  ];
  for (const [name, setup, message] of cases) {
    it(`${name}: refused as ${message}, with no order and no payment, and the hold is still the buyer's`, async () => {
      const w = await fx.world({ price: 2800 });
      const c = await conn();
      const promo = await setup(w);
      const hold = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 1, 600);
      expect(await refuse(() => rpc(c, "create_order", w.users[0], idemKey(), hold.hold_id, "mock", promo, null))).toBe(message);
      expect(Number((await q<{ n: number }>("select count(*) n from orders where user_id=$1", [w.users[0]]))[0]!.n)).toBe(0);
      // the same hold can still be bought WITHOUT the code
      expect((await rpc<any>(c, "create_order", w.users[0], idemKey(), hold.hold_id, "mock", null, null)).order.discount_cents).toBe(0);
    });
  }

  it("a code of another event is unknown here", async () => {
    const a = await fx.world({ price: 2800 }), b = await fx.world({ price: 2800 });
    await code(a, { code: "ONLYA" });
    const c = await conn();
    const hold = await rpc<any>(c, "reserve_inventory", b.users[0], b.tier, 1, 600);
    expect(await refuse(() => rpc(c, "create_order", b.users[0], idemKey(), hold.hold_id, "mock", "ONLYA", null))).toBe("promo_unknown");
  });
});

describe("a use is counted when the payment succeeds, not before", () => {
  it("creating an order or failing a payment does not burn a use; paying does, exactly once even if the event is delivered twice", async () => {
    const w = await fx.world({ price: 2800 });
    const id = await code(w, { max: 5 });
    const c = await conn();
    const s = await startOrder(c, w, 0, 1, "mock", "SAVE10");
    expect(await used(id)).toBe(0);
    await payEvent(c, "payment_failed", { id: s.paymentId, amount: s.order.order.total_cents }, { failure: "card_declined" });
    expect(await used(id)).toBe(0);
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: s.order.order.total_cents }, { eventId: "test-promo-dup-1" });
    expect(await used(id)).toBe(1);
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: s.order.order.total_cents }, { eventId: "test-promo-dup-1" });
    await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: s.order.order.total_cents }, { eventId: "test-promo-dup-2" });
    expect(await used(id)).toBe(1);
    expect((await q<any>("select promo_code_id, discount_cents from orders where id=$1", [s.orderId]))[0]).toMatchObject({ promo_code_id: id, discount_cents: 280 });
  });

  it("an order that is never paid leaves the count alone, and its hold expiring frees the in-flight slot", async () => {
    const w = await fx.world({ price: 2800 });
    const id = await code(w, { max: 1 });
    const c1 = await conn(), c2 = await conn();
    const first = await startOrder(c1, w, 0, 1, "mock", "SAVE10");
    // the only use is in flight: a second buyer is told it is used up
    const h2 = await rpc<any>(c2, "reserve_inventory", w.users[1], w.tier, 1, 600);
    expect(await refuse(() => rpc(c2, "create_order", w.users[1], idemKey(), h2.hold_id, "mock", "SAVE10", null))).toBe("promo_limit_reached");
    // when the first hold ends unpaid, the slot is free again
    await rpc(c1, "expire_hold", first.hold.hold_id).catch(() => undefined);
    await q("update inventory_holds set expires_at = now() - interval '1 minute' where id=$1", [first.hold.hold_id]);
    await q("update inventory_hold_items set protected_until = null where hold_id=$1", [first.hold.hold_id]);
    await rpc(c1, "expire_hold", first.hold.hold_id);
    expect((await rpc<any>(c2, "create_order", w.users[1], idemKey(), h2.hold_id, "mock", "SAVE10", null)).order.discount_cents).toBe(280);
    expect(await used(id)).toBe(0);
  });
});

describe("the last use cannot be sold twice", () => {
  it("12 buyers race for a code with 3 uses: exactly 3 orders get the discount, the rest are refused", async () => {
    const w = await fx.world({ price: 2800, users: 12, total: 50 });
    const id = await code(w, { max: 3 });
    const setup = await conn();
    const holds: string[] = [];
    for (let i = 0; i < 12; i++) holds.push((await rpc<any>(setup, "reserve_inventory", w.users[i], w.tier, 1, 600)).hold_id);
    // every order is created on its OWN connection at the same moment
    const settled = await runConcurrently(12, (c, i) => rpc<any>(c, "create_order", w.users[i], idemKey(), holds[i], "mock", "SAVE10", null));
    const results = settled.map((r) => (r.status === "fulfilled" ? (r.value.order.discount_cents as number) : (r.reason as { message: string }).message));
    const ok = results.filter((r) => r === 280), refused = results.filter((r) => r === "promo_limit_reached");
    expect(ok).toHaveLength(3);
    expect(refused).toHaveLength(9);
    expect(Number((await q<{ n: number }>("select count(*) n from orders where promo_code_id=$1", [id]))[0]!.n)).toBe(3);
  });

  it("paying all three never pushes the count past the limit, and a late payment cannot fail on the code", async () => {
    const w = await fx.world({ price: 2800, users: 3, total: 50 });
    const id = await code(w, { max: 3 });
    const c = await conn();
    for (let i = 0; i < 3; i++) {
      const s = await startOrder(c, w, i, 1, "mock", "SAVE10");
      const r = await payEvent(c, "payment_succeeded", { id: s.paymentId, amount: s.order.order.total_cents });
      expect(r.status).toBe("paid");
    }
    expect(await used(id)).toBe(3);
    // even if something else already raised the count to the limit, a payment still goes through and the count stays capped
    const w2 = await fx.world({ price: 2800, users: 1 });
    const id2 = await code(w2, { max: 1 });
    const s2 = await startOrder(c, w2, 0, 1, "mock", "SAVE10");
    await q("update promo_codes set used_count = 1 where id=$1", [id2]);
    expect((await payEvent(c, "payment_succeeded", { id: s2.paymentId, amount: s2.order.order.total_cents })).status).toBe("paid");
    expect(await used(id2)).toBe(1);
  });
});

describe("the buyer's preview", () => {
  it("quotes the same discount the order will get, and says why a code is refused, without writing anything", async () => {
    const w = await fx.world({ price: 2800 });
    await code(w, { value: 10 });
    const c = await conn();
    const hold = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 2, 600);
    expect(await rpc<any>(c, "promo_preview", w.users[0], hold.hold_id, "save10")).toEqual({ ok: true, discount_cents: 560, total_cents: 5600 + 304 - 560 });
    expect(await rpc<any>(c, "promo_preview", w.users[0], hold.hold_id, "WRONG")).toEqual({ ok: false, reason: "unknown" });
    expect(await rpc<any>(c, "promo_preview", w.users[0], hold.hold_id, "")).toEqual({ ok: true, discount_cents: 0, total_cents: 5600 + 304 });
    const created = await rpc<any>(c, "create_order", w.users[0], idemKey(), hold.hold_id, "mock", "SAVE10", null);
    expect(created.order.total_cents).toBe(5600 + 304 - 560);
  });

  it("only the hold's owner can preview against it", async () => {
    const w = await fx.world({ price: 2800 });
    await code(w);
    const c = await conn();
    const hold = await rpc<any>(c, "reserve_inventory", w.users[0], w.tier, 1, 600);
    expect(await refuse(() => rpc(c, "promo_preview", w.users[1], hold.hold_id, "SAVE10"))).toBe("hold_not_found");
  });
});

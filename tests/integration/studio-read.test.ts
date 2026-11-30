import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { runSeed } from "../../scripts/seed";
import { csvCell, toCsv } from "@/lib/domain/csv";

/** Studio read models against the seeded world, as the three Nocturne identities and a stranger. */
const NOW = new Date("2026-11-30T12:00:00+02:00");
let c: Client;
const one = async (sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0] as Record<string, any>;
let org: string, dani: string, sara: string, mihai: string, other: string, nocturne: string;

beforeAll(async () => {
  await runSeed({ reset: true, quiet: true, now: NOW });
  c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  await c.query("select set_config('app.now_override', $1, false)", [NOW.toISOString()]);
  org = (await one("select id from organizations where slug = 'nocturne-collective'")).id;
  const u = async (email: string) => (await one("select id from profiles where email = $1", [email])).id as string;
  dani = await u("dani@nocturne.demo.test");
  sara = await u("sara@nocturne.demo.test");
  mihai = await u("mihai@nocturne.demo.test");
  other = await u("maya@demo.tessera.test");
  nocturne = (await one("select id from events where slug = 'nocturne-warehouse-07'")).id;
});
afterAll(async () => c.end());
const call = async (sql: string, p: unknown[]) => (await c.query(sql, p)).rows[0].r;

describe("studio_overview", () => {
  it("Nocturne's pace reads 1,090 of 1,200 sold and ON PACE at the reference moment (blueprint scenario 2)", async () => {
    const o = await call("select public.studio_overview($1,$2) r", [dani, org]);
    expect(o.pace).toMatchObject({ slug: "nocturne-warehouse-07", sold: 1090, capacity_active: 1200, state: "on_pace" });
    expect(o.pace.target_to_date).toBeGreaterThan(1050);
    expect(o.pace.target_to_date).toBeLessThan(1140);
  });

  it("eight weekly buckets, oldest first, and the buckets never add up to more than the all-time revenue", async () => {
    const o = await call("select public.studio_overview($1,$2) r", [dani, org]);
    expect(o.sales).toHaveLength(8);
    const weeks = o.sales.map((w: { week_start: string }) => w.week_start);
    expect([...weeks].sort()).toEqual(weeks);
    const sum = o.sales.reduce((n: number, w: { revenue_cents: number }) => n + Number(w.revenue_cents), 0);
    expect(sum).toBeLessThanOrEqual(Number(o.kpis.revenue_cents) + 1);
    expect(o.kpis.tickets_sold).toBeGreaterThan(1000);
  });

  it("revenue is exactly the paid orders minus the refunds that went out, and only this organization's", async () => {
    const o = await call("select public.studio_overview($1,$2) r", [dani, org]);
    const paid = await one(`select coalesce(sum(o.total_cents),0)::bigint s from orders o join events e on e.id=o.event_id where e.organization_id=$1 and o.status in ('paid','partially_refunded','refund_required','refunded')`, [org]);
    const refunded = await one(`select coalesce(sum(r.amount_cents),0)::bigint s from refunds r join orders o on o.id=r.order_id join events e on e.id=o.event_id where e.organization_id=$1 and r.status='succeeded'`, [org]);
    expect(Number(o.kpis.revenue_cents)).toBe(Number(paid.s) - Number(refunded.s));
    const orders = await one(`select count(*)::int n from orders o join events e on e.id=o.event_id where e.organization_id=$1 and o.status in ('paid','partially_refunded')`, [org]);
    expect(o.kpis.orders).toBe(orders.n);
    expect(o.kpis.avg_order_cents).toBe(Math.round(Number(o.kpis.revenue_cents) / o.kpis.orders));
  });

  it("owner, manager and viewer all see the same numbers (a viewer reads, only writes are refused)", async () => {
    const a = await call("select public.studio_overview($1,$2) r", [dani, org]);
    for (const who of [sara, mihai]) expect((await call("select public.studio_overview($1,$2) r", [who, org])).kpis).toEqual(a.kpis);
  });

  it("someone outside the organization gets a 404, as does an unknown organization", async () => {
    for (const [user, o] of [[other, org], [dani, "00000000-0000-0000-0000-000000000000"]] as const) {
      const e = await c.query("select public.studio_overview($1,$2)", [user, o]).then(() => null, (x) => x);
      expect(e?.message).toBe("not_found");
      expect(e?.code).toBe("TS404");
    }
  });
});

describe("studio_recent_orders and refund alerts", () => {
  it("ten newest, the buyer shown as a short name and never an email", async () => {
    const r = await call("select public.studio_recent_orders($1,$2,10) r", [dani, org]);
    expect(r).toHaveLength(10);
    expect(JSON.stringify(r)).not.toMatch(/@/);
    const times = r.map((x: { at: string }) => Date.parse(x.at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });
  it("counts only refunds that need a person", async () => {
    expect((await call("select public.studio_refund_alerts($1,$2) r", [dani, org])).needs_manual).toBe(0);
  });
});

describe("studio_attendees", () => {
  it("lists every ticket of the event with its buyer email, tier and states; the totals add up", async () => {
    const r = await call("select public.studio_attendees($1,$2,null,null,200) r", [dani, nocturne]);
    expect(r.totals.tickets).toBe(r.totals.valid + r.totals.used + r.totals.refunded + r.totals.cancelled);
    expect(r.rows[0]).toHaveProperty("email");
    const refunded = await call("select public.studio_attendees($1,$2,null,'refunded',50) r", [dani, nocturne]);
    expect(refunded.rows.length).toBeGreaterThanOrEqual(1); // Radu's refunded ticket stays listed
    expect(refunded.rows.every((x: { ticket_status: string }) => x.ticket_status === "refunded")).toBe(true);
  });

  it("search finds by name, email and code; a % or _ is just text, not a wildcard", async () => {
    const maya = await call("select public.studio_attendees($1,$2,'maya',null,50) r", [dani, nocturne]);
    expect(maya.rows.length).toBeGreaterThanOrEqual(1);
    expect(maya.rows.every((x: { attendee: string; email: string }) => /maya/i.test(x.attendee + x.email))).toBe(true);
    const code = maya.rows[0].code as string;
    const byCode = await call("select public.studio_attendees($1,$2,$3,null,50) r", [dani, nocturne, code.toLowerCase()]);
    expect(byCode.rows.map((x: { code: string }) => x.code)).toContain(code);
    expect((await call("select public.studio_attendees($1,$2,'%',null,50) r", [dani, nocturne])).rows).toEqual([]);
    expect((await call("select public.studio_attendees($1,$2,'_',null,50) r", [dani, nocturne])).rows).toEqual([]);
  });

  it("keyset pages never repeat or skip a ticket", async () => {
    const seen: string[] = [];
    let after: { issued_at: string; ticket_id: string } | null = null;
    for (let i = 0; i < 40; i++) {
      const page: { rows: Array<{ ticket_id: string; issued_at: string }> } = await call("select public.studio_attendees($1,$2,null,null,100,$3,$4) r", [dani, nocturne, after?.issued_at ?? null, after?.ticket_id ?? null]);
      seen.push(...page.rows.map((x) => x.ticket_id));
      if (page.rows.length < 100) break;
      after = page.rows[page.rows.length - 1]!;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe((await one("select count(*)::int n from tickets where event_id = $1", [nocturne])).n);
  });

  it("another organization's member gets a 404", async () => {
    const e = await c.query("select public.studio_attendees($1,$2)", [other, nocturne]).then(() => null, (x) => x);
    expect(e?.message).toBe("not_found");
  });
});

describe("CSV: spreadsheets must not run attendee-controlled text", () => {
  it("quotes commas, quotes and newlines, and defuses formulas", () => {
    expect(csvCell("Ana, Maria")).toBe('"Ana, Maria"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    for (const bad of ['=HYPERLINK("http://x")', "+1+1", "-2", "@SUM(A1)", "\tx", "\rx"]) expect(csvCell(bad).replace(/^"/, "")).toMatch(/^'/);
    expect(csvCell(null)).toBe("");
    expect(csvCell(5)).toBe("5");
  });
  it("starts with a byte order mark, uses CRLF, and has a header even with no rows", () => {
    expect(toCsv(["A", "B"], [["x", "y,z"]])).toBe('﻿A,B\r\nx,"y,z"\r\n');
    expect(toCsv(["A"], [])).toBe("﻿A\r\n");
  });
});

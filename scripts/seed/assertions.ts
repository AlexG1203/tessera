import type { Client } from "pg";

/**
 * Seed assertions (T15, A1 to A16). They compare the DATABASE with literal numbers copied from the blueprint, not with
 * world.ts, so drift in either one is caught. A failing assertion makes the seed (and `seed:reset`) exit non-zero.
 * Pure SQL against the seeded database; never writes.
 */
export interface AssertionResult { id: string; title: string; ok: boolean; detail?: string }

type Q = (sql: string, params?: unknown[]) => Promise<any[]>;
const query = (c: Client): Q => async (sql, params) => (await c.query(sql, params)).rows;

export async function runAssertions(client: Client, opts: { shiftWeeks?: number } = {}): Promise<AssertionResult[]> {
  const q = query(client);
  const out: AssertionResult[] = [];
  const check = (id: string, title: string, ok: boolean, detail?: string) => out.push({ id, title, ok, detail: ok ? undefined : detail });
  const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  // A1 quantity_sold equals the tickets that are not cancelled (refunded tickets stay counted: R-11)
  {
    const r = await q(`select t.id from ticket_types t where t.quantity_sold <> (select count(*) from tickets k where k.ticket_type_id = t.id and k.status in ('valid','used','refunded'))`);
    check("A1", "quantity_sold = valid + used + refunded tickets, per tier", r.length === 0, `${r.length} tiers differ`);
  }
  // A2 sold + held <= total; nothing held at seed end
  {
    const r = await q(`select t.id, t.quantity_sold, tier_held(t.id) h, t.quantity_total from ticket_types t where t.quantity_sold + tier_held(t.id) > t.quantity_total`);
    const held = await q(`select coalesce(sum(tier_held(id)),0)::int h from ticket_types`);
    check("A2", "sold + held <= total, and nothing is held at seed end", r.length === 0 && held[0].h === 0, JSON.stringify({ over: r.length, held: held[0].h }));
  }
  // A3 capacities
  {
    const r = await q(`select e.slug from events e join venues v on v.id = e.venue_id
                        where e.capacity > v.capacity or e.capacity <> (select sum(quantity_total) from ticket_types t where t.event_id = e.id)`);
    check("A3", "tier quantities sum to the event capacity; event capacity fits the venue", r.length === 0, r.map((x) => x.slug).join(", "));
  }
  // A4 order arithmetic
  {
    const r = await q(`select o.id from orders o
                        join lateral (select sum(quantity*unit_price_cents) s, sum(quantity*unit_fee_cents) f, bool_and(unit_fee_cents = public.fee_cents(unit_price_cents)) fee_ok from order_items where order_id = o.id) i on true
                       where o.total_cents <> o.subtotal_cents + o.fee_cents - o.discount_cents or o.subtotal_cents <> i.s or o.fee_cents <> i.f or not i.fee_ok`);
    check("A4", "total = subtotal + fee - discount; items add up; fee follows the formula", r.length === 0, `${r.length} orders`);
  }
  // A5 revenue and issued tickets
  {
    // Set-based on purpose: tickets and ordered quantities are each counted ONCE per order in a grouped subquery, then joined.
    // The earlier per-order correlated form ran for 53 minutes under load and stalled the whole test run.
    const r = await q(`select o.id
                         from orders o
                         join (select order_id, sum(quantity)::int as ordered from order_items group by order_id) q on q.order_id = o.id
                         left join (select oi.order_id, count(*)::int as issued from tickets k join order_items oi on oi.id = k.order_item_id group by oi.order_id) t on t.order_id = o.id
                        where o.status = 'paid' and coalesce(t.issued, 0) <> q.ordered`);
    check("A5", "every paid order has exactly its quantity of tickets", r.length === 0, `${r.length} orders`);
  }
  // A6 check-ins
  {
    const r = await q(`select e.slug, (select count(*) from check_ins c where c.event_id = e.id and c.result = 'entered')::int entered,
                              (select count(*) from tickets k where k.event_id = e.id and k.status = 'used')::int used from events e`);
    check("A6", "entered check-ins = tickets marked used, for every event", r.every((x) => x.entered === x.used), JSON.stringify(r.filter((x) => x.entered !== x.used)));
  }
  // A7 the catalog, cell by cell, against a literal copy of the blueprint (all-in prices in cents)
  {
    const BP: Array<[string, string, number, number, number]> = [
      ["nocturne-warehouse-07", "Early Bird", 2328, 200, 200], ["nocturne-warehouse-07", "General Admission", 2952, 740, 800], ["nocturne-warehouse-07", "Fast Lane", 4200, 150, 200],
      ["concrete-sunrise", "General Admission", 1600, 280, 600], ["halcyon-arena-night", "General", 4720, 300, 4000], ["halcyon-arena-night", "VIP", 9400, 100, 1000],
      ["lowlight", "General Admission", 1288, 450, 450], ["stage-left-comedy-night", "General", 1496, 140, 280], ["mercury-hall-ana-velis", "General", 3992, 250, 1500],
      ["old-town-jazz-nights", "General", 1912, 120, 350], ["carpathian-sessions", "Standing", 3680, 300, 1500], ["carpathian-sessions", "Seated", 5760, 200, 800],
      ["carpathian-sessions", "VIP", 12520, 0, 100], ["founders-summit-ro", "Early Bird", 12520, 150, 200], ["founders-summit-ro", "Standard", 18760, 0, 600],
      ["midnight-run-10k", "Registration", 3160, 200, 2000], ["hyperlink-conf", "Student", 2640, 40, 100], ["hyperlink-conf", "Standard", 9400, 20, 400],
      ["folia-open-air", "General", 4200, 120, 4000], ["saltwave-festival", "3-Day Pass", 12520, 300, 12000], ["saltwave-festival", "VIP 3-Day", 27080, 150, 1500],
      ["saltwave-festival", "Saturday Pass", 5760, 50, 4500], ["tideline", "2-Day Pass", 8880, 150, 6000], ["autumn-lights", "General", 3680, 1000, 1100],
      ["autumn-lights", "VIP", 7840, 80, 100], ["velvet-basement-vol-4", "General", 1600, 450, 500],
    ];
    const rows = await q(`select e.slug, t.name, t.price_cents + public.fee_cents(t.price_cents) all_in, t.quantity_sold sold, t.quantity_total qty
                            from ticket_types t join events e on e.id = t.event_id order by e.slug, t.sort`);
    const got = rows.map((r) => [r.slug, r.name, r.all_in, r.sold, r.qty]).sort();
    check("A7", "26 tiers match the blueprint table (all-in price, sold, quantity)", eq(got, [...BP].sort()), `${got.length} tiers in the database`);
  }
  // A8 the Nocturne demo facts
  {
    const av = await q(`select t.name, t.quantity_total - t.quantity_sold - tier_held(t.id) a from ticket_types t join events e on e.id = t.event_id where e.slug = 'nocturne-warehouse-07' order by t.sort`);
    const maya = await q(`select count(*)::int n from tickets k join profiles p on p.id = k.owner_id where p.email = 'maya@demo.tessera.test' and k.status = 'valid' and k.event_id = (select id from events where slug = 'nocturne-warehouse-07') and k.credential_version = 1`);
    const luca = await q(`select count(*)::int n from tickets k join profiles p on p.id = k.owner_id where p.email = 'luca@demo.tessera.test' and k.status = 'valid' and k.event_id = (select id from events where slug = 'nocturne-warehouse-07')`);
    const radu = await q(`select k.status, k.credential_version v, o.status os from tickets k join profiles p on p.id = k.owner_id join order_items oi on oi.id = k.order_item_id join orders o on o.id = oi.order_id where p.email = 'radu@seed.demo.test'`);
    const entered = await q(`select count(*)::int n from check_ins c where c.event_id = (select id from events where slug = 'nocturne-warehouse-07') and c.result = 'entered'`);
    const ok = eq(av.map((x) => [x.name, Number(x.a)]), [["Early Bird", 0], ["General Admission", 60], ["Fast Lane", 50]]) && maya[0].n === 1 && luca[0].n === 1
      && radu.length === 1 && radu[0].status === "refunded" && radu[0].v === 2 && radu[0].os === "refunded" && entered[0].n === 0;
    check("A8", "Nocturne: availability 0/60/50; Maya and Luca each hold a valid ticket; the refunded ticket has version 2; 0 entered", ok, JSON.stringify({ av, maya, luca, radu, entered }));
  }
  // A9 last-7-days sales (these drive Ask ranking)
  {
    const r = await q(`select e.slug, count(*)::int n from tickets k join events e on e.id = k.event_id where k.issued_at >= public.app_now() - interval '7 days' and k.status <> 'cancelled' group by e.slug order by e.slug`);
    const want = { "nocturne-warehouse-07": 120, "concrete-sunrise": 25, "stage-left-comedy-night": 14, "old-town-jazz-nights": 6, "founders-summit-ro": 10, "hyperlink-conf": 4 };
    const got = Object.fromEntries(r.map((x) => [x.slug, x.n]));
    check("A9", "tickets sold in the last 7 days match the blueprint (Nocturne 120, Concrete 25, Stage Left 14, Jazz 6, Founders 10, Hyperlink 4), nobody else", eq(Object.entries(got).sort(), Object.entries(want).sort()), JSON.stringify(got));
  }
  // A10 completed events
  {
    const r = await q(`select e.slug, e.status,
        (select count(*) from tickets k where k.event_id = e.id and k.status = 'refunded')::int refunded,
        (select count(*) from check_ins c where c.event_id = e.id and c.result = 'entered')::int entered,
        (select sum(quantity_sold) from ticket_types t where t.event_id = e.id)::int sold
       from events e where e.slug in ('autumn-lights','velvet-basement-vol-4') order by e.slug`);
    check("A10", "Autumn Lights: 1,080 sold, 12 refunded, 950 entered; Velvet Basement: 450 sold, 9 refunded, 400 entered; both completed",
      eq(r.map((x) => [x.slug, x.status, x.sold, x.refunded, x.entered]), [["autumn-lights", "completed", 1080, 12, 950], ["velvet-basement-vol-4", "completed", 450, 9, 400]]), JSON.stringify(r));
  }
  // A11 Studio numbers
  {
    const n = await q(`select sum(t.quantity_sold)::int sold, max(e.capacity) cap from ticket_types t join events e on e.id = t.event_id where e.slug = 'nocturne-warehouse-07'`);
    const org = await q(`select sum(t.quantity_sold)::int sold from ticket_types t join events e on e.id = t.event_id join organizations o on o.id = e.organization_id where o.slug = 'nocturne-collective'`);
    check("A11", "Nocturne shows 1,090 of 1,200 sold; Nocturne Collective sold 2,270 tickets in total", n[0].sold === 1090 && n[0].cap === 1200 && org[0].sold === 2270, JSON.stringify({ n, org }));
  }
  // A13 identities
  {
    const r = await q(`select p.email, p.is_platform_admin admin,
        (select string_agg(role, ',') from organization_members m where m.user_id = p.id) org,
        (select string_agg(role, ',') from event_staff s where s.user_id = p.id and s.event_id = (select id from events where slug = 'nocturne-warehouse-07')) door,
        (select count(*) from event_staff s where s.user_id = p.id)::int staff_rows
       from profiles p where p.email like '%@demo.tessera.test' or p.email like '%.demo.test' and p.email not like '%@seed.demo.test' order by p.email`);
    const want = [
      ["dani@nocturne.demo.test", false, "owner", null, 0], ["ioana@eps.demo.test", true, null, null, 0], ["luca@demo.tessera.test", false, null, null, 0],
      ["maya@demo.tessera.test", false, null, null, 0], ["mihai@nocturne.demo.test", false, "viewer", null, 0], ["sara@nocturne.demo.test", false, "manager", null, 0],
      ["tudor@nocturne.demo.test", false, null, "lead", 1],
    ];
    check("A13", "the seven demo identities have exactly the blueprint's permissions (Tudor: one event only; only Ioana is admin)", eq(r.map((x) => [x.email, x.admin, x.org, x.door, x.staff_rows]), want), JSON.stringify(r));
  }
  // A14 RLS and policies
  {
    const noRls = await q(`select tablename from pg_tables where schemaname = 'public' and not rowsecurity`);
    check("A14", "row level security is enabled on every public table", noRls.length === 0, noRls.map((x) => x.tablename).join(", "));
  }
  // A15 slugs, weekdays
  {
    const r = await q(`select slug, to_char(starts_at at time zone 'Europe/Bucharest', 'Dy') wd from events order by slug`);
    const want: Record<string, string> = {
      "nocturne-warehouse-07": "Sat", "concrete-sunrise": "Sun", "halcyon-arena-night": "Sat", lowlight: "Sat", "stage-left-comedy-night": "Sat", "mercury-hall-ana-velis": "Thu",
      "old-town-jazz-nights": "Fri", "carpathian-sessions": "Sat", "founders-summit-ro": "Wed", "midnight-run-10k": "Sat", "hyperlink-conf": "Sat", "folia-open-air": "Sat",
      "saltwave-festival": "Fri", tideline: "Fri", "autumn-lights": "Sat", "velvet-basement-vol-4": "Sat",
    };
    const bad = r.filter((x) => want[x.slug] !== x.wd);
    const noTiers = await q(`select e.slug from events e where e.status = 'published' and not exists (select 1 from ticket_types t where t.event_id = e.id and t.is_active)`);
    const shifted = opts.shiftWeeks ?? 0;
    check("A15", `every event starts on its blueprint weekday (weeks shifted: ${shifted}) and has an active tier`, bad.length === 0 && noTiers.length === 0, JSON.stringify({ bad, noTiers }));
  }
  // A16 tickets only for paid orders; codes unique and well formed
  {
    const r = await q(`select count(*)::int n from tickets k join order_items oi on oi.id = k.order_item_id join orders o on o.id = oi.order_id where o.status not in ('paid','refunded','partially_refunded','cancelled')`);
    const codes = await q(`select count(*)::int n, count(distinct code)::int u, bool_and(code ~ '^TSR-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$') ok from tickets`);
    check("A16", "tickets exist only for settled orders; every ticket code is unique and well formed", r[0].n === 0 && codes[0].n === codes[0].u && codes[0].ok, JSON.stringify({ r, codes }));
  }
  // The runtime invariant checker agrees
  {
    const v = await q(`select * from public.invariant_violations()`);
    check("INV", "invariant_violations() is empty", v.length === 0, JSON.stringify(v.slice(0, 3)));
  }
  return out;
}

export function report(results: AssertionResult[]): string {
  return results.map((r) => `  ${r.ok ? "PASS" : "FAIL"}  ${r.id.padEnd(4)} ${r.title}${r.ok ? "" : `\n        -> ${r.detail}`}`).join("\n");
}

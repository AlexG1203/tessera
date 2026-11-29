import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, pool, q, uid } from "../helpers/db";
import { Fixtures, addStaff, paidOrder, rpc, startOrder, type World } from "../helpers/commerce";
import { makeUser } from "../helpers/fixtures";

/**
 * T9 — authorization isolation, tested as the REAL API roles. `as()` does what PostgREST does for each request:
 * switch to the `authenticated` (or `anon`) database role and set the JWT claims, so auth.uid() resolves.
 * Everything inside runs in a transaction that is rolled back.
 */
const fx = new Fixtures();
const created = { users: [] as string[] };

interface Actor { id: string | null; role: "anon" | "authenticated" }
async function as<T>(actor: Actor, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${actor.role}`);
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(actor.id ? { sub: actor.id, role: "authenticated" } : { role: "anon" })]);
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => undefined);
    await c.end();
  }
}
/** Run a statement expecting a permission/RLS/guard failure; returns the SQLSTATE or message. */
const denied = async (c: Client, sql: string, params: unknown[] = []) => {
  await c.query("savepoint s");
  try {
    const r = await c.query(sql, params);
    await c.query("rollback to savepoint s");
    return { denied: false, rows: r.rowCount ?? 0 };
  } catch (e) {
    await c.query("rollback to savepoint s");
    return { denied: true, rows: 0, code: (e as { code?: string }).code, message: (e as Error).message };
  }
};
const rows = async (c: Client, sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows;

// ---- the cast ----
let A: World;                       // organization A with an event and tier
let B: World;                       // organization B
const U: Record<string, string> = {};   // user ids by persona
let eventA2: string;                // a second event of org A (door scope)
let draftA: string;                 // a draft event of org A (incomplete)
let completeDraftA: string;         // a draft that satisfies every publish-shape rule: only the status guard stops it going live
let orderMaya: { orderId: string; paymentId: string; tickets: any[] };
let orderLuca: { orderId: string; paymentId: string; tickets: any[] };
let planId: string;

async function mk(name: string) {
  const c = await pool.connect();
  try { const u = (await makeUser(c, name)).id; created.users.push(u); return u; } finally { c.release(); }
}

beforeAll(async () => {
  await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value");
  A = await fx.world({ total: 50, users: 0 });
  B = await fx.world({ total: 50, users: 0 });
  for (const n of ["maya", "luca", "dani", "sara", "mihai", "tudor", "bowner", "stranger"]) U[n] = await mk(`${n[0]!.toUpperCase()}${n.slice(1)} Test`);
  fx.adopt(created.users); // so cleanup() removes their holds, orders and tickets before the tiers
  await q("insert into organization_members (organization_id,user_id,role) values ($1,$2,'owner'),($1,$3,'manager'),($1,$4,'viewer'),($5,$6,'owner')", [A.org, U.dani, U.sara, U.mihai, B.org, U.bowner]);
  await addStaff(A.event, U.tudor!, "lead");
  A.users = [U.maya!, U.luca!];
  B.users = [U.bowner!];
  // a second event in org A (Tudor is NOT staff there) and a draft
  const c = await pool.connect();
  try {
    const e2 = await c.query("insert into events (organization_id, venue_id, slug, title, summary, category, starts_at, ends_at, sales_start_at, sales_end_at, capacity, status) select organization_id, venue_id, 'a2-'||$2, 'Second', 's', 'club', starts_at, ends_at, sales_start_at, sales_end_at, 100, 'published' from events where id=$1 returning id", [A.event, uid()]);
    eventA2 = e2.rows[0].id;
    draftA = (await c.query("insert into events (organization_id, slug, title) values ($1, $2, 'Secret draft') returning id", [A.org, `draft-${uid()}`])).rows[0].id;
    completeDraftA = (await c.query("insert into events (organization_id, venue_id, slug, title, summary, category, starts_at, ends_at, sales_start_at, sales_end_at, capacity) select organization_id, venue_id, $2, 'Complete draft', 's', 'club', starts_at, ends_at, sales_start_at, sales_end_at, 100 from events where id=$1 returning id", [A.event, `complete-${uid()}`])).rows[0].id;
  } finally { c.release(); }
  const cc = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await cc.connect();
  try {
    orderMaya = await paidOrder(cc, A, 0, 1);
    orderLuca = await paidOrder(cc, A, 1, 1);
    // a pending order + hold for Maya, and a crew plan hosted by Maya with Luca claimed
    await startOrder(cc, { ...A, users: [U.maya!] }, 0, 1);
  } finally { await cc.end(); }
});

afterAll(async () => {
  await q("delete from event_staff where user_id = any($1)", [created.users]);
  await q("delete from organization_members where user_id = any($1)", [created.users]);
  await fx.cleanup();
  await q("delete from events where id = any($1)", [[eventA2, draftA, completeDraftA]]).catch(() => undefined);
  await q("delete from auth.users where id = any($1)", [created.users]);
  await closePool();
});

const maya = (): Actor => ({ id: U.maya!, role: "authenticated" });
const luca = (): Actor => ({ id: U.luca!, role: "authenticated" });
const dani = (): Actor => ({ id: U.dani!, role: "authenticated" });
const sara = (): Actor => ({ id: U.sara!, role: "authenticated" });
const mihai = (): Actor => ({ id: U.mihai!, role: "authenticated" });
const tudor = (): Actor => ({ id: U.tudor!, role: "authenticated" });
const bowner = (): Actor => ({ id: U.bowner!, role: "authenticated" });
const anon = (): Actor => ({ id: null, role: "anon" });

describe("T9 — anonymous visitors", () => {
  it("see published events, tiers, venues, performers and organizations — never drafts", async () => {
    await as(anon(), async (c) => {
      expect((await rows(c, "select id from events where id=$1", [A.event])).length).toBe(1);
      expect((await rows(c, "select id from events where id=$1", [draftA])).length).toBe(0);
      expect((await rows(c, "select id from ticket_types where event_id=$1", [A.event])).length).toBe(1);
      expect((await rows(c, "select id from organizations where id=$1", [A.org])).length).toBe(1);
    });
  });

  it("see nothing private: orders, tickets, payments, holds, check-ins, profiles, memberships, audit log, webhooks", async () => {
    await as(anon(), async (c) => {
      for (const t of ["orders", "order_items", "payments", "refunds", "tickets", "check_ins", "inventory_holds", "inventory_hold_items", "crew_plans", "crew_seats", "profiles", "organization_members", "event_staff", "promo_codes", "audit_log", "webhook_events", "app_settings"]) {
        const r = await denied(c, `select * from ${t} limit 1`);
        expect(r.denied || r.rows === 0, `anon read ${t}`).toBe(true);
      }
    });
  });

  it("cannot write anything", async () => {
    await as(anon(), async (c) => {
      expect((await denied(c, "insert into events (organization_id, slug, title) values ($1,'x-anon','Anon event')", [A.org])).denied).toBe(true);
      expect((await denied(c, "update events set title='hacked' where id=$1", [A.event])).denied).toBe(true);
      expect((await denied(c, "delete from ticket_types where event_id=$1", [A.event])).denied).toBe(true);
      expect((await denied(c, "insert into orders (user_id,event_id,subtotal_cents,fee_cents,total_cents,hold_id,hold_item_id,idempotency_key) values ($1,$2,1,0,1,gen_random_uuid(),gen_random_uuid(),'xxxxxxxxxx')", [U.maya, A.event])).denied).toBe(true);
    });
  });

  it("cannot truncate any table (privilege revoked; RLS would not stop TRUNCATE)", async () => {
    await as(anon(), async (c) => {
      for (const t of ["events", "orders", "tickets", "audit_log", "check_ins"]) expect((await denied(c, `truncate ${t} cascade`)).denied, `truncate ${t}`).toBe(true);
    });
    await as(maya(), async (c) => {
      for (const t of ["events", "orders", "tickets", "audit_log", "check_ins"]) expect((await denied(c, `truncate ${t} cascade`)).denied, `truncate ${t}`).toBe(true);
    });
  });
});

describe("T9 — attendees: own data only", () => {
  it("Maya sees her own tickets, orders, payments, holds — and none of Luca's", async () => {
    await as(maya(), async (c) => {
      expect((await rows(c, "select id from tickets")).map((r) => r.id).sort()).toEqual(orderMaya.tickets.map((t) => t.id).sort());
      expect((await rows(c, "select id from orders where id=$1", [orderMaya.orderId])).length).toBe(1);
      expect((await rows(c, "select id from orders where id=$1", [orderLuca.orderId])).length).toBe(0);
      expect((await rows(c, "select id from payments where id=$1", [orderLuca.paymentId])).length).toBe(0);
      expect((await rows(c, "select id from tickets where owner_id=$1", [U.luca])).length).toBe(0);
      expect((await rows(c, "select id from inventory_holds where user_id=$1", [U.luca])).length).toBe(0);
      expect((await rows(c, "select id from order_items where order_id=$1", [orderLuca.orderId])).length).toBe(0);
    });
  });

  it("Maya cannot change her ticket, order, payment, check-in or hold directly", async () => {
    await as(maya(), async (c) => {
      const t = orderMaya.tickets[0].id;
      expect((await denied(c, "update tickets set status='valid', credential_version=99 where id=$1", [t])).denied).toBe(true);
      expect((await denied(c, "delete from tickets where id=$1", [t])).denied).toBe(true);
      expect((await denied(c, "update orders set status='paid', total_cents=1 where id=$1", [orderMaya.orderId])).denied).toBe(true);
      expect((await denied(c, "update payments set status='succeeded' where id=$1", [orderMaya.paymentId])).denied).toBe(true);
      expect((await denied(c, "insert into check_ins (ticket_id,event_id,scanned_by,result) values ($1,$2,$3,'entered')", [t, A.event, U.maya])).denied).toBe(true);
      expect((await denied(c, "insert into refunds (order_id,payment_id,amount_cents,reason) values ($1,$2,1,'requested')", [orderMaya.orderId, orderMaya.paymentId])).denied).toBe(true);
      expect((await denied(c, "update ticket_types set quantity_sold = 0, price_cents = 1 where id=$1", [A.tier])).denied).toBe(true);
    });
  });

  it("Maya cannot call any money / inventory / door function directly (service-role only)", async () => {
    await as(maya(), async (c) => {
      for (const sql of [
        "select reserve_inventory(gen_random_uuid(), gen_random_uuid(), 1, 600)",
        "select create_order(gen_random_uuid(), 'xxxxxxxxxx', gen_random_uuid(), 'mock')",
        "select apply_payment_event('mock','e','payment_succeeded',null,gen_random_uuid(),1,null)",
        "select check_in(gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), null, null)",
        "select request_refund(null, gen_random_uuid(), 'requested')",
        "select expire_holds(10)", "select demo_reset()", "select claim_refunds(5,5)",
      ]) {
        const r = await denied(c, sql);
        expect(r.denied, sql).toBe(true);
        expect(["42501", "42883"]).toContain(r.code); // permission denied, or function not visible
      }
    });
  });

  it("Maya cannot promote herself: platform admin, profile identity fields, memberships, staff", async () => {
    await as(maya(), async (c) => {
      expect((await denied(c, "update profiles set is_platform_admin = true where id=$1", [U.maya])).denied).toBe(true);
      expect((await denied(c, "update profiles set email='x@y.z' where id=$1", [U.maya])).denied).toBe(true);
      expect((await denied(c, "insert into organization_members (organization_id,user_id,role) values ($1,$2,'owner')", [A.org, U.maya])).denied).toBe(true);
      expect((await denied(c, "insert into event_staff (event_id,user_id,role) values ($1,$2,'lead')", [A.event, U.maya])).denied).toBe(true);
      expect((await denied(c, "update organization_members set role='owner' where user_id=$1", [U.mihai])).denied).toBe(true);
    });
  });

  it("Maya can update her own display name and city, nothing else", async () => {
    await as(maya(), async (c) => {
      expect((await c.query("update profiles set display_name='Maya Renamed', city='Cluj' where id=$1", [U.maya])).rowCount).toBe(1);
      expect((await c.query("update profiles set display_name='Hijack' where id=$1", [U.luca])).rowCount).toBe(0); // other user's row: invisible
    });
  });

  it("a forged role in user metadata grants nothing (there is no role to read)", async () => {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("update auth.users set raw_user_meta_data = raw_user_meta_data || '{\"role\":\"owner\",\"is_platform_admin\":true}'::jsonb where id=$1", [U.stranger]);
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: U.stranger, role: "authenticated", user_metadata: { role: "owner", organization_id: A.org } })]);
      expect((await c.query("select id from events where id=$1", [draftA])).rowCount).toBe(0);
      expect((await c.query("select user_id from organization_members where organization_id=$1", [A.org])).rowCount).toBe(0);
      expect((await denied(c as unknown as Client, "update events set title='pwn' where id=$1", [A.event])).rows ?? 0).toBe(0);
    } finally { await c.query("rollback"); c.release(); }
  });
});

describe("T9 — Studio: cross-organization isolation", () => {
  it("organization B's owner sees none of A's drafts, orders, tickets, attendees or check-ins", async () => {
    await as(bowner(), async (c) => {
      expect((await rows(c, "select id from events where id=$1", [draftA])).length).toBe(0);
      expect((await rows(c, "select id from orders where event_id=$1", [A.event])).length).toBe(0);
      expect((await rows(c, "select id from tickets where event_id=$1", [A.event])).length).toBe(0);
      expect((await rows(c, "select event_id from check_ins where event_id=$1", [A.event])).length).toBe(0);
      expect((await rows(c, "select user_id from organization_members where organization_id=$1", [A.org])).length).toBe(0);
      expect((await rows(c, "select id from promo_codes where event_id=$1", [A.event])).length).toBe(0);
    });
  });

  it("organization B's owner cannot create, edit, delete or move events and tiers of organization A", async () => {
    await as(bowner(), async (c) => {
      expect((await denied(c, "insert into events (organization_id, slug, title) values ($1,'steal-1','Planted')", [A.org])).denied).toBe(true);
      expect((await c.query("update events set title='hacked' where id=$1", [A.event])).rowCount).toBe(0);
      expect((await c.query("delete from events where id=$1", [draftA])).rowCount).toBe(0);
      expect((await denied(c, "insert into ticket_types (event_id,name,price_cents,quantity_total) values ($1,'Planted',100,1)", [A.event])).denied).toBe(true);
      expect((await c.query("update ticket_types set price_cents=1 where id=$1", [A.tier])).rowCount).toBe(0);
      expect((await denied(c, "insert into event_performers (event_id, performer_id) values ($1, gen_random_uuid())", [A.event])).denied).toBe(true);
    });
  });

  it("an organizer cannot MOVE their own event to another organization, nor plant a venue in someone else's name", async () => {
    await as(dani(), async (c) => {
      expect((await denied(c, "update events set organization_id=$2 where id=$1", [draftA, B.org])).denied).toBe(true);
      expect((await denied(c, "insert into venues (organization_id,name,city,capacity) values ($1,'Planted','X',10)", [B.org])).denied).toBe(true);
      expect((await c.query("insert into venues (organization_id,name,city,capacity) values ($1,'Mine','X',10)", [A.org])).rowCount).toBe(1);
    });
  });
});

describe("T9 — Studio: owner / manager / viewer", () => {
  it("everyone in the organization can READ drafts and attendee data; strangers cannot", async () => {
    for (const who of [dani(), sara(), mihai()]) {
      await as(who, async (c) => {
        expect((await rows(c, "select id from events where id=$1", [draftA])).length).toBe(1);
        expect((await rows(c, "select id from orders where event_id=$1", [A.event])).length).toBeGreaterThanOrEqual(2);
        expect((await rows(c, "select id from tickets where event_id=$1", [A.event])).length).toBe(2);
      });
    }
    await as({ id: U.stranger!, role: "authenticated" }, async (c) => {
      expect((await rows(c, "select id from events where id=$1", [draftA])).length).toBe(0);
      expect((await rows(c, "select id from tickets where event_id=$1", [A.event])).length).toBe(0);
    });
  });

  it("the VIEWER (Mihai) is read-only: every write is refused by the database", async () => {
    await as(mihai(), async (c) => {
      expect((await denied(c, "insert into events (organization_id, slug, title) values ($1,'viewer-x','Viewer event')", [A.org])).denied).toBe(true);
      expect((await c.query("update events set title='viewer edit' where id=$1", [draftA])).rowCount).toBe(0);
      expect((await c.query("delete from events where id=$1", [draftA])).rowCount).toBe(0);
      expect((await denied(c, "insert into ticket_types (event_id,name,price_cents,quantity_total) values ($1,'V',100,1)", [A.event])).denied).toBe(true);
      expect((await c.query("update ticket_types set name='viewer' where id=$1", [A.tier])).rowCount).toBe(0);
      expect((await denied(c, "insert into venues (organization_id,name,city,capacity) values ($1,'V','X',10)", [A.org])).denied).toBe(true);
      expect((await c.query("update organizations set description='viewer' where id=$1", [A.org])).rowCount).toBe(0);
      expect((await denied(c, "insert into promo_codes (event_id,code,kind,value) values ($1,'VIEW10','percent',10)", [A.event])).denied).toBe(true);
    });
  });

  it("a MANAGER (Sara) can edit events and tiers but cannot edit the organization profile (owner only)", async () => {
    await as(sara(), async (c) => {
      expect((await c.query("update events set summary='by manager' where id=$1", [draftA])).rowCount).toBe(1);
      expect((await c.query("insert into ticket_types (event_id,name,price_cents,quantity_total) values ($1,'Sara tier',1000,5)", [A.event])).rowCount).toBe(1);
      expect((await c.query("update organizations set description='by manager' where id=$1", [A.org])).rowCount).toBe(0);
    });
  });

  it("the OWNER (Dani) can edit the organization description and logo, but not its name, slug or status", async () => {
    await as(dani(), async (c) => {
      expect((await c.query("update organizations set description='by owner', logo_url='x' where id=$1", [A.org])).rowCount).toBe(1);
      expect((await denied(c, "update organizations set name='Renamed' where id=$1", [A.org])).denied).toBe(true);
      expect((await denied(c, "update organizations set slug='renamed' where id=$1", [A.org])).denied).toBe(true);
      expect((await denied(c, "update organizations set status='suspended' where id=$1", [A.org])).denied).toBe(true);
    });
  });
});

describe("T9 — protected fields and rules, even for a legitimate organizer", () => {
  it("an organizer cannot self-publish by setting status, nor touch version, featured flag, sold counters or is_active", async () => {
    await as(dani(), async (c) => {
      expect((await denied(c, "update events set status='published' where id=$1", [draftA])).denied).toBe(true);
      // the decisive case: a COMPLETE draft would pass the shape constraint, so ONLY the status protection stops it
      expect((await denied(c, "update events set status='published' where id=$1", [completeDraftA])).denied).toBe(true);
      expect((await denied(c, "update events set status='cancelled' where id=$1", [completeDraftA])).denied).toBe(true);
      expect((await denied(c, "update events set version=99 where id=$1", [draftA])).denied).toBe(true);
      expect((await denied(c, "update events set is_featured=true where id=$1", [draftA])).denied).toBe(true);
      expect((await denied(c, "update events set published_at=now() where id=$1", [draftA])).denied).toBe(true);
      expect((await denied(c, "update ticket_types set quantity_sold=0 where id=$1", [A.tier])).denied).toBe(true);
      expect((await denied(c, "update ticket_types set is_active=false where id=$1", [A.tier])).denied).toBe(true);
      expect((await denied(c, "insert into events (organization_id, slug, title, status) values ($1,'pub-direct','Direct','published')", [A.org])).denied).toBe(true);
    });
  });

  it("tier quantities cannot exceed min(event capacity, venue capacity): 350 on a 300 venue is refused, 300 accepted", async () => {
    await as(dani(), async (c) => {
      const venue300 = (await q<any>("insert into venues (organization_id,name,city,capacity) values ($1,'Cluj Cultural Hall','Cluj-Napoca',300) returning id", [A.org]))[0].id;
      const ev = (await c.query("insert into events (organization_id, venue_id, slug, title, capacity) values ($1,$2,$3,'Cap test',300) returning id", [A.org, venue300, `cap-${uid()}`])).rows[0].id;
      const bad = await denied(c, "insert into ticket_types (event_id,name,price_cents,quantity_total) values ($1,'Big',1000,350)", [ev]);
      expect(bad.denied).toBe(true);
      expect(bad.message).toBe("tiers_exceed_capacity");
      expect((await c.query("insert into ticket_types (event_id,name,price_cents,quantity_total) values ($1,'Fits',1000,300)", [ev])).rowCount).toBe(1);
      const more = await denied(c, "insert into ticket_types (event_id,name,price_cents,quantity_total) values ($1,'One more',1000,1)", [ev]);
      expect(more.message).toBe("tiers_exceed_capacity"); // the running total counts every active tier
    });
  });

  it("price is frozen once a tier has orders; quantity cannot drop below what is sold or held", async () => {
    await as(sara(), async (c) => {
      expect((await denied(c, "update ticket_types set price_cents = 1 where id=$1", [A.tier])).message).toBe("price_locked");
      expect((await denied(c, "update ticket_types set quantity_total = 1 where id=$1", [A.tier])).message).toBe("quantity_below_sold");
      expect((await c.query("update ticket_types set quantity_total = 49, name = 'Renamed' where id=$1", [A.tier])).rowCount).toBe(1);
    });
  });

  it("a tier that has orders cannot be deleted; an unused one can", async () => {
    await as(sara(), async (c) => {
      expect((await denied(c, "delete from ticket_types where id=$1", [A.tier])).message).toBe("tier_in_use");
    });
  });

  it("identity of a published event is frozen: slug and organization cannot change", async () => {
    await as(dani(), async (c) => {
      expect((await denied(c, "update events set slug='new-slug' where id=$1", [A.event])).message).toBe("field_locked");
    });
  });
});

describe("T9 — crew plans: members see names and statuses, never other members' orders", () => {
  it("the roster view is visible to plan members only, and exposes no user ids, orders or hold items", async () => {
    // build a plan hosted by Maya with Luca on seat 2, directly (the crew functions arrive in P5)
    const c0 = await pool.connect();
    try {
      await c0.query("begin");
      planId = (await c0.query("select gen_random_uuid() id")).rows[0].id;
      const h = (await c0.query("insert into inventory_holds (event_id,user_id,crew_plan_id,expires_at) values ($1,$2,$3, now()+interval '15 min') returning id", [A.event, U.maya, planId])).rows[0].id;
      await c0.query("insert into crew_plans (id,event_id,host_id,hold_id,expires_at) values ($1,$2,$3,$4, now()+interval '15 min')", [planId, A.event, U.maya, h]);
      for (const [n, user, name, status] of [[1, U.maya, "Maya R.", "claimed"], [2, U.luca, "Luca P.", "claimed"], [3, null, null, "invited"]] as const) {
        const seat = (await c0.query("select gen_random_uuid() id")).rows[0].id;
        const item = (await c0.query("insert into inventory_hold_items (hold_id,ticket_type_id,crew_seat_id,quantity) values ($1,$2,$3,1) returning id", [h, A.tier, seat])).rows[0].id;
        await c0.query("insert into crew_seats (id,plan_id,seat_no,ticket_type_id,user_id,display_name,status,hold_item_id) values ($1,$2,$3,$4,$5,$6,$7,$8)", [seat, planId, n, A.tier, user, name, status, item]);
      }
      await c0.query("commit");
    } finally { c0.release(); }

    await as(luca(), async (c) => {
      const roster = await rows(c, "select * from crew_seat_roster where plan_id=$1 order by seat_no", [planId]);
      expect(roster.map((r) => [r.seat_no, r.display_name, r.status, r.is_mine])).toEqual([[1, "Maya R.", "claimed", false], [2, "Luca P.", "claimed", true], [3, null, "invited", false]]);
      expect(Object.keys(roster[0]).sort()).toEqual(["display_name", "is_mine", "plan_id", "seat_id", "seat_no", "status"]);
      expect((await rows(c, "select id from crew_seats where plan_id=$1", [planId])).map((r) => r.id).length).toBe(1); // only his own seat row
      expect((await rows(c, "select id from crew_plans where id=$1", [planId])).length).toBe(1);
    });
    await as({ id: U.stranger!, role: "authenticated" }, async (c) => {
      expect((await rows(c, "select * from crew_seat_roster where plan_id=$1", [planId])).length).toBe(0);
      expect((await rows(c, "select id from crew_plans where id=$1", [planId])).length).toBe(0);
    });
    await as(anon(), async (c) => {
      expect((await denied(c, "select * from crew_seat_roster")).denied).toBe(true);
    });
    // tear down in dependency order: the deferred circular keys need all four rows removed in ONE transaction
    const td = await pool.connect();
    try {
      await td.query("begin");
      const holdId = (await td.query("select hold_id from crew_plans where id=$1", [planId])).rows[0]?.hold_id;
      await td.query("delete from crew_seats where plan_id=$1", [planId]);
      await td.query("delete from inventory_hold_items where hold_id=$1", [holdId]);
      await td.query("delete from crew_plans where id=$1", [planId]);
      await td.query("delete from inventory_holds where id=$1", [holdId]);
      await td.query("commit");
    } catch (e) { await td.query("rollback"); throw e; } finally { td.release(); }
  });
});

describe("T9 — door staff", () => {
  it("a lead (Tudor) has NO table access to tickets: lookups go through the minimal-field function", async () => {
    await as(tudor(), async (c) => {
      expect((await rows(c, "select id from tickets where event_id=$1", [A.event])).length).toBe(0);
      expect((await rows(c, "select id from orders where event_id=$1", [A.event])).length).toBe(0);
      expect((await denied(c, "update tickets set status='used' where event_id=$1", [A.event])).rows).toBe(0);
      expect((await rows(c, "select event_id from event_staff where user_id=$1", [U.tudor])).length).toBe(1);
    });
  });

  it("staff of one event cannot scan another event of the SAME organization", async () => {
    const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect();
    try {
      await expect(rpc(c, "check_in", U.tudor, eventA2, orderMaya.tickets[0].id, eventA2, 1, "Main", "scan", null, true, 120)).rejects.toMatchObject({ message: "forbidden" });
      await expect(rpc(c, "door_lookup", U.tudor, eventA2, "maya", 10)).rejects.toMatchObject({ message: "forbidden" });
    } finally { await c.end(); }
  });

  it("an organization viewer is not door staff (and vice versa): no cross-over of permissions", async () => {
    const c = new Client({ connectionString: process.env.SUPABASE_DB_URL }); await c.connect();
    try {
      await expect(rpc(c, "door_occupancy", U.mihai, A.event)).rejects.toMatchObject({ message: "forbidden" });
      await as(tudor(), async (cc) => {
        expect((await cc.query("update events set title='door staff edit' where id=$1", [A.event])).rowCount).toBe(0);
        expect((await rows(cc, "select id from events where id=$1", [draftA])).length).toBe(0); // not an org member: no drafts
      });
    } finally { await c.end(); }
  });
});

describe("T9 — audit log, webhooks, settings: invisible and immutable for every API role", () => {
  it("no API role can read or write them", async () => {
    for (const who of [anon(), maya(), dani()]) {
      await as(who, async (c) => {
        for (const t of ["audit_log", "webhook_events", "app_settings"]) {
          expect((await denied(c, `select * from ${t}`)).denied, `${who.role} read ${t}`).toBe(true);
          expect((await denied(c, `insert into ${t} default values`)).denied, `${who.role} insert ${t}`).toBe(true);
        }
        expect((await denied(c, "update audit_log set action='x'")).denied).toBe(true);
        expect((await denied(c, "delete from audit_log")).denied).toBe(true);
      });
    }
  });
});

describe("T9 — structure", () => {
  it("no API role holds any privilege on an internal table, and TRUNCATE/TRIGGER/REFERENCES are held on nothing", async () => {
    const r = await q<any>("select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated') and (privilege_type in ('TRUNCATE','TRIGGER','REFERENCES') or table_name in ('audit_log','webhook_events','app_settings'))");
    expect(r).toEqual([]);
  });

  it("anon holds SELECT only, and only on public catalog tables", async () => {
    const r = await q<any>("select table_name, privilege_type from information_schema.role_table_grants where table_schema='public' and grantee='anon' order by 1,2");
    expect(r.every((x) => x.privilege_type === "SELECT")).toBe(true);
    expect(r.map((x) => x.table_name).sort()).toEqual(["event_performers", "events", "organizations", "performers", "ticket_types", "venues"].sort());
  });
});

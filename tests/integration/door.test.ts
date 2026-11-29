import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { closePool, q } from "../helpers/db";
import { runConcurrently } from "../helpers/concurrency";
import { Fixtures, addStaff, paidOrder, rpc, type World } from "../helpers/commerce";
import { makeUser } from "../helpers/fixtures";
import { pool } from "../helpers/db";

const fx = new Fixtures();
const clients: Client[] = [];
async function conn() {
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  clients.push(c);
  return c;
}
const extraUsers: string[] = [];
async function staffUser(w: World, role: "scanner" | "lead") {
  const c = await pool.connect();
  try {
    const u = (await makeUser(c, `Staff ${role}`)).id;
    extraUsers.push(u);
    await addStaff(w.event, u, role);
    return u;
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  await q("insert into app_settings values ('environment','local') on conflict (key) do update set value=excluded.value");
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  await q("delete from event_staff where user_id = any($1)", [extraUsers]);
  await fx.cleanup();
  if (extraUsers.length) await q("delete from check_ins where scanned_by = any($1)", [extraUsers]).catch(() => undefined);
  if (extraUsers.length) await q("delete from auth.users where id = any($1)", [extraUsers]);
  await closePool();
});

/** scan(): what POST /api/checkin does after the token has been verified. */
const scan = (c: Client, staff: string, event: string, ticket: any, opts: { tokenEvent?: string; ver?: number; gate?: string; open?: boolean } = {}) =>
  rpc<any>(c, "check_in", staff, event, ticket.id, opts.tokenEvent ?? ticket.event_id, opts.ver ?? ticket.credential_version, opts.gate ?? "Main", "scan", null, opts.open ?? true, 120);
const manual = (c: Client, staff: string, event: string, ticketId: string, reason: string | null) =>
  rpc<any>(c, "check_in", staff, event, ticketId, null, null, "Main", "manual", reason, true, 120);

async function setup() {
  const w = await fx.world({ total: 20, users: 2 });
  const c = await conn();
  const lead = await staffUser(w, "lead");
  const scanner = await staffUser(w, "scanner");
  const order = await paidOrder(c, w, 0, 2);
  return { w, c, lead, scanner, order, t1: order.tickets[0], t2: order.tickets[1] };
}
const entered = async (event: string) => (await q<any>("select count(*)::int n from check_ins where event_id=$1 and result='entered'", [event]))[0].n;

describe("T7 — entering a ticket", () => {
  it("a valid ticket is admitted: holder shown as 'Buyer 0 T.', tier and code returned, occupancy 1, ticket becomes used", async () => {
    const { w, c, scanner, t1 } = await setup();
    const r = await scan(c, scanner, w.event, t1);
    expect(r.result).toBe("entered");
    expect(r.holder).toMatch(/^Buyer T\.$/); // first name + last initial, never the full name
    expect(r.ticket_code).toBe(t1.code);
    expect(r.occupancy).toEqual({ entered: 1, capacity: 1000 });
    expect((await q<any>("select status from tickets where id=$1", [t1.id]))[0].status).toBe("used");
  });

  it("the SECOND scan is a duplicate and returns the FIRST scan's time, gate and method", async () => {
    const { w, c, scanner, t1 } = await setup();
    const first = await scan(c, scanner, w.event, t1, { gate: "North" });
    const again = await scan(c, scanner, w.event, t1, { gate: "South" });
    expect(first.result).toBe("entered");
    expect(again.result).toBe("duplicate");
    expect(again.first_scan.gate).toBe("North"); // the first gate, not the second
    expect(again.first_scan.method).toBe("scan");
    expect(new Date(again.first_scan.at).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(again.holder).toBeTruthy();
    expect(await entered(w.event)).toBe(1);
    expect((await q<any>("select count(*)::int n from check_ins where ticket_id=$1 and result='duplicate'", [t1.id]))[0].n).toBe(1);
  });

  it("20 CONCURRENT scans of one ticket from 20 connections: exactly one 'entered', 19 duplicates, occupancy 1", async () => {
    const { w, scanner, t1 } = await setup();
    const results = await runConcurrently(20, (cc) => scan(cc, scanner, w.event, t1));
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const statuses = results.map((r) => (r as PromiseFulfilledResult<any>).value.result);
    expect(statuses.filter((s) => s === "entered")).toHaveLength(1);
    expect(statuses.filter((s) => s === "duplicate")).toHaveLength(19);
    expect(await entered(w.event)).toBe(1);
    expect((await q<any>("select status from tickets where id=$1", [t1.id]))[0].status).toBe("used");
  });

  it("two DIFFERENT tickets scanned at the same moment are both admitted", async () => {
    const { w, scanner, t1, t2 } = await setup();
    const results = await runConcurrently(2, (cc, i) => scan(cc, scanner, w.event, i === 0 ? t1 : t2));
    expect(results.map((r) => (r as PromiseFulfilledResult<any>).value.result)).toEqual(["entered", "entered"]);
    expect(await entered(w.event)).toBe(2);
  });

  it("the database itself refuses a second 'entered' row for one ticket (partial unique index)", async () => {
    const { w, c, scanner, t1 } = await setup();
    await scan(c, scanner, w.event, t1);
    await expect(q("insert into check_ins (ticket_id,event_id,scanned_by,result) values ($1,$2,$3,'entered')", [t1.id, w.event, scanner])).rejects.toMatchObject({ code: "23505" });
  });
});

describe("T7 — rejected scans", () => {
  it("a refunded ticket is refused even though its token is still cryptographically valid", async () => {
    const { w, c, scanner, order, t1 } = await setup();
    await rpc(c, "request_refund", null, order.orderId, "requested");
    const r = await scan(c, scanner, w.event, t1, { ver: 1 }); // the old token carries version 1
    expect(r.result).toBe("refunded");
    expect(r.detail).toBe("refunded");
    expect(await entered(w.event)).toBe(0);
  });

  it("a cancelled ticket reports refunded with detail 'cancelled'", async () => {
    const { w, c, scanner, order, t1 } = await setup();
    await rpc(c, "request_refund", null, order.orderId, "event_cancelled");
    const r = await scan(c, scanner, w.event, t1, { ver: 1 });
    expect(r).toMatchObject({ result: "refunded", detail: "cancelled" });
  });

  it("a stale credential version on a still-valid ticket is invalid (stale_credential), with no holder data", async () => {
    const { w, c, scanner, t1 } = await setup();
    await q("update tickets set credential_version = 2 where id=$1", [t1.id]);
    const r = await scan(c, scanner, w.event, t1, { ver: 1 });
    expect(r).toMatchObject({ result: "invalid", detail: "stale_credential" });
    expect(r.holder).toBeUndefined();
    expect(r.ticket_code).toBeUndefined();
    expect((await q<any>("select status from tickets where id=$1", [t1.id]))[0].status).toBe("valid");
  });

  it("a ticket of ANOTHER event: wrong_event, recorded against THIS scanner's event, and no holder/tier/code leaks", async () => {
    const { w, c, scanner, t1 } = await setup();
    const other = await fx.world({ total: 5 });
    const bOrder = await paidOrder(c, other, 0, 1);
    const foreign = bOrder.tickets[0];
    const r = await scan(c, scanner, w.event, foreign); // scanner of A scans B's ticket
    expect(r.result).toBe("wrong_event");
    expect(r.holder).toBeUndefined();
    expect(r.tier).toBeUndefined();
    expect(r.ticket_code).toBeUndefined();
    const row = (await q<any>("select event_id, result from check_ins where ticket_id=$1", [foreign.id]))[0];
    expect(row).toEqual({ event_id: w.event, result: "wrong_event" });
    expect((await q<any>("select status from tickets where id=$1", [foreign.id]))[0].status).toBe("valid"); // untouched
    expect(t1.id).not.toBe(foreign.id);
  });

  it("a token whose event claim differs from the scanner's event is wrong_event even if the ticket id is real", async () => {
    const { w, c, scanner, t1 } = await setup();
    const r = await scan(c, scanner, w.event, t1, { tokenEvent: "99999999-9999-4999-8999-999999999999" });
    expect(r.result).toBe("wrong_event");
    expect(await entered(w.event)).toBe(0);
  });

  it("an unknown ticket id is invalid (ticket_not_found)", async () => {
    const { w, c, scanner } = await setup();
    const r = await rpc<any>(c, "check_in", scanner, w.event, "00000000-0000-4000-8000-000000000000", w.event, 1, "Main", "scan", null, true, 120);
    expect(r).toMatchObject({ result: "invalid", detail: "ticket_not_found" });
  });

  it("forged / malformed / expired tokens are recorded without a ticket", async () => {
    const { w, c, scanner } = await setup();
    for (const d of ["bad_signature", "malformed", "expired", "unknown_kid"]) {
      expect(await rpc<any>(c, "record_invalid_scan", scanner, w.event, d, "Main")).toMatchObject({ result: "invalid", detail: d });
    }
    await expect(rpc(c, "record_invalid_scan", scanner, w.event, "made_up", "Main")).rejects.toMatchObject({ message: "bad_detail" });
    const rows = await q<any>("select ticket_id, detail from check_ins where event_id=$1 and result='invalid' order by detail", [w.event]);
    expect(rows.map((r) => r.detail)).toEqual(["bad_signature", "expired", "malformed", "unknown_kid"]);
    expect(rows.every((r) => r.ticket_id === null)).toBe(true);
  });
});

describe("T7 — entry window (R-31) and the demo flag", () => {
  it("outside the window a valid ticket is refused; the demo flag (always_open) skips only the time check", async () => {
    const { w, c, scanner, t1 } = await setup();
    // fixture event starts in 30 days: far outside [doors - 2h, end + 2h]
    const closed = await scan(c, scanner, w.event, t1, { open: false });
    expect(closed).toMatchObject({ result: "invalid", detail: "outside_entry_window" });
    expect((await q<any>("select status from tickets where id=$1", [t1.id]))[0].status).toBe("valid");
    const open = await scan(c, scanner, w.event, t1, { open: true });
    expect(open.result).toBe("entered");
  });

  it("the window opens 2 hours before doors", async () => {
    const { w, c, scanner, t1 } = await setup();
    await q("update events set starts_at = now() + interval '90 minutes', ends_at = now() + interval '6 hours', sales_end_at = now() + interval '80 minutes' where id=$1", [w.event]);
    expect((await scan(c, scanner, w.event, t1, { open: false })).result).toBe("entered");
  });

  it("a cancelled event admits nobody, even with the demo flag", async () => {
    const { w, c, scanner, t1 } = await setup();
    await q("update events set status='cancelled' where id=$1", [w.event]);
    expect(await scan(c, scanner, w.event, t1, { open: true })).toMatchObject({ result: "invalid", detail: "event_not_open" });
  });
});

describe("T7 — manual entry (lead only, reason required, audited)", () => {
  it("a lead can admit with a reason; it is stored, audited, counted and still goes through the one-entry rule", async () => {
    const { w, c, lead, t1 } = await setup();
    const r = await manual(c, lead, w.event, t1.id, "Phone not working");
    expect(r.result).toBe("entered");
    expect(r.occupancy.entered).toBe(1);
    const row = (await q<any>("select method, reason from check_ins where ticket_id=$1 and result='entered'", [t1.id]))[0];
    expect(row).toEqual({ method: "manual", reason: "Phone not working" });
    expect((await q("select 1 from audit_log where action='checkin.manual' and entity_id=$1", [t1.id])).length).toBe(1);
    expect((await manual(c, lead, w.event, t1.id, "again please")).result).toBe("duplicate"); // cannot enter twice by hand either
  });

  it("a reason is mandatory (at least 3 characters)", async () => {
    const { w, c, lead, t1 } = await setup();
    for (const bad of [null, "", "  ", "ab"]) {
      await expect(manual(c, lead, w.event, t1.id, bad)).rejects.toMatchObject({ message: "reason_required" });
    }
    expect(await entered(w.event)).toBe(0);
  });

  it("a scanner (not lead) cannot do manual entry", async () => {
    const { w, c, scanner, t1 } = await setup();
    await expect(manual(c, scanner, w.event, t1.id, "Phone not working")).rejects.toMatchObject({ message: "forbidden", code: "TS403" });
    expect(await entered(w.event)).toBe(0);
  });

  it("manual entry of a refunded ticket is refused", async () => {
    const { w, c, lead, order, t1 } = await setup();
    await rpc(c, "request_refund", null, order.orderId, "requested");
    expect((await manual(c, lead, w.event, t1.id, "Guest insists")).result).toBe("refunded");
    expect(await entered(w.event)).toBe(0);
  });
});

describe("T7 / T9 — door scope: a scanner can only act on the event they are assigned to", () => {
  it("staff of event A is forbidden on event B for scanning, lookup, occupancy and invalid-scan recording", async () => {
    const { w, c, scanner } = await setup();
    const b = await fx.world({ total: 5 });
    const bOrder = await paidOrder(c, b, 0, 1);
    const tb = bOrder.tickets[0];
    await expect(rpc(c, "check_in", scanner, b.event, tb.id, b.event, 1, "Main", "scan", null, true, 120)).rejects.toMatchObject({ message: "forbidden", code: "TS403" });
    await expect(rpc(c, "door_lookup", scanner, b.event, "buyer", 10)).rejects.toMatchObject({ message: "forbidden" });
    await expect(rpc(c, "door_occupancy", scanner, b.event)).rejects.toMatchObject({ message: "forbidden" });
    await expect(rpc(c, "record_invalid_scan", scanner, b.event, "malformed", "Main")).rejects.toMatchObject({ message: "forbidden" });
    expect(await entered(b.event)).toBe(0);
    expect(w.event).not.toBe(b.event);
  });

  it("a user with no staff assignment at all is forbidden", async () => {
    const { w, c, order } = await setup();
    await expect(rpc(c, "check_in", order.user, w.event, order.tickets[0].id, w.event, 1, "Main", "scan", null, true, 120)).rejects.toMatchObject({ message: "forbidden" });
  });
});

describe("door_lookup and door_occupancy", () => {
  it("finds a guest by partial name (accent- and case-insensitive) or by ticket code; only minimal fields", async () => {
    const { w, c, lead, t1 } = await setup();
    const byName = await rpc<any[]>(c, "door_lookup", lead, w.event, "buyer 0", 10);
    expect(byName.length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(byName[0]!).sort()).toEqual(["can_manual", "code", "entered_at", "holder", "ord", "status", "ticket_id", "tier"].sort());
    expect(byName[0]!.holder).toBe("Buyer T.");
    const byCode = await rpc<any[]>(c, "door_lookup", lead, w.event, t1.code.toLowerCase(), 10);
    expect(byCode.map((r) => r.ticket_id)).toEqual([t1.id]);
    expect(JSON.stringify(byName)).not.toMatch(/@|email|order|payment/i);
  });

  it("lookup never returns tickets of another event", async () => {
    const { w, c, lead } = await setup();
    const b = await fx.world({ total: 5 });
    await paidOrder(c, b, 0, 1);
    const rows = await rpc<any[]>(c, "door_lookup", lead, w.event, "buyer", 25);
    const mine = await q<any>("select id from tickets where event_id=$1", [w.event]);
    expect(rows.every((r) => mine.some((m) => m.id === r.ticket_id))).toBe(true);
  });

  it("only a lead sees can_manual, and only for valid tickets; entered_at appears once admitted", async () => {
    const { w, c, lead, scanner, t1 } = await setup();
    const asLead = await rpc<any[]>(c, "door_lookup", lead, w.event, t1.code, 5);
    const asScanner = await rpc<any[]>(c, "door_lookup", scanner, w.event, t1.code, 5);
    expect(asLead[0]!.can_manual).toBe(true);
    expect(asScanner[0]!.can_manual).toBe(false);
    await scan(c, scanner, w.event, t1);
    const after = await rpc<any[]>(c, "door_lookup", lead, w.event, t1.code, 5);
    expect(after[0]).toMatchObject({ status: "used", can_manual: false });
    expect(after[0]!.entered_at).not.toBeNull();
  });

  it("rejects a query shorter than 2 characters and treats wildcard characters as plain text", async () => {
    const { w, c, lead } = await setup();
    await expect(rpc(c, "door_lookup", lead, w.event, "a", 10)).rejects.toMatchObject({ message: "query_too_short" });
    expect(await rpc<any[]>(c, "door_lookup", lead, w.event, "%%", 10)).toEqual([]); // not "match everything"
    expect(await rpc<any[]>(c, "door_lookup", lead, w.event, "__", 10)).toEqual([]);
  });

  it("occupancy equals the number of 'entered' rows and lists the latest entries", async () => {
    const { w, c, scanner, t1, t2 } = await setup();
    expect((await rpc<any>(c, "door_occupancy", scanner, w.event)).entered).toBe(0);
    await scan(c, scanner, w.event, t1);
    await scan(c, scanner, w.event, t2);
    await scan(c, scanner, w.event, t2); // duplicate does not count
    const occ = await rpc<any>(c, "door_occupancy", scanner, w.event);
    expect(occ).toMatchObject({ entered: 2, capacity: 1000, percent: 0.2 });
    expect(occ.last_entries).toHaveLength(2);
    expect(await entered(w.event)).toBe(2);
  });
});

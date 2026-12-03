import type { Client } from "pg";
import { mulberry32, randInt, shuffle } from "./prng";
import { planSales, SYNTHETIC_ATTENDEES, type PlannedOrder } from "./plan";
import { salesEndFor, salesStartFor } from "./schedule";
import { EVENTS } from "./world";
import type { SeededWorld } from "./catalog";

/**
 * Seed v2: sales history. EVERY order goes through the production SQL path (reserve_inventory -> create_order ->
 * apply_payment_event), under a per-order clock override, so quantity_sold, tickets, fees and codes are earned by the same
 * code the app runs and the history cannot violate any rule the app enforces (blueprint section 12).
 */
export interface HistoryContext {
  client: Client;
  world: SeededWorld;
  now: Date;
  shiftWeeks: number;
  password: string;
  log: (m: string) => void;
}

const FIRST = ["Andrei", "Bianca", "Cezar", "Diana", "Eugen", "Flavia", "Gabriel", "Helga", "Ionut", "Julia", "Kevin", "Laura", "Marius", "Nicoleta", "Octavian", "Paula", "Radu", "Sorina", "Tiberiu", "Ursula", "Victor", "Wanda", "Xenia", "Yasmin", "Zoltan"];
const LAST = ["Barbu", "Constantin", "Dumitru", "Enache", "Florea", "Georgescu", "Hanganu", "Iliescu", "Jitaru", "Lazar", "Moldovan", "Neagu", "Oprea", "Preda", "Rotaru", "Sandu", "Toma", "Ungureanu", "Voicu", "Zamfir"];

export async function seedHistory(ctx: HistoryContext) {
  const { client: c, world, now, shiftWeeks, password, log } = ctx;
  const rng = mulberry32(20261130 + 1);

  // ---- 150 synthetic attendees (random passwords, discarded) + the refunded-ticket holder "Radu Barbu"
  const attendees: string[] = [];
  const usedNames = new Set<string>();
  for (let i = 1; i <= SYNTHETIC_ATTENDEES; i++) {
    let name = "";
    do name = `${FIRST[randInt(rng, 0, FIRST.length - 1)]} ${LAST[randInt(rng, 0, LAST.length - 1)]}`; while (usedNames.has(name) && usedNames.size < FIRST.length * LAST.length);
    usedNames.add(name);
    attendees.push(await insertUser(c, `attendee${String(i).padStart(3, "0")}@seed.demo.test`, name));
  }
  const radu = await insertUser(c, "radu@seed.demo.test", "Radu Barbu");
  log(`synthetic attendees: ${attendees.length + 1}`);

  const orders = planSales({ now, salesStart: (e) => salesStartFor(e, shiftWeeks), salesEnd: (e) => salesEndFor(e, shiftWeeks) });
  const eventByKey = new Map(EVENTS.map((e) => [e.key, e]));
  const buyerId = (o: PlannedOrder) => (o.buyer.kind === "synthetic" ? attendees[o.buyer.index - 1]! : o.buyer.key === "radu" ? radu : world.people[o.buyer.key]!);

  // Clock override only works outside production; app_env() comes from app_settings (set by the seed runner).
  const t0 = Date.now();
  let done = 0;
  const refunds: Array<{ order: string; user: string }> = [];
  await c.query("begin");
  try {
    // The same four SQL calls per order, in the same order, each under its own clock override. They run INSIDE the database in batches: from a
    // laptop to a hosted database every round trip costs tens of milliseconds, and 2,786 orders x 5 statements would take the better part of an
    // hour. A batch is one round trip. (The function is temporary: it vanishes with the connection and touches nothing but what the calls do.)
    await c.query(`
      create or replace function pg_temp.seed_orders(p jsonb) returns jsonb language plpgsql as $f$
      declare it jsonb; hold jsonb; ord jsonb; res jsonb := '[]'::jsonb;
      begin
        for it in select * from jsonb_array_elements(p) loop
          perform set_config('app.now_override', it->>'at', true);
          hold := public.reserve_inventory((it->>'user')::uuid, (it->>'tier')::uuid, (it->>'qty')::int, 600);
          ord := public.create_order((it->>'user')::uuid, it->>'idem', (hold->>'hold_id')::uuid, 'mock', null, null);
          perform public.begin_payment((it->>'user')::uuid, (ord->'order'->>'id')::uuid, (ord->'payment'->>'id')::uuid, 600);
          perform public.apply_payment_event('mock', 'seed_' || (ord->'order'->>'id'), 'payment_succeeded', null,
                                             (ord->'payment'->>'id')::uuid, (ord->'payment'->>'amount_cents')::int, null, '{}'::jsonb);
          res := res || jsonb_build_array(ord->'order'->>'id');
        end loop;
        return res;
      end $f$`);
    const BATCH = 250;
    for (let start = 0; start < orders.length; start += BATCH) {
      const slice = orders.slice(start, start + BATCH);
      const payload = slice.map((o, i) => ({
        at: o.at.toISOString(),
        user: buyerId(o),
        tier: world.events[o.eventKey]!.tiers[o.tierName]!,
        qty: o.quantity,
        idem: `seed-${start + i}-${Date.now().toString(36)}`,
      }));
      const ids = (await c.query("select pg_temp.seed_orders($1::jsonb) r", [JSON.stringify(payload)])).rows[0].r as string[];
      slice.forEach((o, i) => { if (o.refund) refunds.push({ order: ids[i]!, user: payload[i]!.user }); });
      done += slice.length;
      log(`orders written: ${done}/${orders.length}`);
    }
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  }
  log(`orders: ${done} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  void eventByKey; void password; void shuffle;
  return { attendees, radu, refunds, orders: done };
}

async function insertUser(c: Client, email: string, name: string): Promise<string> {
  const r = await c.query(
    `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                             created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current,
                             phone_change, phone_change_token, reauthentication_token)
     values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', $1,
             extensions.crypt(encode(extensions.gen_random_bytes(18), 'hex'), extensions.gen_salt('bf')), now(),
             '{"provider":"email","providers":["email"]}'::jsonb, $2::jsonb, now(), now(), '', '', '', '', '', '', '', '')
     returning id`,
    [email, JSON.stringify({ display_name: name })],
  );
  return r.rows[0].id as string;
}

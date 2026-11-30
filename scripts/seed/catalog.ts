import type { Client } from "pg";
import { randomBytes } from "node:crypto";
import { at } from "./dates";
import { venueCoords } from "./geo";
import { salesEndFor, salesStartFor } from "./schedule";
import { EVENTS, ORGS, PEOPLE, PERFORMER_KINDS, type EventSeed, type OrgKey } from "./world";

/**
 * Seed v1: identities, organizations, venues, performers, events and tiers (no sales history; that is seed v2).
 * Runs on the direct Postgres connection as the privileged role, so it may set status and sold counters directly.
 * Idempotency is by construction: the seed only ever runs against an EMPTY database (demo_reset first).
 */
export interface SeedContext {
  client: Client;
  shiftWeeks: number;
  password: string;
  log: (msg: string) => void;
}
export interface SeededWorld {
  orgs: Record<OrgKey, string>;
  people: Record<string, string>;
  events: Record<string, { id: string; slug: string; tiers: Record<string, string>; org: OrgKey }>;
}

/** Create an auth user with the admin path that PostgreSQL gives us: a direct insert, plus a bcrypt hash. */
async function createAuthUser(c: Client, email: string, name: string, password: string): Promise<string> {
  const r = await c.query(
    `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                             raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                             confirmation_token, recovery_token, email_change, email_change_token_new, email_change_token_current,
                             phone_change, phone_change_token, reauthentication_token)
     values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', $1,
             extensions.crypt($2, extensions.gen_salt('bf')), now(),
             '{"provider":"email","providers":["email"]}'::jsonb, $3::jsonb, now(), now(),
             '', '', '', '', '', '', '', '')
     returning id`,
    [email, password, JSON.stringify({ display_name: name })],
  );
  const id = r.rows[0].id as string;
  await c.query(
    `insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
     values (gen_random_uuid(), $1::uuid, $2::text, 'email', $3::jsonb, now(), now(), now())`,
    [id, id, JSON.stringify({ sub: id, email, email_verified: true })],
  );
  return id;
}

export async function seedCatalog(ctx: SeedContext): Promise<SeededWorld> {
  const { client: c, shiftWeeks: shift, password, log } = ctx;
  const world: SeededWorld = { orgs: {} as SeededWorld["orgs"], people: {}, events: {} };

  // ---- organizations
  for (const [key, o] of Object.entries(ORGS) as Array<[OrgKey, (typeof ORGS)[OrgKey]]>) {
    world.orgs[key] = (await c.query("insert into organizations (name, slug, description) values ($1,$2,$3) returning id", [o.name, o.slug, o.description])).rows[0].id;
  }
  log(`organizations: ${Object.keys(world.orgs).length}`);

  // ---- the seven demo identities. The platform admin gets a random password nobody knows (discarded).
  for (const p of PEOPLE) {
    const pw = p.admin ? randomBytes(32).toString("hex") : password;
    world.people[p.key] = await createAuthUser(c, p.email, p.name, pw);
    if (p.admin) await c.query("update profiles set is_platform_admin = true where id = $1", [world.people[p.key]]);
    if (p.org) await c.query("insert into organization_members (organization_id, user_id, role) values ($1,$2,$3)", [world.orgs[p.org], world.people[p.key], p.orgRole]);
  }
  log(`identities: ${PEOPLE.length} (admin password is random and discarded)`);

  // ---- performers (shared, unique by name)
  const performerIds: Record<string, string> = {};
  for (const [name, def] of Object.entries(PERFORMER_KINDS)) {
    performerIds[name] = (await c.query("insert into performers (name, kind, tags) values ($1,$2,$3) returning id", [name, def.kind, def.tags])).rows[0].id;
  }

  // ---- venues: one record per event, except the shared Cluj Cultural Hall (organization null, so any organizer can pick it)
  const venueIds: Record<string, string> = {};
  const perCity: Record<string, number> = {};
  for (const e of EVENTS) {
    const key = e.venue.shared ? e.venue.name : `${e.key}:${e.venue.name}`;
    if (venueIds[key]) continue;
    const geo = venueCoords(e.city, perCity[e.city] ?? 0);
    perCity[e.city] = (perCity[e.city] ?? 0) + 1;
    venueIds[key] = (await c.query(
      "insert into venues (organization_id, name, city, country, address, capacity, lat, lng) values ($1,$2,$3,'RO',$4,$5,$6,$7) returning id",
      [e.venue.shared ? null : world.orgs[e.org], e.venue.name, e.city, `${e.venue.name}, ${e.city}`, e.venue.capacity, geo?.lat ?? null, geo?.lng ?? null],
    )).rows[0].id;
  }

  // ---- events and tiers. Inserted by the privileged role, so status/featured/sold are set directly (the guards trust it).
  for (const e of EVENTS) {
    const start = at(e.start, shift);
    const end = at(e.end, shift);
    const doors = e.doors ? at(e.doors, shift) : null;
    const salesStart = salesStartFor(e, shift); // published events: 8 weeks before the reference Monday
    const salesEnd = salesEndFor(e, shift); // one hour before the start (R-30)
    const venueId = venueIds[e.venue.shared ? e.venue.name : `${e.key}:${e.venue.name}`];
    const ev = await c.query(
      `insert into events (organization_id, venue_id, slug, title, summary, description, category, tags, starts_at, ends_at, doors_at,
                           sales_start_at, sales_end_at, status, capacity, age_min, max_tickets_per_order, refund_policy, faq, is_featured, published_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20, $12)
       returning id`,
      [world.orgs[e.org], venueId, e.slug, e.title, e.summary, e.description, e.category, e.tags, start, end, doors, salesStart, salesEnd,
       'published', e.capacity, e.ageMin, e.maxPerOrder, e.refundPolicy, JSON.stringify(e.faq), e.featured],
    );
    const eventId = ev.rows[0].id as string;
    const tiers: Record<string, string> = {};
    let sort = 0;
    for (const t of e.tiers) {
      // quantity_sold is set to 0 here; seed v2 raises it through the real payment path so every counter is earned.
      tiers[t.name] = (await c.query(
        "insert into ticket_types (event_id, name, description, price_cents, quantity_total, per_order_max, sort) values ($1,$2,$3,$4,$5,$6,$7) returning id",
        [eventId, t.name, t.description ?? null, t.faceCents, t.quantity, e.maxPerOrder, sort++],
      )).rows[0].id;
    }
    for (const p of e.performers) {
      await c.query("insert into event_performers (event_id, performer_id, role, slot_start, headliner) values ($1,$2,$3,$4,$5)",
        [eventId, performerIds[p.name], p.role, p.slot ? at(p.slot, shift) : null, !!p.headliner]);
    }
    if (e.promo) {
      await c.query("insert into promo_codes (event_id, code, kind, value, is_active) values ($1,$2,'percent',$3,true)", [eventId, e.promo.code, e.promo.percent]);
    }
    world.events[e.key] = { id: eventId, slug: e.slug, tiers, org: e.org };
  }
  log(`events: ${EVENTS.length}, tiers: ${EVENTS.reduce((n, e) => n + e.tiers.length, 0)}, venues: ${Object.keys(venueIds).length}`);

  // ---- door staff: Tudor leads Nocturne only
  for (const p of PEOPLE.filter((x) => x.staffEvent)) {
    await c.query("insert into event_staff (event_id, user_id, role) values ($1,$2,$3)", [world.events[p.staffEvent!]!.id, world.people[p.key], p.staffRole]);
  }
  return world;
}

export type { EventSeed };

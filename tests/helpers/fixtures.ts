import type { PoolClient } from "pg";
import { makeOrg, makeUser, makeVenue, uid } from "./db";

/**
 * Higher-level fixtures. They insert rows directly so constraint tests can build any shape;
 * tests of the business functions use the real SQL functions instead.
 */

/** A published, fully formed event with one venue and an org. Dates are far in the future. */
export async function makePublishedEvent(
  c: PoolClient,
  opts: { org?: string; capacity?: number; venueCapacity?: number; startsInDays?: number } = {},
) {
  const org = opts.org ?? (await makeOrg(c));
  const venue = await makeVenue(c, opts.venueCapacity ?? 5000, org);
  const days = opts.startsInDays ?? 30;
  const r = await c.query(
    `insert into events (organization_id, venue_id, slug, title, summary, description, category,
                         starts_at, ends_at, sales_start_at, sales_end_at, capacity, status)
     values ($1, $2, $3, 'Fixture event', 'A fixture event', 'desc', 'club',
             now() + make_interval(days => $4), now() + make_interval(days => $4, hours => 6),
             now() - interval '1 day', now() + make_interval(days => $4) - interval '1 hour', $5, 'published')
     returning id`,
    [org, venue, `fx-${uid()}`, days, opts.capacity ?? 1000],
  );
  return { org, venue, event: r.rows[0].id as string };
}

export async function makeTier(
  c: PoolClient,
  event: string,
  opts: { total?: number; sold?: number; priceCents?: number; perOrderMax?: number; name?: string; active?: boolean } = {},
) {
  const r = await c.query(
    `insert into ticket_types (event_id, name, price_cents, quantity_total, quantity_sold, per_order_max, is_active)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [event, opts.name ?? "General", opts.priceCents ?? 2800, opts.total ?? 10, opts.sold ?? 0, opts.perOrderMax ?? 8, opts.active ?? true],
  );
  return r.rows[0].id as string;
}

export { makeOrg, makeUser, makeVenue };

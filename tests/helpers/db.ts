import { Pool, type PoolClient } from "pg";

/**
 * Integration-test database helper. Talks to the LOCAL Supabase Postgres only.
 * Safety: refuses to run against anything that is not a loopback host.
 */
const url = process.env.SUPABASE_DB_URL;
if (!url) throw new Error("SUPABASE_DB_URL is not set (run tests with --env-file=.env.local)");
const host = new URL(url).hostname;
if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
  throw new Error(`Refusing to run integration tests against non-local database host: ${host}`);
}

export const pool = new Pool({ connectionString: url, max: 60 });

export async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool.query(sql, params);
  return r.rows as T[];
}

/** Run fn inside a transaction that is ALWAYS rolled back (tests leave no residue). */
export async function inRollback<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    return await fn(c);
  } finally {
    await c.query("rollback");
    c.release();
  }
}

export interface PgError {
  code?: string;
  message: string;
  constraint?: string;
}

/** Expect a statement to fail and return its error (SQLSTATE in .code, message in .message). */
export async function expectError(c: PoolClient, sql: string, params: unknown[] = []): Promise<PgError> {
  await c.query("savepoint sp");
  try {
    await c.query(sql, params);
  } catch (e) {
    await c.query("rollback to savepoint sp");
    return e as PgError;
  }
  await c.query("rollback to savepoint sp");
  throw new Error(`Expected statement to fail but it succeeded: ${sql}`);
}

export async function closePool() {
  await pool.end();
}

// ---------- factories (use the same tables the app uses) ----------
let seq = 0;
export const uid = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

export async function makeUser(c: PoolClient, name = "Test User") {
  const id = (await c.query("select gen_random_uuid() id")).rows[0].id as string;
  const email = `test-${uid()}@example.test`;
  await c.query(
    "insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at) values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, $3, now(), now())",
    [id, email, JSON.stringify({ display_name: name })],
  );
  return { id, email };
}

export async function makeOrg(c: PoolClient) {
  const slug = `org-${uid()}`;
  const r = await c.query("insert into organizations (name, slug) values ($1, $2) returning id", [`Org ${slug}`, slug]);
  return r.rows[0].id as string;
}

export async function makeVenue(c: PoolClient, capacity = 1000, org: string | null = null) {
  const r = await c.query("insert into venues (organization_id, name, city, capacity) values ($1, 'Test Hall', 'Bucharest', $2) returning id", [org, capacity]);
  return r.rows[0].id as string;
}

/** A draft event (lenient shape). */
export async function makeDraftEvent(c: PoolClient, org: string, title = "Test event") {
  const r = await c.query("insert into events (organization_id, slug, title) values ($1, $2, $3) returning id", [org, `ev-${uid()}`, title]);
  return r.rows[0].id as string;
}

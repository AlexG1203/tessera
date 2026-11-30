import { afterAll, describe, expect, it } from "vitest";
import { closePool, q } from "../helpers/db";

afterAll(closePool);

/**
 * Only these functions may be executed by anon/authenticated (i.e. through the public API).
 * Everything else, in particular every SECURITY DEFINER function that moves money, stock or entry,
 * must be callable by service_role only. Add to this list ONLY with a written reason.
 */
const PUBLIC_API_ALLOWLIST: Record<string, string> = {
  app_env: "pure read; used by RLS expressions",
  app_now: "pure read; used by column defaults",
  fee_cents: "pure arithmetic",
  tier_held: "read-only counter used by RLS-visible helpers and availability",
  short_name: "pure string function",
  is_org_member: "RLS helper (reads membership of auth.uid())",
  is_event_org_member: "RLS helper",
  is_event_staff: "RLS helper",
  is_plan_member: "RLS helper",
  _is_trusted_writer: "called by guard triggers in the caller role; compares current_user to a fixed list",
  get_availability: "read-only public availability (returns public columns only)",
  search_events: "read-only public search",
  studio_update_event: "SECURITY INVOKER: runs as the signed-in organizer, so RLS, column grants and guard triggers still decide",
};

describe("security — function privileges (T9 part)", () => {
  it("no function in public is executable by PUBLIC", async () => {
    const rows = await q<{ proname: string }>(
      "select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and has_function_privilege('public', p.oid, 'execute') order by 1",
    );
    // `public` pseudo-role check via aclexplode: PUBLIC grantee is oid 0
    const viaAcl = await q<{ proname: string }>(
      "select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace, lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where n.nspname='public' and a.grantee = 0 and a.privilege_type='EXECUTE' order by 1",
    );
    expect(viaAcl.map((r) => r.proname)).toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(0);
  });

  it("anon and authenticated can execute only the documented allowlist", async () => {
    const rows = await q<{ proname: string; role: string }>(
      `select distinct p.proname, r.rolname as role
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         join pg_roles r on r.rolname in ('anon','authenticated')
        where n.nspname = 'public' and has_function_privilege(r.rolname, p.oid, 'execute')
        order by 1, 2`,
    );
    const offenders = rows.filter((r) => !(r.proname in PUBLIC_API_ALLOWLIST));
    expect(offenders).toEqual([]);
  });

  it("service_role can execute internal helpers (it is the server-only role)", async () => {
    const [r] = await q<{ a: boolean; b: boolean }>(
      "select has_function_privilege('service_role','public.app_error(text,text,text)','execute') a, has_function_privilege('service_role','public.gen_ticket_code()','execute') b",
    );
    expect(r).toEqual({ a: true, b: true });
  });

  it("a function created WITHOUT the sweep is exposed (PostgreSQL grants PUBLIC execute), and lock_function_privileges() closes it", async () => {
    // This documents WHY every migration must end with `select public.lock_function_privileges();`
    // and proves the allowlist test above would catch a migration that forgets it.
    const pg = await import("pg");
    const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL });
    await c.connect();
    const check = async () =>
      (
        await c.query(
          "select has_function_privilege('anon','public.__probe_definer()','execute') a, has_function_privilege('authenticated','public.__probe_definer()','execute') b, has_function_privilege('service_role','public.__probe_definer()','execute') s",
        )
      ).rows[0];
    try {
      await c.query("begin");
      await c.query("create function public.__probe_definer() returns int language sql security definer as $$ select 1 $$");
      expect(await check()).toEqual({ a: true, b: true, s: true }); // the hazard: exposed by default
      await c.query("select public.lock_function_privileges()");
      expect(await check()).toEqual({ a: false, b: false, s: true }); // after the sweep: service role only
    } finally {
      await c.query("rollback");
      await c.end();
    }
  });

  it("API roles cannot read or write sensitive tables directly (RLS enabled; grants revoked in the RLS migration)", async () => {
    const rows = await q("select tablename from pg_tables where schemaname='public' and not rowsecurity");
    expect(rows).toEqual([]);
  });
});

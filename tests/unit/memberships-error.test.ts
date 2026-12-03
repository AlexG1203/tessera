import { afterEach, describe, expect, it, vi } from "vitest";

// session.ts is server-only and builds Supabase clients; the two collaborators are replaced so ONLY the error path is under test.
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({}) }));

const result = (error: unknown) => ({ select: () => ({ eq: async () => ({ data: null, error }) }) });
let nextError: unknown = null;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminSupabase: () => ({ from: () => result(nextError) }),
}));

import { getMemberships } from "@/lib/auth/session";

afterEach(() => vi.restoreAllMocks());

describe("reading who a user is (right after sign-in) when the service key or the database is wrong", () => {
  it("tells the operator WHY in the log and the caller only the generic sentence", async () => {
    nextError = { code: "", message: "Invalid API key", hint: "Double check your Supabase `anon` or `service_role` API key." };
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((l: unknown) => { lines.push(String(l)); });

    const err = await getMemberships("00000000-0000-0000-0000-000000000001").catch((e) => e);

    expect(err).toMatchObject({ status: 500, code: "internal_error", message: "Something went wrong on our side. Try again." });
    expect(JSON.stringify(err)).not.toContain("Invalid API key");        // the visitor learns nothing about the cause
    expect(lines.length).toBeGreaterThanOrEqual(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ event: "database_error", message: "Invalid API key" });   // the operator does
  });

  it("a missing table is told apart from a rejected key", async () => {
    nextError = { code: "42P01", message: 'relation "public.organization_members" does not exist' };
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((l: unknown) => { lines.push(String(l)); });
    await getMemberships("00000000-0000-0000-0000-000000000001").catch(() => {});
    expect(JSON.parse(lines[0]!)).toMatchObject({ pg_code: "42P01" });
  });
});

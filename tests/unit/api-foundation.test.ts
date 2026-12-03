import { describe, expect, it, vi } from "vitest";
import { ApiError, fromPgError, isRetryablePg, messageFor } from "@/lib/api/errors";
import { assertJson, assertSameOrigin, parseAllowedOrigins } from "@/lib/api/origin";
import { RateLimiter } from "@/lib/api/rate-limit";

const hdr = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });

describe("SQL error -> API error", () => {
  it.each([
    ["TS400", "bad_quantity", 400], ["TS403", "forbidden", 403], ["TS404", "hold_not_found", 404],
    ["TS409", "sold_out", 409], ["TS422", "free_tickets_unsupported", 422],
  ])("%s %s -> HTTP %i with the exception message as the code", (sqlstate, message, status) => {
    const e = fromPgError({ code: sqlstate, message });
    expect(e).toMatchObject({ code: message, status });
  });

  it("carries the SQL DETAIL as machine-readable context (how many are left)", () => {
    expect(fromPgError({ code: "TS409", message: "sold_out", details: "3" }).details).toEqual({ detail: "3" });
    expect(fromPgError({ code: "TS409", message: "sold_out", detail: "3" }).details).toEqual({ detail: "3" });
  });

  it("user-facing messages are plain sentences, never the raw code", () => {
    expect(fromPgError({ code: "TS409", message: "hold_expired" }).message).toBe("Your hold expired. Choose your tickets again.");
    expect(messageFor("nonexistent_code")).toBe("That did not work. Try again.");
  });

  it("native Postgres errors map to safe statuses", () => {
    expect(fromPgError({ code: "23505", message: "duplicate key value violates unique constraint" })).toMatchObject({ status: 409, code: "conflict" });
    expect(fromPgError({ code: "23514", message: "x" }).status).toBe(422);
    expect(fromPgError({ code: "42501", message: "permission denied for table x" })).toMatchObject({ status: 403, code: "forbidden" });
    expect(fromPgError({ code: "40P01", message: "deadlock detected" })).toMatchObject({ status: 503, code: "unavailable", headers: { "Retry-After": "1" } });
  });

  it("an unknown database error NEVER leaks its message to the client", () => {
    const e = fromPgError({ code: "XX000", message: 'relation "secret_table" does not exist at character 14' });
    expect(e).toMatchObject({ status: 500, code: "internal_error" });
    expect(e.message).not.toMatch(/secret_table|relation/);
  });

  it("a hostile exception message cannot become a code", () => {
    expect(fromPgError({ code: "TS409", message: "<script>alert(1)</script>" }).code).toBe("invalid_request");
  });

  it("only deadlock/serialization errors are retryable", () => {
    expect(isRetryablePg({ code: "40P01" })).toBe(true);
    expect(isRetryablePg({ code: "40001" })).toBe(true);
    expect(isRetryablePg({ code: "TS409" })).toBe(false);
  });

  it("ApiError exposes the response contract", () => {
    const e = new ApiError("invalid_request", 400, "Bad", { quantity: "Choose 1 to 8" });
    expect(e).toMatchObject({ code: "invalid_request", status: 400, fields: { quantity: "Choose 1 to 8" } });
  });
});

describe("CSRF: Origin check (AUTH-8, X5)", () => {
  const allowed = parseAllowedOrigins("http://localhost:3000, https://tessera.example/");

  it("normalises the allowed list", () => expect(allowed).toEqual(["http://localhost:3000", "https://tessera.example"]));

  it("GET, HEAD and OPTIONS are never blocked", () => {
    for (const m of ["GET", "HEAD", "OPTIONS"]) expect(() => assertSameOrigin(hdr({ origin: "https://evil.com" }), m, allowed)).not.toThrow();
  });

  it("a mutating request from an allowed origin passes", () => {
    expect(() => assertSameOrigin(hdr({ origin: "http://localhost:3000" }), "POST", allowed)).not.toThrow();
    expect(() => assertSameOrigin(hdr({ origin: "https://tessera.example/" }), "DELETE", allowed)).not.toThrow();
  });

  it("a mutating request from any other origin is refused", () => {
    for (const o of ["https://evil.com", "http://localhost:3001", "http://localhost:3000.evil.com", "null"]) {
      expect(() => assertSameOrigin(hdr({ origin: o }), "POST", allowed), o).toThrow(expect.objectContaining({ code: "bad_origin", status: 403 }));
    }
  });

  it("without an Origin header only a same-origin Fetch-Metadata signal is accepted", () => {
    expect(() => assertSameOrigin(hdr({ "sec-fetch-site": "same-origin" }), "POST", allowed)).not.toThrow();
    expect(() => assertSameOrigin(hdr({ "sec-fetch-site": "cross-site" }), "POST", allowed)).toThrow();
    expect(() => assertSameOrigin(hdr({ "sec-fetch-site": "same-site" }), "POST", allowed)).toThrow();
    expect(() => assertSameOrigin(hdr({}), "POST", allowed)).toThrow();
  });

  it("mutating requests with a body must be JSON", () => {
    expect(() => assertJson(hdr({ "content-type": "application/json; charset=utf-8" }), "POST", true)).not.toThrow();
    expect(() => assertJson(hdr({ "content-type": "application/x-www-form-urlencoded" }), "POST", true)).toThrow(expect.objectContaining({ status: 415 }));
    expect(() => assertJson(hdr({ "content-type": "text/plain" }), "PATCH", true)).toThrow();
    expect(() => assertJson(hdr({}), "POST", false)).not.toThrow(); // no body: nothing to parse
    expect(() => assertJson(hdr({}), "GET", true)).not.toThrow();
  });
});

describe("rate limiter (R-25)", () => {
  const limit = { max: 3, perSeconds: 60 };

  it("allows the bucket size, then refuses with a Retry-After", () => {
    const rl = new RateLimiter(() => 0);
    expect([rl.take("a", limit), rl.take("a", limit), rl.take("a", limit)]).toEqual([0, 0, 0]);
    expect(rl.take("a", limit)).toBeGreaterThan(0);
    expect(() => rl.check("a", limit)).toThrow(expect.objectContaining({ status: 429, code: "rate_limited" }));
  });

  it("refills over time", () => {
    let t = 0;
    const rl = new RateLimiter(() => t);
    for (let i = 0; i < 3; i++) rl.take("a", limit);
    expect(rl.take("a", limit)).toBeGreaterThan(0);
    t += 21_000; // 3 tokens per 60 s = one per 20 s
    expect(rl.take("a", limit)).toBe(0);
    expect(rl.take("a", limit)).toBeGreaterThan(0);
  });

  it("keys are independent: one user's burst does not block another", () => {
    const rl = new RateLimiter(() => 0);
    for (let i = 0; i < 3; i++) rl.take("user-1", limit);
    expect(rl.take("user-1", limit)).toBeGreaterThan(0);
    expect(rl.take("user-2", limit)).toBe(0);
  });

  it("never exceeds the bucket after a long idle period", () => {
    let t = 0;
    const rl = new RateLimiter(() => t);
    rl.take("a", limit);
    t += 10 * 3600_000;
    expect([rl.take("a", limit), rl.take("a", limit), rl.take("a", limit)]).toEqual([0, 0, 0]);
    expect(rl.take("a", limit)).toBeGreaterThan(0); // still capped at 3
  });

  it("memory stays bounded when keys are sprayed", () => {
    const rl = new RateLimiter(() => 0, 100);
    for (let i = 0; i < 1000; i++) rl.take(`k${i}`, limit);
    expect((rl as unknown as { buckets: Map<string, unknown> }).buckets.size).toBeLessThanOrEqual(100);
  });

  it("the Retry-After header is a whole number of seconds >= 1", () => {
    const rl = new RateLimiter(() => 0);
    for (let i = 0; i < 3; i++) rl.take("a", limit);
    try { rl.check("a", limit); } catch (e) {
      const h = (e as ApiError).headers!["Retry-After"]!;
      expect(Number(h)).toBeGreaterThanOrEqual(1);
      expect(Number.isInteger(Number(h))).toBe(true);
    }
  });
});

import { hardenCookie } from "@/lib/supabase/cookie-options";

describe("session cookie hardening", () => {
  it("forces httpOnly and SameSite=Lax whatever the library asks for", () => {
    expect(hardenCookie({ httpOnly: false, sameSite: "none", maxAge: 100 }, "http://localhost:3000")).toMatchObject({ httpOnly: true, sameSite: "lax", maxAge: 100, path: "/" });
    expect(hardenCookie(undefined, "http://localhost:3000")).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
  });
  it("is Secure on https and not on local http (so local development still signs in)", () => {
    expect(hardenCookie({}, "https://tessera.example").secure).toBe(true);
    expect(hardenCookie({}, "http://localhost:3000").secure).toBe(false);
    expect(hardenCookie({}, "").secure).toBe(false);
  });
  it("keeps the lifetime and domain the library chose", () => {
    expect(hardenCookie({ maxAge: 34560000, domain: "tessera.example" }, "https://tessera.example")).toMatchObject({ maxAge: 34560000, domain: "tessera.example" });
  });
});

describe("an unexpected database error is explained to the operator and never to the visitor", () => {
  const capture = () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((l: unknown) => { lines.push(String(l)); });
    return { lines, done: () => spy.mockRestore() };
  };

  it("logs the database's own code and message, and the response still says only the generic sentence", () => {
    const c = capture();
    const e = fromPgError({ code: "PGRST202", message: "Could not find the function public.search_events(p_q) in the schema cache", hint: "Perhaps you meant to call another function" });
    c.done();
    expect(e.status).toBe(500);
    expect(e.code).toBe("internal_error");
    expect(e.message).toBe("Something went wrong on our side. Try again.");          // the visitor sees nothing of the cause
    expect(JSON.stringify(e)).not.toContain("search_events");
    expect(c.lines).toHaveLength(1);
    const logged = JSON.parse(c.lines[0]!);
    expect(logged).toMatchObject({ level: "error", event: "database_error", pg_code: "PGRST202" });
    expect(logged.message).toContain("Could not find the function public.search_events");   // the operator sees the cause
  });

  it("tells an empty database apart from a rejected key, which is the whole point", () => {
    const c = capture();
    fromPgError({ code: "PGRST202", message: "Could not find the function public.search_events in the schema cache" });
    fromPgError({ code: "PGRST301", message: "JWSError JWSInvalidSignature" });
    fromPgError({ message: "Invalid API key" });
    c.done();
    const [a, b, d] = c.lines.map((l) => JSON.parse(l));
    expect(a.pg_code).toBe("PGRST202");
    expect(b.pg_code).toBe("PGRST301");
    expect(d.pg_code).toBeNull();
    expect(d.message).toBe("Invalid API key");
  });

  it("keeps the log line short and on one line, whatever the database sends", () => {
    const c = capture();
    fromPgError({ code: "XX000", message: "line one\nline two\n\n" + "x".repeat(2000), details: "y".repeat(2000) });
    c.done();
    const logged = JSON.parse(c.lines[0]!);
    expect(c.lines[0]).not.toContain("\n");
    expect(logged.message.length).toBeLessThanOrEqual(300);
    expect(logged.details.length).toBeLessThanOrEqual(300);
    expect(logged.message.startsWith("line one line two")).toBe(true);
  });

  it("stays quiet when Next cancels a request while it builds the static part of a page (not a database fault)", () => {
    const c = capture();
    const e = fromPgError({ code: "", message: "Error: During prerendering, fetch() rejects when the prerender is complete. Typically these errors are handled by React" });
    fromPgError({ code: "XX000", message: "a real failure" });
    c.done();
    expect(e.status).toBe(500);                       // the response is unchanged
    expect(c.lines).toHaveLength(1);                  // only the real failure is logged
    expect(JSON.parse(c.lines[0]!).message).toBe("a real failure");
  });

  it("stays quiet for errors it understands (a sold-out hold is not an incident)", () => {
    const c = capture();
    fromPgError({ code: "TS409", message: "sold_out" });
    fromPgError({ code: "23505", message: "duplicate key" });
    fromPgError({ code: "42501", message: "permission denied" });
    fromPgError({ code: "40P01", message: "deadlock detected" });
    c.done();
    expect(c.lines).toEqual([]);
  });
});

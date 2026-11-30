import { describe, expect, it } from "vitest";
import { detectPreset, formatDay, formatEventWhen, formatTime, nextSevenDays, presetRange, thisMonth, thisWeekend, today } from "@/lib/domain/dates";
import { filtersToSearchParams, parseFilters, PAGE_SIZE } from "@/lib/schemas/events-query";

const noon = (iso: string) => new Date(`${iso}T12:00:00+02:00`);

describe("URL filters are parsed defensively (they are user-editable)", () => {
  it("defaults: nothing selected, soonest first, page 1", () => {
    expect(parseFilters({})).toEqual({ q: undefined, categories: [], cities: [], tags: [], from: undefined, to: undefined, maxPriceCents: undefined, family: false, available: false, sort: "soonest", page: 1 });
  });

  it("reads single values, repeated values and comma lists the same way", () => {
    expect(parseFilters({ city: "Bucharest" }).cities).toEqual(["Bucharest"]);
    expect(parseFilters({ city: ["Cluj-Napoca", "Sibiu"] }).cities).toEqual(["Cluj-Napoca", "Sibiu"]);
    expect(parseFilters({ city: "Cluj-Napoca,Sibiu" }).cities).toEqual(["Cluj-Napoca", "Sibiu"]);
    expect(parseFilters({ tag: "Techno, HOUSE ,," }).tags).toEqual(["techno", "house"]);
  });

  it("price is entered in euros and held in cents", () => {
    expect(parseFilters({ maxPrice: "40" }).maxPriceCents).toBe(4000);
    expect(parseFilters({ maxPrice: "29.52" }).maxPriceCents).toBe(2952);
    expect(parseFilters({ maxPrice: "0" }).maxPriceCents).toBe(0);
  });

  it("INVALID values are dropped, never an error: a hand-edited URL must not break the page", () => {
    const f = parseFilters({ category: "festival,nonsense,<script>", from: "not-a-date", to: "2026-13-45", maxPrice: "abc", sort: "hax", page: "-3", family: "maybe" });
    expect(f.categories).toEqual(["festival"]);
    expect(f.from).toBeUndefined();
    expect(f.to).toBeUndefined();
    expect(f.maxPriceCents).toBeUndefined();
    expect(f.sort).toBe("soonest");
    expect(f.page).toBe(1);
    expect(f.family).toBe(false);
  });

  it("absurd values are bounded", () => {
    expect(parseFilters({ maxPrice: "99999999" }).maxPriceCents).toBeUndefined(); // over the 1000 euro cap
    expect(parseFilters({ page: "99999" }).page).toBe(1);
    expect(parseFilters({ q: "x".repeat(500) }).q).toBeUndefined(); // over 80 characters: dropped
    expect(parseFilters({ tag: Array.from({ length: 40 }, (_, i) => `t${i}`) }).tags).toEqual([]);
  });

  it("control characters (a NUL byte breaks Postgres) are stripped from every free-text and list filter", () => {
    expect(parseFilters({ city: "\u0000" }).cities).toEqual([]);
    expect(parseFilters({ city: ["Cluj\u0000-Napoca", "Si\u0007biu"] }).cities).toEqual(["Cluj-Napoca", "Sibiu"]);
    expect(parseFilters({ tag: "x\u0000y,\u001f" }).tags).toEqual(["xy"]);
    expect(parseFilters({ q: "a\u0000b" }).q).toBe("ab");
    expect(parseFilters({ q: "\u0000" }).q).toBeUndefined();
  });

  it("a reversed date range is swapped, not rejected", () => {
    expect(parseFilters({ from: "2026-12-06", to: "2026-12-04" })).toMatchObject({ from: "2026-12-04", to: "2026-12-06" });
  });

  it("toggles accept 1 and true", () => {
    expect(parseFilters({ family: "1", available: "true" })).toMatchObject({ family: true, available: true });
  });

  it("round trip: filters -> query string -> filters is the identity, and defaults are omitted", () => {
    const f = parseFilters({ q: "jazz", category: "culture", city: ["Sibiu", "Cluj-Napoca"], tag: "jazz", from: "2027-01-01", to: "2027-01-31", maxPrice: "20", family: "1", sort: "price_asc", page: "2" });
    const qs = filtersToSearchParams(f).toString();
    // what Next gives a page: one string, or an array when a key repeats
    const sp = new URLSearchParams(qs);
    const raw: Record<string, string | string[]> = {};
    for (const key of new Set(sp.keys())) raw[key] = sp.getAll(key).length > 1 ? sp.getAll(key) : sp.get(key)!;
    expect(parseFilters(raw)).toEqual(f);
    expect(filtersToSearchParams(parseFilters({})).toString()).toBe("");
  });

  it("page size matches the grid (a multiple of 1, 2 and 3 columns)", () => {
    expect(PAGE_SIZE % 3).toBe(0);
    expect(PAGE_SIZE % 2).toBe(0);
  });
});

describe("'this weekend' (R-34): the Fri-Sun of the ISO week containing tomorrow, never before today", () => {
  const range = (iso: string) => thisWeekend(noon(iso));
  it("is 4-6 Dec 2026 from Sunday 29 Nov through Saturday 5 Dec (the demo window)", () => {
    for (const d of ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]) expect(range(d), d).toEqual({ from: "2026-12-04", to: "2026-12-06" });
    expect(range("2026-12-05")).toEqual({ from: "2026-12-05", to: "2026-12-06" }); // Saturday: the weekend already started
  });
  it("on Sunday 6 Dec it is today only, then rolls to the next weekend on Monday", () => {
    expect(range("2026-12-06")).toEqual({ from: "2026-12-11", to: "2026-12-13" });
    expect(range("2026-12-07")).toEqual({ from: "2026-12-11", to: "2026-12-13" });
  });
  it("uses the BUCHAREST calendar day, not UTC (23:30 UTC on a Friday is already Saturday in Bucharest)", () => {
    expect(thisWeekend(new Date("2026-12-04T22:30:00Z"))).toEqual({ from: "2026-12-05", to: "2026-12-06" });
  });
});

describe("other date presets", () => {
  const now = noon("2026-11-30");
  it("today, next 7 days, this month", () => {
    expect(today(now)).toEqual({ from: "2026-11-30", to: "2026-11-30" });
    expect(nextSevenDays(now)).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(thisMonth(now)).toEqual({ from: "2026-11-30", to: "2026-11-30" });
    expect(thisMonth(noon("2026-12-10"))).toEqual({ from: "2026-12-10", to: "2026-12-31" });
    expect(thisMonth(noon("2027-02-10")).to).toBe("2027-02-28");
  });
  it("detects which preset the current range corresponds to", () => {
    expect(detectPreset(undefined, undefined, now)).toBe("any");
    expect(detectPreset("2026-12-04", "2026-12-06", now)).toBe("weekend");
    expect(detectPreset("2026-11-30", "2026-11-30", now)).toBe("today");
    expect(detectPreset("2027-01-01", "2027-01-31", now)).toBe("custom");
    expect(presetRange("any", now)).toBeNull();
  });
});

describe("event dates are displayed in Bucharest time", () => {
  const now = noon("2026-11-30");
  it("day and time", () => {
    expect(formatDay("2026-12-05T20:00:00Z", now)).toBe("Sat 5 Dec");      // 22:00 local
    expect(formatTime("2026-12-05T20:00:00Z")).toBe("22:00");
    expect(formatDay("2027-01-09T18:00:00Z", now)).toBe("Sat 9 Jan 2027"); // another year shows the year
  });
  it("summer time moves the wall clock: the same UTC hour reads one hour later after 28 March 2027", () => {
    expect(formatTime("2027-04-24T20:00:00Z")).toBe("23:00");
    expect(formatTime("2027-03-03T07:00:00Z")).toBe("09:00");
  });
  it("an overnight club night belongs to the day it starts; a festival shows its day range", () => {
    expect(formatEventWhen("2026-12-05T20:00:00Z", "2026-12-06T03:00:00Z", now)).toBe("Sat 5 Dec · 22:00");
    expect(formatEventWhen("2027-07-16T11:00:00Z", "2027-07-18T20:59:00Z", now)).toBe("Fri 16 – Sun 18 Jul 2027");
    expect(formatEventWhen("2027-03-03T07:00:00Z", "2027-03-03T16:00:00Z", noon("2027-01-01"))).toBe("Wed 3 Mar · 09:00");
  });
});

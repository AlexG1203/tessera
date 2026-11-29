import { describe, expect, it } from "vitest";
import { at, computeShiftWeeks, minusDays, weekdayOf, weekOfReferenceMonday } from "../../scripts/seed/dates";

const noon = (iso: string) => new Date(`${iso}T12:00:00+02:00`);

describe("seed calendar (R-10, R-34)", () => {
  it("shift is 0 from Sun 29 Nov through Sat 5 Dec 2026 and 1 from Sun 6 Dec (verified during planning)", () => {
    const days = ["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"];
    expect(days.map((d) => computeShiftWeeks(noon(d)))).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 1]);
  });

  it("the week of reference is the ISO week containing tomorrow", () => {
    expect(new Date(weekOfReferenceMonday(noon("2026-11-29"))).toISOString().slice(0, 10)).toBe("2026-11-30"); // Sunday -> coming Monday
    expect(new Date(weekOfReferenceMonday(noon("2026-12-02"))).toISOString().slice(0, 10)).toBe("2026-11-30");
  });

  it("builds instants from LOCAL wall time: UTC+2 in winter, UTC+3 after the 28 March 2027 change", () => {
    expect(at("2026-12-05 22:00").toISOString()).toBe("2026-12-05T20:00:00.000Z");   // Nocturne
    expect(at("2027-03-03 09:00").toISOString()).toBe("2027-03-03T07:00:00.000Z");   // Founders Summit (still winter)
    expect(at("2027-04-24 23:00").toISOString()).toBe("2027-04-24T20:00:00.000Z");   // Midnight Run (summer time)
    expect(at("2027-07-16 14:00").toISOString()).toBe("2027-07-16T11:00:00.000Z");   // Saltwave
    expect(at("2026-10-17 16:00").toISOString()).toBe("2026-10-17T13:00:00.000Z");   // Autumn Lights (summer time until 25 Oct)
  });

  it("shifting by whole weeks keeps the weekday and the wall-clock time, even across a DST change", () => {
    const base = "2027-03-20 20:00"; // Saturday, before the change
    expect(weekdayOf(base)).toBe("Sat");
    for (const n of [1, 2, 3, 4]) {
      expect(weekdayOf(base, n)).toBe("Sat");
    }
    // 4 weeks later is after 28 March: local 20:00 is now UTC+3 = 17:00Z, not 18:00Z
    expect(at(base, 0).toISOString()).toBe("2027-03-20T18:00:00.000Z");
    expect(at(base, 2).toISOString()).toBe("2027-04-03T17:00:00.000Z");
  });

  it("every weekday claimed by the blueprint catalog is correct", () => {
    const rows: Array<[string, string]> = [
      ["2026-12-05", "Sat"], ["2026-12-06", "Sun"], ["2027-01-09", "Sat"], ["2027-01-14", "Thu"], ["2027-01-22", "Fri"],
      ["2027-02-20", "Sat"], ["2027-03-03", "Wed"], ["2027-04-24", "Sat"], ["2027-05-15", "Sat"], ["2027-06-26", "Sat"],
      ["2027-07-16", "Fri"], ["2027-07-18", "Sun"], ["2027-08-06", "Fri"], ["2027-08-07", "Sat"], ["2026-10-17", "Sat"],
      ["2026-11-14", "Sat"], ["2027-03-13", "Sat"], ["2026-11-30", "Mon"],
    ];
    for (const [d, wd] of rows) expect(weekdayOf(d), d).toBe(wd);
  });

  it("minusDays keeps the wall-clock time", () => {
    expect(minusDays("2026-12-05 22:00", 56)).toBe("2026-10-10 22:00");
    expect(minusDays("2027-01-09 20:00", 21)).toBe("2026-12-19 20:00");
  });
});

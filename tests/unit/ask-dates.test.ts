import { describe, expect, it } from "vitest";
import { resolveDate, type DateIntent } from "@/lib/ask/dates";

/** ASK-U2: symbolic dates to ranges (plan 33.4). The clock is injected; nothing here reads the real time. */
const at = (iso: string) => new Date(`${iso}T12:00:00+02:00`);
const MON_30_NOV = at("2026-11-30"); // the demo's "today"
const range = (intent: DateIntent, now: Date) => {
  const r = resolveDate(intent, now);
  if (!r.ok) throw new Error(`unresolved: ${r.reason}`);
  return r.range;
};

describe("the plan's table, for today = Monday 30 Nov 2026", () => {
  it("today and tomorrow", () => {
    expect(range({ kind: "today" }, MON_30_NOV)).toEqual({ from: "2026-11-30", to: "2026-11-30" });
    expect(range({ kind: "tomorrow" }, MON_30_NOV)).toEqual({ from: "2026-12-01", to: "2026-12-01" });
  });
  it("this weekend is 4 to 6 Dec 2026 (the blueprint's example)", () => {
    expect(range({ kind: "this_weekend" }, MON_30_NOV)).toEqual({ from: "2026-12-04", to: "2026-12-06" });
  });
  it("next weekend is 11 to 13 Dec", () => {
    expect(range({ kind: "next_weekend" }, MON_30_NOV)).toEqual({ from: "2026-12-11", to: "2026-12-13" });
  });
  it("this week is 30 Nov to 6 Dec, next week 7 to 13 Dec", () => {
    expect(range({ kind: "this_week" }, MON_30_NOV)).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    expect(range({ kind: "next_week" }, MON_30_NOV)).toEqual({ from: "2026-12-07", to: "2026-12-13" });
  });
  it("this month starts today and ends on the last day; next month is the whole of December", () => {
    expect(range({ kind: "this_month" }, MON_30_NOV)).toEqual({ from: "2026-11-30", to: "2026-11-30" });
    expect(range({ kind: "next_month" }, MON_30_NOV)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
  it("January means 1 to 31 January 2027 (the next occurrence)", () => {
    expect(range({ kind: "month", month: 1 }, MON_30_NOV)).toEqual({ from: "2027-01-01", to: "2027-01-31" });
  });
  it("spring means 20 March to 20 June 2027", () => {
    expect(range({ kind: "season", season: "spring" }, MON_30_NOV)).toEqual({ from: "2027-03-20", to: "2027-06-20" });
  });
  it("no date means no range", () => {
    expect(range({ kind: "none" }, MON_30_NOV)).toBeNull();
  });
});

describe("the Sunday convention (R-34): a Sunday already refers to the coming week", () => {
  const SUN_29_NOV = at("2026-11-29");
  it("on Sunday 29 Nov, this weekend and this week are the coming ones", () => {
    expect(range({ kind: "this_weekend" }, SUN_29_NOV)).toEqual({ from: "2026-12-04", to: "2026-12-06" });
    // the coming week starts on Monday 30 Nov; Sunday the 29th itself belongs to the week that is ending
    expect(range({ kind: "this_week" }, SUN_29_NOV)).toEqual({ from: "2026-11-30", to: "2026-12-06" });
  });
  it("on Saturday 5 Dec the weekend has already started and never begins before today", () => {
    expect(range({ kind: "this_weekend" }, at("2026-12-05"))).toEqual({ from: "2026-12-05", to: "2026-12-06" });
  });
  it("on Sunday 6 Dec the weekend is today only, and next weekend is 11 to 13 Dec", () => {
    expect(range({ kind: "this_weekend" }, at("2026-12-06"))).toEqual({ from: "2026-12-11", to: "2026-12-13" });
    expect(range({ kind: "next_weekend" }, at("2026-12-06"))).toEqual({ from: "2026-12-18", to: "2026-12-20" });
  });
});

describe("months and seasons: the next occurrence that has not already finished", () => {
  it("a month that is already over rolls to next year; the current month starts today", () => {
    expect(range({ kind: "month", month: 10 }, MON_30_NOV)).toEqual({ from: "2027-10-01", to: "2027-10-31" });
    expect(range({ kind: "month", month: 11 }, MON_30_NOV)).toEqual({ from: "2026-11-30", to: "2026-11-30" });
    expect(range({ kind: "month", month: 12 }, MON_30_NOV)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
  it("an explicit year is honoured, past or future", () => {
    expect(range({ kind: "month", month: 7, year: 2027 }, MON_30_NOV)).toEqual({ from: "2027-07-01", to: "2027-07-31" });
    expect(range({ kind: "month", month: 2, year: 2028 }, MON_30_NOV)).toEqual({ from: "2028-02-01", to: "2028-02-29" }); // leap year
  });
  it("winter wraps the new year; autumn today is inside the season so it starts today", () => {
    expect(range({ kind: "season", season: "winter" }, MON_30_NOV)).toEqual({ from: "2026-12-21", to: "2027-03-19" });
    expect(range({ kind: "season", season: "autumn" }, MON_30_NOV)).toEqual({ from: "2026-11-30", to: "2026-12-20" });
  });
  it("summer 2027 and a past season rolls forward", () => {
    expect(range({ kind: "season", season: "summer" }, MON_30_NOV)).toEqual({ from: "2027-06-21", to: "2027-09-22" });
    expect(range({ kind: "season", season: "spring" }, at("2027-07-01"))).toEqual({ from: "2028-03-20", to: "2028-06-20" });
  });
  it("year rollover: asking in late December for next month is January", () => {
    expect(range({ kind: "next_month" }, at("2026-12-28"))).toEqual({ from: "2027-01-01", to: "2027-01-31" });
  });
});

describe("ranges and bad input", () => {
  it("an explicit range passes through", () => {
    expect(range({ kind: "range", from: "2027-01-05", to: "2027-01-09" }, MON_30_NOV)).toEqual({ from: "2027-01-05", to: "2027-01-09" });
  });
  it("a reversed range, a missing end, a month without a number and a range over 400 days are refused, not guessed", () => {
    expect(resolveDate({ kind: "range", from: "2027-01-09", to: "2027-01-05" }, MON_30_NOV)).toEqual({ ok: false, reason: "invalid_range" });
    expect(resolveDate({ kind: "range", from: "2027-01-09", to: null }, MON_30_NOV)).toEqual({ ok: false, reason: "missing" });
    expect(resolveDate({ kind: "month" }, MON_30_NOV)).toEqual({ ok: false, reason: "missing" });
    expect(resolveDate({ kind: "season" }, MON_30_NOV)).toEqual({ ok: false, reason: "missing" });
    expect(resolveDate({ kind: "range", from: "2026-01-01", to: "2027-12-31" }, MON_30_NOV)).toEqual({ ok: false, reason: "too_long" });
  });
});

describe("Bucharest time, not UTC, and summer time", () => {
  it("23:30 UTC on Friday 4 Dec is already Saturday 5 Dec in Bucharest, so this weekend starts on the 5th", () => {
    expect(range({ kind: "this_weekend" }, new Date("2026-12-04T22:30:00Z"))).toEqual({ from: "2026-12-05", to: "2026-12-06" });
    expect(range({ kind: "today" }, new Date("2026-12-04T22:30:00Z"))).toEqual({ from: "2026-12-05", to: "2026-12-05" });
  });
  it("across the March clock change the weekend is still Fri to Sun", () => {
    expect(range({ kind: "this_weekend" }, at("2027-03-24"))).toEqual({ from: "2027-03-26", to: "2027-03-28" });
  });
});

describe("labels are human, and a range label names both ends", () => {
  it("labels", () => {
    const m = resolveDate({ kind: "month", month: 1 }, MON_30_NOV);
    expect(m.ok && m.label).toBe("January 2027");
    const w = resolveDate({ kind: "this_weekend" }, MON_30_NOV);
    expect(w.ok && w.label).toBe("This weekend");
    const r = resolveDate({ kind: "range", from: "2027-01-05", to: "2027-01-09" }, MON_30_NOV);
    expect(r.ok && r.label).toBe("5 Jan 2027 to 9 Jan 2027");
  });
});

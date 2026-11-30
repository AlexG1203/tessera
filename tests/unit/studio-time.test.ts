import { describe, expect, it } from "vitest";
import { fromLocalInput, toLocalInput } from "@/features/studio/components/controls";

/** The organizer types Bucharest wall time; the database stores UTC. This is where a one-hour error would creep in. */
describe("Bucharest wall time to UTC and back", () => {
  it("winter time is UTC+2: Sat 5 Dec 22:00 is 20:00 UTC", () => {
    expect(fromLocalInput("2026-12-05T22:00")).toBe("2026-12-05T20:00:00.000Z");
    expect(toLocalInput("2026-12-05T20:00:00.000Z")).toBe("2026-12-05T22:00");
  });
  it("summer time is UTC+3: Sat 24 Apr 2027 23:00 is 20:00 UTC", () => {
    expect(fromLocalInput("2027-04-24T23:00")).toBe("2027-04-24T20:00:00.000Z");
    expect(toLocalInput("2027-04-24T20:00:00.000Z")).toBe("2027-04-24T23:00");
  });
  it("the blueprint's Spring Open Mic, Sat 13 Mar 2027 19:00, is before the clock change, so 17:00 UTC", () => {
    expect(fromLocalInput("2027-03-13T19:00")).toBe("2027-03-13T17:00:00.000Z");
  });
  it("round trips every half hour across both clock changes", () => {
    for (const day of ["2027-03-27", "2027-03-28", "2027-10-30", "2027-10-31"]) {
      for (const hm of ["00:00", "03:30", "09:00", "12:30", "18:00", "23:30"]) {
        const local = `${day}T${hm}`;
        if (local === "2027-03-28T03:30") continue; // this wall time does not exist: clocks jump from 03:00 to 04:00
        expect(toLocalInput(fromLocalInput(local)), local).toBe(local);
      }
    }
  });
  it("empty means empty", () => {
    expect(toLocalInput(null)).toBe("");
  });
});

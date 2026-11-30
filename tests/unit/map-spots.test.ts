import { describe, expect, it } from "vitest";
import { groupSpots, type MapEvent } from "../../src/features/discovery/components/map-spots";

const ev = (id: string, lat: number, lng: number): MapEvent => ({ id, slug: id, title: id, when: "", price: null, venue: "V", city: "C", lat, lng });

describe("map spots", () => {
  it("events in the same neighbourhood share one marker and keep their list numbers", () => {
    const spots = groupSpots([ev("a", 44.4268, 26.1025), ev("b", 46.7712, 23.6236), ev("c", 44.4300, 26.1100)]);
    expect(spots).toHaveLength(2);
    const bucharest = spots.find((s) => s.events.length === 2)!;
    expect(bucharest.events.map((x) => x.n)).toEqual([1, 3]);
  });
  it("places the marker at the average of its events and never loses an event", () => {
    const events = [ev("a", 44.42, 26.10), ev("b", 44.44, 26.12), ev("c", 45.80, 24.13)];
    const spots = groupSpots(events);
    expect(spots.flatMap((s) => s.events.map((x) => x.e.id)).sort()).toEqual(["a", "b", "c"]);
    const near = spots.find((s) => s.events.length === 2)!;
    expect(near.lat).toBeCloseTo(44.43, 5);
    expect(near.lng).toBeCloseTo(26.11, 5);
  });
  it("far-apart events stay separate and nothing is grouped for an empty list", () => {
    expect(groupSpots([ev("a", 44.4, 26.1), ev("b", 47.1, 27.6)])).toHaveLength(2);
    expect(groupSpots([])).toEqual([]);
  });
});

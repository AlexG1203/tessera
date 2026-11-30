import { describe, expect, it } from "vitest";
import { CITY_CENTRES, venueCoords } from "../../scripts/seed/geo";
import { EVENTS } from "../../scripts/seed/world";

describe("seed venue coordinates", () => {
  it("every city the seed uses has a centre, so no venue is left off the map", () => {
    for (const city of new Set(EVENTS.map((e) => e.city))) expect(CITY_CENTRES[city], city).toBeDefined();
  });
  it("coordinates are valid and stay within about 2 km of the city centre", () => {
    for (const [city, c] of Object.entries(CITY_CENTRES)) {
      for (let n = 0; n < 12; n++) {
        const p = venueCoords(city, n)!;
        expect(Math.abs(p.lat)).toBeLessThanOrEqual(90);
        expect(Math.abs(p.lng)).toBeLessThanOrEqual(180);
        expect(Math.abs(p.lat - c.lat), `${city} ${n} lat`).toBeLessThan(0.02);
        expect(Math.abs(p.lng - c.lng), `${city} ${n} lng`).toBeLessThan(0.03);
      }
    }
  });
  it("venues of the same city do not share a point, and the result is deterministic", () => {
    const pts = Array.from({ length: 6 }, (_, n) => JSON.stringify(venueCoords("Bucharest", n)));
    expect(new Set(pts).size).toBe(6);
    expect(venueCoords("Bucharest", 3)).toEqual(venueCoords("Bucharest", 3));
  });
  it("an unknown city gives no coordinates instead of a wrong one", () => {
    expect(venueCoords("Atlantis", 0)).toBeNull();
  });
});

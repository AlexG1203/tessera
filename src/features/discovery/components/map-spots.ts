export interface MapEvent { id: string; slug: string; title: string; when: string; price: string | null; venue: string; city: string; lat: number; lng: number }

/** Events whose venues are within this many degrees (about 3 km) of a spot's centre share its marker: at city zoom they are one dot, and a dot you cannot tell apart cannot be clicked. */
const RADIUS = 0.03;
export interface Spot { lat: number; lng: number; events: Array<{ n: number; e: MapEvent }> }

/**
 * Group events into spots by DISTANCE (not by a fixed grid, which would split two venues that merely straddle a cell edge). An event joins the
 * first spot whose centre is within RADIUS, else starts its own. `n` is the event's 1-based place in the list, so the number on the map is the
 * number in the list. Every event ends up in exactly one spot. Pure, and unit tested.
 */
export function groupSpots(events: MapEvent[]): Spot[] {
  const spots: Spot[] = [];
  events.forEach((e, i) => {
    const near = spots.find((s) => Math.hypot(s.lat - e.lat, (s.lng - e.lng) * Math.cos((e.lat * Math.PI) / 180)) <= RADIUS);
    const s = near ?? { lat: e.lat, lng: e.lng, events: [] };
    s.events.push({ n: i + 1, e });
    s.lat = s.events.reduce((a, x) => a + x.e.lat, 0) / s.events.length;
    s.lng = s.events.reduce((a, x) => a + x.e.lng, 0) / s.events.length;
    if (!near) spots.push(s);
  });
  return spots;
}

/**
 * Approximate city-centre coordinates for the demo venues (fictional venues, real cities). Good enough to put a marker in the right city on a
 * map; NOT an address. Each venue in the same city gets a small deterministic offset so their markers do not sit exactly on top of each other.
 */
export const CITY_CENTRES: Record<string, { lat: number; lng: number }> = {
  Bucharest: { lat: 44.4268, lng: 26.1025 },
  "Cluj-Napoca": { lat: 46.7712, lng: 23.6236 },
  Sibiu: { lat: 45.7983, lng: 24.1256 },
  Brasov: { lat: 45.6427, lng: 25.5887 },
  Timisoara: { lat: 45.7489, lng: 21.2087 },
  Iasi: { lat: 47.1585, lng: 27.6014 },
  Constanta: { lat: 44.1598, lng: 28.6348 },
  Mamaia: { lat: 44.2536, lng: 28.6226 },
};

/** The n-th venue of a city (0, 1, 2 ...) sits on a small ring around the centre: about 1 km, 6 positions, then wraps. */
export function venueCoords(city: string, n: number): { lat: number; lng: number } | null {
  const c = CITY_CENTRES[city];
  if (!c) return null;
  const angle = (n % 6) * (Math.PI / 3);
  const r = n === 0 ? 0 : 0.009;
  return { lat: Number((c.lat + r * Math.sin(angle)).toFixed(6)), lng: Number((c.lng + (r * Math.cos(angle)) / Math.cos((c.lat * Math.PI) / 180)).toFixed(6)) };
}

"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import Link from "next/link";
import { useEffect, useMemo } from "react";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import { groupSpots, type MapEvent } from "./map-spots";

export type { MapEvent } from "./map-spots";

/** A plain dot (Leaflet's default image markers break under bundlers, and a dot needs no extra request). It shows the list number, or the count when several events share it. */
const dot = (label: string) => L.divIcon({
  className: "",
  html: `<span style="display:grid;place-items:center;width:30px;height:30px;border-radius:9999px;background:#ff7ad9;color:#0a0a0c;font:700 13px system-ui;border:2px solid #0a0a0c;box-shadow:0 0 14px rgba(255,122,217,.55)">${label}</span>`,
  iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -15],
});

/**
 * Show every marker. The map is created while the page is still laying out, so its first size can be wrong, and fitting to a wrong size
 * puts the view in the wrong place. So it re-measures (invalidateSize) and re-fits whenever the box changes size, not just once.
 */
function Fit({ events }: { events: MapEvent[] }) {
  const map = useMap();
  useEffect(() => {
    if (events.length === 0) return;
    const bounds = L.latLngBounds(events.map((e) => [e.lat, e.lng] as [number, number]));
    const fit = () => { map.invalidateSize(false); map.fitBounds(bounds, { padding: [40, 40], maxZoom: 13, animate: false }); };
    fit();
    const box = map.getContainer();
    const watcher = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    watcher?.observe(box);
    return () => watcher?.disconnect();
  }, [events, map]);
  return null;
}

/**
 * The map view of the same filtered list (should-have S8). Supplementary: the list stays the primary, keyboard-friendly path, and every
 * event on the map is also in the list. A tile that fails to load leaves a grey square, never an error; markers and popups still work.
 */
export default function EventMap({ events }: { events: MapEvent[] }) {
  const spots = useMemo(() => groupSpots(events), [events]);
  const icons = useMemo(() => spots.map((s) => dot(s.events.length === 1 ? String(s.events[0]!.n) : `${s.events.length}`)), [spots]);
  return (
    <div role="region" aria-label="Map of the events in the list">
      <MapContainer center={[45.9, 25]} zoom={6} scrollWheelZoom={false} className="h-[28rem] w-full rounded-md border border-sand">
        <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" maxZoom={18} />
        <Fit events={events} />
        {spots.map((s, i) => (
          <Marker key={s.events.map((x) => x.e.id).join("|")} position={[s.lat, s.lng]} icon={icons[i]} keyboard={false}
            title={s.events.length === 1 ? `${s.events[0]!.n}. ${s.events[0]!.e.title}` : `${s.events.length} events in ${s.events[0]!.e.city}`}>
            <Popup>
              <ul className="space-y-3">
                {s.events.map(({ n, e }) => (
                  <li key={e.id}>
                    <p className="font-semibold">{n}. {e.title}</p>
                    <p>{e.when}</p>
                    <p>{e.venue}, {e.city}{e.price ? ` · from ${e.price}` : ""}</p>
                    <p><Link href={`/events/${e.slug}`} className="font-medium underline">Open event</Link></p>
                  </li>
                ))}
              </ul>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
}

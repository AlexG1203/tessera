"use client";

import dynamic from "next/dynamic";
import type { MapEvent } from "./EventMap";

/** Leaflet touches `window`, so it is loaded in the browser only. Until it arrives the reserved box keeps the page from jumping. */
const EventMap = dynamic(() => import("./EventMap"), {
  ssr: false,
  loading: () => <div className="h-[28rem] w-full animate-pulse rounded-md bg-sand" aria-hidden />,
});

export function MapView({ events }: { events: MapEvent[] }) {
  return <EventMap events={events} />;
}

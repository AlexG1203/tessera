"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Time left on a hold. It counts down from the SERVER's clock: the offset between the server's `serverNow` and this
 * device's clock is measured once, so a device with the wrong time cannot show the wrong time left. The displayed number
 * is only a courtesy; the database decides when a hold really ends.
 */
export function Countdown({ expiresAt, serverNow, onExpire, label = "Your tickets are held for", className }: {
  expiresAt: string;
  serverNow: string;
  onExpire?: () => void;
  label?: string;
  className?: string;
}) {
  const offset = useRef(0); // server time minus device time, measured once when the component mounts
  const [left, setLeft] = useState(() => Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.parse(serverNow)) / 1000)));
  const fired = useRef(false);

  useEffect(() => {
    offset.current = Date.parse(serverNow) - Date.now();
    const tick = () => {
      const secs = Math.max(0, Math.ceil((Date.parse(expiresAt) - (Date.now() + offset.current)) / 1000));
      setLeft(secs);
      if (secs === 0 && !fired.current) {
        fired.current = true;
        onExpire?.();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [expiresAt, serverNow, onExpire]);

  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");
  const low = left > 0 && left <= 60;
  return (
    <div className={cn("flex items-baseline justify-between gap-3 rounded-md border px-4 py-3", low ? "border-warning bg-surface" : "border-sand bg-surface", className)}>
      <span className="text-sm text-text-secondary">{left === 0 ? "Your hold has ended" : label}</span>
      {/* the visible clock is not announced every second; a single polite message is made at one minute and at zero */}
      <span aria-hidden className={cn("tabular text-xl font-semibold", low && "text-warning")}>{mm}:{ss}</span>
      <span role="status" className="sr-only">
        {left === 0 ? "Your hold has ended." : left === 60 ? "One minute left to pay." : ""}
      </span>
    </div>
  );
}

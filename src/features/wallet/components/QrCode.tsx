"use client";

import qrcode from "qrcode-generator";
import { useMemo } from "react";

/**
 * A QR code drawn as SVG rectangles from the module matrix (no canvas, no image URL, no innerHTML, so it satisfies a
 * strict content security policy). A four-module quiet zone, which scanners need. Error correction is level L: a 366
 * character token is a 65-module code at L but 77 at M, and denser modules are harder for a phone to read across a
 * queue. A lit screen does not get scuffed like paper, so the extra redundancy buys less than the extra size costs.
 * Colours are fixed black on white regardless of theme: a QR must keep its contrast.
 */
export function QrCode({ value, label, className }: { value: string; label: string; className?: string }) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, "L"); // type 0 = pick the smallest version that fits
    qr.addData(value, "Byte");
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++) {
      let c = 0;
      while (c < n) {
        if (!qr.isDark(r, c)) { c++; continue; }
        const start = c;
        while (c < n && qr.isDark(r, c)) c++;
        d += `M${start + 4} ${r + 4}h${c - start}v1h-${c - start}z`; // one run of dark modules per path segment
      }
    }
    return { size: n + 8, path: d };
  }, [value]);

  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className={className}>
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}

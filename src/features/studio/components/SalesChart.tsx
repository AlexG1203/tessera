"use client";

import { useState } from "react";
import { formatEuro } from "@/lib/domain/pricing";
import { cn } from "@/lib/utils";

export interface WeekBucket { week_start: string; revenue_cents: number; tickets: number }
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const label = (iso: string) => { const [, m, d] = iso.split("-").map(Number); return `${d} ${MON[m! - 1]}`; };

/**
 * Eight weekly buckets as bars, with a toggle between revenue and tickets. Drawn as plain SVG (eight numbers do not need a
 * charting library), with the same data in a real table for screen readers. It never draws a forecast: the only reference
 * line is the plain linear pace on the Pace card.
 */
export function SalesChart({ weeks }: { weeks: WeekBucket[] }) {
  const [metric, setMetric] = useState<"revenue" | "tickets">("revenue");
  const val = (w: WeekBucket) => (metric === "revenue" ? w.revenue_cents : w.tickets);
  const fmt = (n: number) => (metric === "revenue" ? formatEuro(n) : n.toLocaleString("en"));
  const max = Math.max(1, ...weeks.map(val));
  const W = 560, H = 190, padL = 8, padB = 28, padT = 14, bw = (W - padL * 2) / weeks.length;
  const empty = weeks.every((w) => val(w) === 0);

  return (
    <section aria-labelledby="sales-h" className="min-w-0 rounded-md border border-studio-border bg-studio-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="sales-h" className="text-base font-semibold">Sales, last 8 weeks</h2>
        <div role="group" aria-label="Chart metric" className="flex rounded-sm border border-studio-border">
          {(["revenue", "tickets"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)}
              className={cn("min-h-9 px-3 text-sm font-medium first:rounded-l-sm last:rounded-r-sm", metric === m ? "bg-ink text-paper" : "hover:bg-studio-bg")}>
              {m === "revenue" ? "Revenue" : "Tickets"}
            </button>
          ))}
        </div>
      </div>
      <div tabIndex={0} role="region" aria-label="Sales chart, scrollable" className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lapis mt-3 overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="min-w-[420px] w-full" role="img" aria-label={`Weekly ${metric} for the last eight weeks. A table with the same numbers follows.`}>
          {[0.5, 1].map((f) => <line key={f} x1={padL} x2={W - padL} y1={padT + (H - padT - padB) * (1 - f)} y2={padT + (H - padT - padB) * (1 - f)} stroke="#e3e5e8" strokeDasharray="3 4" />)}
          {weeks.map((w, i) => {
            const h = ((H - padT - padB) * val(w)) / max;
            const x = padL + i * bw + bw * 0.18;
            return (
              <g key={w.week_start}>
                <rect x={x} y={H - padB - h} width={bw * 0.64} height={Math.max(h, val(w) > 0 ? 2 : 0)} rx={2} fill={i === weeks.length - 1 ? "#c23b1f" : "#14110f"} />
                <text x={x + bw * 0.32} y={H - padB - h - 4} textAnchor="middle" fontSize="10" fill="#5b544c">{val(w) > 0 ? fmt(val(w)) : ""}</text>
                <text x={x + bw * 0.32} y={H - 10} textAnchor="middle" fontSize="10" fill="#5b544c">{label(w.week_start)}</text>
              </g>
            );
          })}
          <line x1={padL} x2={W - padL} y1={H - padB} y2={H - padB} stroke="#14110f" />
        </svg>
      </div>
      {empty ? <p className="mt-2 text-sm text-text-secondary">No sales in these weeks yet.</p> : null}
      <table className="sr-only">
        <caption>Weekly {metric}, last 8 weeks</caption>
        <thead><tr><th scope="col">Week starting</th><th scope="col">Revenue</th><th scope="col">Tickets</th></tr></thead>
        <tbody>{weeks.map((w) => <tr key={w.week_start}><th scope="row">{label(w.week_start)}</th><td>{formatEuro(w.revenue_cents)}</td><td>{w.tickets}</td></tr>)}</tbody>
      </table>
    </section>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

/** The five demo sentences from the blueprint double as suggestions, so a first-time visitor sees what is possible. */
export const ASK_EXAMPLES = [
  "electronic in Bucharest this weekend under 40 euros",
  "something cultural in Cluj or Sibiu in January under 20 euros",
  "tech conference in Bucharest or Timisoara",
  "running event in Brasov this spring",
  "jazz in Constanta",
];

/**
 * Natural-language search entry. It only navigates to /ask?q=...; interpretation happens on the server, and the result
 * page shows exactly what was understood (chips) so nothing is hidden.
 */
export function AskBar({ size = "full", defaultValue = "", autoFocus = false }: { size?: "full" | "compact"; defaultValue?: string; autoFocus?: boolean }) {
  const router = useRouter();
  const id = useId();
  const [value, setValue] = useState(defaultValue);
  const full = size === "full";
  return (
    <form
      role="search"
      aria-label="Ask Tessera"
      onSubmit={(e) => { e.preventDefault(); const q = value.trim(); if (q) router.push(`/ask?q=${encodeURIComponent(q)}`); }}
      className="flex flex-col gap-3"
    >
      <label htmlFor={id} className={full ? "text-sm font-medium" : "sr-only"}>Ask Tessera</label>
      <div className="flex gap-2">
        <input
          id={id} type="search" value={value} onChange={(e) => setValue(e.target.value)} maxLength={200} autoFocus={autoFocus}
          placeholder="e.g. jazz in Sibiu this month" autoComplete="off" enterKeyHint="search"
          className="min-h-12 min-w-0 flex-1 rounded-sm border border-ink bg-white px-4 text-base"
        />
        <button type="submit" disabled={!value.trim()} className="min-h-12 shrink-0 rounded-sm bg-terracotta px-5 font-medium text-on-primary hover:brightness-95 disabled:cursor-not-allowed disabled:bg-sand disabled:text-text-secondary">Ask</button>
      </div>
      {full ? (
        <ul className="flex flex-wrap gap-2" aria-label="Example questions">
          {ASK_EXAMPLES.slice(0, 3).map((ex) => (
            <li key={ex}>
              <button type="button" onClick={() => { setValue(ex); router.push(`/ask?q=${encodeURIComponent(ex)}`); }} className="min-h-11 rounded-sm border border-sand bg-white px-3 text-left text-sm hover:bg-sand">{ex}</button>
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}

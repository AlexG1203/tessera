"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";

const base = "min-h-10 w-full rounded-sm border bg-surface px-3 text-sm text-ink disabled:bg-studio-bg disabled:text-text-secondary";

interface Common { label: string; error?: string; hint?: string; disabled?: boolean }

export function TextField({ label, error, hint, value, onChange, onBlur, disabled, maxLength, placeholder }: Common & { value: string; onChange: (v: string) => void; onBlur?: () => void; maxLength?: number; placeholder?: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} disabled={disabled} maxLength={maxLength} placeholder={placeholder}
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} className={cn(base, error ? "border-danger" : "border-studio-border")} />
      {hint && !error ? <p id={`${id}-h`} className="text-xs text-text-secondary">{hint}</p> : null}
      {error ? <p id={`${id}-e`} className="text-xs font-medium text-danger">{error}</p> : null}
    </div>
  );
}

export function TextArea({ label, error, hint, value, onChange, onBlur, disabled, rows = 6 }: Common & { value: string; onChange: (v: string) => void; onBlur?: () => void; rows?: number }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <textarea id={id} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} disabled={disabled}
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} className={cn(base, "py-2", error ? "border-danger" : "border-studio-border")} />
      {hint && !error ? <p id={`${id}-h`} className="text-xs text-text-secondary">{hint}</p> : null}
      {error ? <p id={`${id}-e`} className="text-xs font-medium text-danger">{error}</p> : null}
    </div>
  );
}

export function NumberField({ label, error, hint, value, onChange, onBlur, disabled, min, max, step }: Common & { value: number | null; onChange: (v: number | null) => void; onBlur?: () => void; min?: number; max?: number; step?: number }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <input id={id} type="number" inputMode="decimal" value={value ?? ""} min={min} max={max} step={step} disabled={disabled} onBlur={onBlur}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} className={cn(base, error ? "border-danger" : "border-studio-border")} />
      {hint && !error ? <p id={`${id}-h`} className="text-xs text-text-secondary">{hint}</p> : null}
      {error ? <p id={`${id}-e`} className="text-xs font-medium text-danger">{error}</p> : null}
    </div>
  );
}

export function SelectField({ label, error, value, onChange, disabled, options, placeholder }: Common & { value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }>; placeholder?: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : undefined}
        className={cn(base, error ? "border-danger" : "border-studio-border")}>
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {error ? <p id={`${id}-e`} className="text-xs font-medium text-danger">{error}</p> : null}
    </div>
  );
}

/** A date and time in the organizer's local (Bucharest) time. Stored as UTC; shown and entered as Bucharest wall time. */
export function DateTimeField({ label, error, hint, value, onChange, onBlur, disabled }: Common & { value: string | null; onChange: (v: string | null) => void; onBlur?: () => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      <input id={id} type="datetime-local" value={toLocalInput(value)} disabled={disabled} onBlur={onBlur}
        onChange={(e) => onChange(e.target.value ? fromLocalInput(e.target.value) : null)}
        aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined} className={cn(base, error ? "border-danger" : "border-studio-border")} />
      {hint && !error ? <p id={`${id}-h`} className="text-xs text-text-secondary">{hint}</p> : null}
      {error ? <p id={`${id}-e`} className="text-xs font-medium text-danger">{error}</p> : null}
    </div>
  );
}

const TZ = "Europe/Bucharest";
/** UTC ISO to "YYYY-MM-DDTHH:mm" in Bucharest. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const p = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  return p.replace(" ", "T");
}
/** "YYYY-MM-DDTHH:mm" read as Bucharest wall time, to a UTC ISO string (handles summer time by trying both offsets). */
export function fromLocalInput(local: string): string {
  const [d, t] = local.split("T");
  const [y, m, day] = d!.split("-").map(Number);
  const [hh, mm] = t!.split(":").map(Number);
  const guess = Date.UTC(y!, m! - 1, day!, hh!, mm!);
  for (const offsetH of [3, 2]) {
    const cand = guess - offsetH * 3_600_000;
    if (toLocalInput(new Date(cand).toISOString()) === local) return new Date(cand).toISOString();
  }
  return new Date(guess - 2 * 3_600_000).toISOString();
}

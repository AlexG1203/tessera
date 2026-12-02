import { cn } from "@/lib/utils";

/** Visible label for anything simulated (blueprint principle 8): mock payments, rules mode, short hold, door window off. */
export function DemoChip({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-pill border border-warning bg-surface px-2 py-0.5 text-xs font-semibold text-warning",
        className,
      )}
    >
      {children}
    </span>
  );
}

import { formatEuro } from "@/lib/domain/pricing";
import { cn } from "@/lib/utils";

/** All money in the UI goes through this component: integer cents in, "€29.52" out. */
export function Money({ cents, className }: { cents: number; className?: string }) {
  return <span className={cn("tabular", className)}>{formatEuro(cents)}</span>;
}

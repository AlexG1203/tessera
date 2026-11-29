import { cn } from "@/lib/utils";

/** Wordmark "tessera" in lowercase with the "e" drawn as a small square tile (blueprint §9). */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("font-display inline-flex items-baseline text-2xl font-medium tracking-tight", className)} aria-label="Tessera">
      <span aria-hidden>t</span>
      <span aria-hidden>e</span>
      <span aria-hidden>ss</span>
      <span
        aria-hidden
        className="mx-px inline-block size-[0.62em] translate-y-[0.02em] rounded-[2px] bg-terracotta"
        title="e"
      />
      <span aria-hidden>ra</span>
    </span>
  );
}

/** The tile alone: app icon. */
export function LogoTile({ className }: { className?: string }) {
  return <span aria-hidden className={cn("inline-block size-6 rounded-[4px] bg-terracotta", className)} />;
}

import { cn } from "@/lib/utils";

/**
 * Wordmark "tessera" in lowercase with the second "e" drawn as a small square tile (blueprint section 9).
 * The drawn glyphs are decorative; one visually hidden word carries the accessible name, which is EXACTLY the visible
 * word, so voice-control users can say what they see (WCAG 2.5.3 Label in Name).
 */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("font-display inline-flex items-baseline text-2xl font-medium tracking-tight", className)}>
      <span className="sr-only">tessera</span>
      <span aria-hidden className="inline-flex items-baseline">
        <span>t</span>
        <span>e</span>
        <span>ss</span>
        <span className="mx-px inline-block size-[0.62em] translate-y-[0.02em] rounded-[2px] bg-terracotta" />
        <span>ra</span>
      </span>
    </span>
  );
}

/** The tile alone: app icon. */
export function LogoTile({ className }: { className?: string }) {
  return <span aria-hidden className={cn("inline-block size-6 rounded-[4px] bg-terracotta", className)} />;
}

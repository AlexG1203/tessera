import Image from "next/image";
import { coverFor } from "@/lib/domain/cover-fallback";
import { cn } from "@/lib/utils";

/**
 * Event cover. A real image when one exists; otherwise a deterministic, network-free cover built from the title
 * (a warm color field, a large initial and a mosaic that echoes the logo). Decorative: the title is always next to it.
 */
export function CoverImage({ title, src, className, sizes = "(min-width: 1024px) 380px, (min-width: 768px) 50vw, 100vw", priority = false }: {
  title: string;
  src?: string | null;
  className?: string;
  sizes?: string;
  priority?: boolean;
}) {
  if (src) {
    return (
      <div className={cn("relative overflow-hidden bg-sand", className)}>
        <Image src={src} alt="" fill sizes={sizes} priority={priority} className="object-cover" />
      </div>
    );
  }
  const c = coverFor(title);
  // 12 mosaic tiles on a 4x3 grid; each is shown or hidden and tinted from the title's seed, so no two covers match
  const tiles = c.seed.map((s, i) => ({ i, on: s > 0.38 && !(Math.floor(i / 4) === 2 && i % 4 < 2), accent: s > 0.78, x: (i % 4) * 25, y: Math.floor(i / 4) * 33.3333 }));
  return (
    <div aria-hidden className={cn("relative overflow-hidden", className)} style={{ background: c.background, color: c.ink }}>
      <svg viewBox="0 0 100 75" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
        {tiles.map((t) =>
          t.on ? <rect key={t.i} x={t.x + 3} y={t.y + 3} width={19} height={27.3} rx={2} fill={t.accent ? c.accent : c.ink} opacity={t.accent ? 0.95 : 0.1} /> : null,
        )}
        <filter id={`grain-${c.initial}`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.35 0" />
        </filter>
        <rect width="100" height="75" filter={`url(#grain-${c.initial})`} opacity="0.35" />
      </svg>
      <span className="font-display absolute bottom-2 left-4 select-none text-7xl font-medium leading-none opacity-90 sm:text-8xl">{c.initial}</span>
    </div>
  );
}

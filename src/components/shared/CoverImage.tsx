import Image from "next/image";
import { coverFor, hashString } from "@/lib/domain/cover-fallback";
import { cn } from "@/lib/utils";

/**
 * Event cover. A real image when one exists; otherwise a deterministic, network-free cover built from the title
 * (a night-coloured field with a neon glow, a large initial and a mosaic that echoes the logo). Decorative: the title is always next to it.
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
  // SVG ids are global to the page: two events whose titles share an initial must not share a gradient, so the id comes from the whole title
  const uid = hashString(title.trim().toLowerCase()).toString(36);
  // 12 mosaic tiles on a 4x3 grid; each is shown or hidden and tinted from the title's seed, so no two covers match
  const tiles = c.seed.map((s, i) => ({ i, on: s > 0.38 && !(Math.floor(i / 4) === 2 && i % 4 < 2), accent: s > 0.62, x: (i % 4) * 25, y: Math.floor(i / 4) * 33.3333 }));
  return (
    <div aria-hidden className={cn("relative overflow-hidden", className)} style={{ background: c.background, color: c.ink }}>
      <svg viewBox="0 0 100 75" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
        <defs>
          {/* a soft pool of the accent colour, like stage light on a dark field, placed from the title so no two covers glow in the same spot */}
          <radialGradient id={`glow-${uid}`} cx={`${20 + c.seed[0]! * 60}%`} cy={`${15 + c.seed[1]! * 45}%`} r="70%">
            <stop offset="0" stopColor={c.accent} stopOpacity="0.55" />
            <stop offset="1" stopColor={c.accent} stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`fade-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0.55" stopColor="#0a0a0c" stopOpacity="0" />
            <stop offset="1" stopColor="#0a0a0c" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        <rect width="100" height="75" fill={`url(#glow-${uid})`} />
        {tiles.map((t) =>
          t.on ? <rect key={t.i} x={t.x + 3} y={t.y + 3} width={19} height={27.3} rx={2} fill={t.accent ? c.accent : c.ink} opacity={t.accent ? 0.9 : 0.14} /> : null,
        )}
        <filter id={`grain-${uid}`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch" />
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.35 0" />
        </filter>
        <rect width="100" height="75" filter={`url(#grain-${uid})`} opacity="0.35" />
        <rect width="100" height="75" fill={`url(#fade-${uid})`} />
      </svg>
      <span className="font-display absolute bottom-2 left-4 select-none text-7xl font-medium leading-none opacity-90 sm:text-8xl">{c.initial}</span>
    </div>
  );
}

import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * NOTE: `FEATURE_MAP=true` adds the map tile host to img-src. `headers()` is fixed when the app is BUILT, so this one flag must be set for
 * the build as well as for the server (every other FEATURE_* flag is read at run time).
 *
 * Content Security Policy. Strict where it can be: nothing loads from anywhere but this site, no plugins, no framing, forms post only
 * to us. ONE deliberate loosening: `script-src` allows 'unsafe-inline'. A per-request nonce would be stricter, but Next can only add
 * a nonce to a DYNAMICALLY rendered page, and this app relies on Partial Prerendering (a static shell with streamed content) for its
 * speed. Next's hydration inline scripts need either a nonce or 'unsafe-inline'. Recorded in the README under "Known limits".
 * Stripe's hosts are listed so a Stripe-mode deployment works without a second change; in mock mode nothing is ever loaded from them.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://js.stripe.com`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob:${process.env.FEATURE_MAP === "true" ? " https://tile.openstreetmap.org" : ""}`,
  "font-src 'self'",
  "connect-src 'self' https://api.stripe.com",
  "frame-src https://js.stripe.com https://hooks.stripe.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // camera stays allowed for this site: the Door scans tickets with it. A blanket camera=() would silently break scanning.
  { key: "Permissions-Policy", value: 'camera=(self), microphone=(), geolocation=(), payment=(self "https://js.stripe.com")' },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
];

const nextConfig: NextConfig = {
  // A second copy of the app (for example a dev server next to the one you are using) needs its own build folder: Next locks `.next`.
  // Only a plain folder name inside the project is accepted, so this cannot point anywhere else. Unset, nothing changes.
  ...(/^\.next-[a-z0-9-]{1,24}$/.test(process.env.NEXT_DIST_DIR ?? "") ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // The probe's own tsconfig: Next rewrites the one it is given to list its build folder, and that must never land in the real tsconfig.json.
  ...(process.env.NEXT_DIST_DIR === ".next-devprobe" ? { typescript: { tsconfigPath: "tsconfig.devprobe.json" } } : {}),
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false, // do not announce the framework
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async rewrites() {
    // The conventional location for a published key set; the handler lives under /api like every other route.
    return [{ source: "/.well-known/jwks.json", destination: "/api/jwks" }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

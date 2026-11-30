import { z } from "zod";

export const CATEGORIES = ["festival", "concert", "club", "conference", "sports", "culture"] as const;
export type Category = (typeof CATEGORIES)[number];
export const SORTS = ["soonest", "popular", "price_asc", "newest"] as const;
export type Sort = (typeof SORTS)[number];

/**
 * Control characters (U+0000 to U+001F, U+007F) never belong in a filter. A NUL byte in particular makes Postgres throw,
 * which used to crash part of the page. Built from escape sequences so the file itself contains no control bytes.
 */
const CONTROL = new RegExp("[\\u0000-\\u001f\\u007f]", "g");
const clean = (s: string) => s.replace(CONTROL, "").trim();

/** Accept a single value or a repeated/comma-separated list from the URL, and drop blanks. */
const list = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => (v === undefined ? [] : (Array.isArray(v) ? v : v.split(",")).map(clean).filter(Boolean)))
  .pipe(z.array(z.string().max(60)).max(12));

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => !Number.isNaN(Date.parse(s + "T00:00:00Z")), "invalid date");

const flag = z
  .union([z.string(), z.boolean()])
  .optional()
  .transform((v) => v === true || v === "1" || v === "true");

/**
 * Explore filters as they appear in the URL. The URL is the single source of truth, so every filter combination is
 * shareable and survives reload and the back button. Invalid values are DROPPED, never errored: a hand-edited URL must not
 * produce an error page.
 */
export const eventsQuerySchema = z.object({
  q: z.string().transform(clean).pipe(z.string().max(80)).optional().catch(undefined),
  category: list.catch([]),
  city: list.catch([]),
  tag: list.catch([]),
  from: isoDate.optional().catch(undefined),
  to: isoDate.optional().catch(undefined),
  maxPrice: z.coerce.number().min(0).max(1000).optional().catch(undefined),
  family: flag.catch(false),
  available: flag.catch(false),
  sort: z.enum(SORTS).optional().catch(undefined),
  page: z.coerce.number().int().min(1).max(200).optional().catch(undefined),
});

export interface EventFilters {
  q?: string;
  categories: Category[];
  cities: string[];
  tags: string[];
  from?: string;
  to?: string;
  maxPriceCents?: number;
  family: boolean;
  available: boolean;
  sort: Sort;
  page: number;
}

export const PAGE_SIZE = 12;

export function parseFilters(raw: Record<string, string | string[] | undefined>): EventFilters {
  const p = eventsQuerySchema.parse(raw);
  let { from, to } = p;
  if (from && to && from > to) [from, to] = [to, from]; // a reversed range means the same days
  return {
    q: p.q || undefined,
    categories: p.category.filter((c): c is Category => (CATEGORIES as readonly string[]).includes(c)),
    cities: p.city,
    tags: p.tag.map((t) => t.toLowerCase()),
    from,
    to,
    maxPriceCents: p.maxPrice === undefined ? undefined : Math.round(p.maxPrice * 100),
    family: p.family,
    available: p.available,
    sort: p.sort ?? "soonest",
    page: p.page ?? 1,
  };
}

/** The inverse: filters to a query string, omitting defaults, so URLs stay short and canonical. */
export function filtersToSearchParams(f: Partial<EventFilters>): URLSearchParams {
  const u = new URLSearchParams();
  if (f.q) u.set("q", f.q);
  for (const c of f.categories ?? []) u.append("category", c);
  for (const c of f.cities ?? []) u.append("city", c);
  for (const t of f.tags ?? []) u.append("tag", t);
  if (f.from) u.set("from", f.from);
  if (f.to) u.set("to", f.to);
  if (f.maxPriceCents !== undefined) u.set("maxPrice", String(f.maxPriceCents / 100));
  if (f.family) u.set("family", "1");
  if (f.available) u.set("available", "1");
  if (f.sort && f.sort !== "soonest") u.set("sort", f.sort);
  if (f.page && f.page > 1) u.set("page", String(f.page));
  return u;
}

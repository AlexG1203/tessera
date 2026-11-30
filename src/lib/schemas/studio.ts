import { z } from "zod";
import { CATEGORY_VALUES } from "@/lib/ask/types";

const iso = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Enter a valid date and time.");
const nullableIso = iso.nullable();
const trimmed = (max: number) => z.string().trim().max(max);

export const eventCreateSchema = z.strictObject({ organization_id: z.string().uuid() });

/**
 * Fields an organizer may change on an event. Every field is optional (autosave sends only what changed). `version` is the
 * version the editor last saw: a PATCH against an older one is refused (optimistic concurrency, no silent overwrite).
 */
export const eventPatchSchema = z.strictObject({
  version: z.number().int().min(1),
  confirm_date_change: z.boolean().optional(),
  title: trimmed(120).min(3, "Use at least 3 characters.").optional(),
  summary: trimmed(240).nullable().optional(),
  description: z.string().max(20_000).nullable().optional(),
  category: z.enum(CATEGORY_VALUES).nullable().optional(),
  tags: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase words and dashes.").max(30)).max(12).optional(),
  age_min: z.number().int().min(0).max(99).nullable().optional(),
  venue_id: z.string().uuid().nullable().optional(),
  starts_at: nullableIso.optional(),
  ends_at: nullableIso.optional(),
  doors_at: nullableIso.optional(),
  sales_start_at: nullableIso.optional(),
  sales_end_at: nullableIso.optional(),
  capacity: z.number().int().min(1).max(200_000).nullable().optional(),
  max_tickets_per_order: z.number().int().min(1).max(20).optional(),
  refund_policy: z.enum(["none", "until_7_days_before", "until_start"]).optional(),
  faq: z.array(z.strictObject({ q: trimmed(200).min(1), a: trimmed(1000).min(1) })).max(8).optional(),
});

export const tierSchema = z.strictObject({
  name: trimmed(60).min(2, "Use at least 2 characters."),
  description: trimmed(300).nullable().optional(),
  price_cents: z.number().int().min(100, "The minimum price is 1.00.").max(1_000_000),
  quantity_total: z.number().int().min(1, "Offer at least 1 ticket.").max(200_000),
  per_order_max: z.number().int().min(1).max(20).optional(),
  sale_start_at: nullableIso.optional(),
  sale_end_at: nullableIso.optional(),
  sort: z.number().int().min(0).max(99).optional(),
});
export const tierPatchSchema = tierSchema.partial();

export const venueCreateSchema = z.strictObject({
  organization_id: z.string().uuid(),
  name: trimmed(120).min(2),
  city: trimmed(80).min(2),
  address: trimmed(200).nullable().optional(),
  capacity: z.number().int().min(1).max(200_000),
});

export const performerSetSchema = z.strictObject({
  performers: z.array(z.strictObject({
    name: trimmed(80).min(1),
    kind: z.enum(["artist", "speaker", "team", "other"]),
    role: trimmed(60).nullable().optional(),
    slot_start: nullableIso.optional(),
    headliner: z.boolean().optional(),
  })).max(20),
});

export const publishSchema = z.strictObject({ version: z.number().int().min(1) });
export const activeSchema = z.strictObject({ active: z.boolean() });

/** A promo code (should-have S1). `used_count` is never accepted: only a successful payment moves it. */
export const promoCodeSchema = z.strictObject({
  code: trimmed(30).min(3, "Use at least 3 characters.").regex(/^[A-Za-z0-9_-]+$/, "Use letters, numbers, dashes and underscores."),
  kind: z.enum(["percent", "amount"]),
  value: z.number().int().min(1, "Enter a discount."),
  max_uses: z.number().int().min(1).max(1_000_000).nullable().optional(),
  valid_from: nullableIso.optional(),
  valid_to: nullableIso.optional(),
}).refine((p) => p.kind !== "percent" || p.value <= 100, { path: ["value"], message: "A percentage cannot be more than 100." })
  .refine((p) => !p.valid_from || !p.valid_to || Date.parse(p.valid_from) < Date.parse(p.valid_to), { path: ["valid_to"], message: "The end must be after the start." });
export const promoActiveSchema = z.strictObject({ active: z.boolean() });

/** Cancelling an event (should-have S5). `confirm: true` is a literal so a forgotten field or a stray click in a script cannot cancel anything. */
export const cancelEventSchema = z.strictObject({ version: z.number().int().min(1), confirm: z.literal(true) });

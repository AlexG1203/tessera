import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { tierPatchSchema } from "@/lib/schemas/studio";
import { uuidParam } from "@/lib/schemas/holds";
import { failed, userDb } from "@/lib/studio/db";

/** PATCH: edit a ticket type. Price is locked once tickets were ordered; quantity cannot go below sold + held (both in the guard). */
export const PATCH = handler({
  auth: "user",
  body: tierPatchSchema,
  rateLimit: { name: "studio-write", limit: { max: 120, perSeconds: 60 } },
  run: async ({ body, params }) => {
    const ev = uuidParam.safeParse(params.id), tier = uuidParam.safeParse(params.tierId);
    if (!ev.success || !tier.success) throw new ApiError("not_found", 404);
    if (Object.keys(body).length === 0) throw new ApiError("invalid_request", 400, "Nothing to change.");
    const db = await userDb();
    const { data, error } = await db.from("ticket_types").update(body).eq("id", tier.data).eq("event_id", ev.data).select("id, name, price_cents, quantity_total").maybeSingle();
    if (error) {
      if (error.code === "42501") throw new ApiError("forbidden", 403, "You do not have access to this.");
      failed(error);
    }
    if (!data) throw new ApiError("not_found", 404);
    return data;
  },
});

/** DELETE: only a tier nothing has touched. A tier with orders or holds must be deactivated instead (guard: tier_in_use). */
export const DELETE = handler({
  auth: "user",
  rateLimit: { name: "studio-write", limit: { max: 60, perSeconds: 60 } },
  run: async ({ params }) => {
    const ev = uuidParam.safeParse(params.id), tier = uuidParam.safeParse(params.tierId);
    if (!ev.success || !tier.success) throw new ApiError("not_found", 404);
    const db = await userDb();
    const { data, error } = await db.from("ticket_types").delete().eq("id", tier.data).eq("event_id", ev.data).select("id");
    if (error) { if (error.code === "42501") throw new ApiError("forbidden", 403, "You do not have access to this."); failed(error); }
    if (!data?.length) throw new ApiError("not_found", 404);
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
  },
});

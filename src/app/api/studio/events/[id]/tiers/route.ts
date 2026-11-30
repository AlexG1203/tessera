import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { tierSchema } from "@/lib/schemas/studio";
import { uuidParam } from "@/lib/schemas/holds";
import { failed, userDb } from "@/lib/studio/db";

/** POST /api/studio/events/:id/tiers: add a ticket type. The guard trigger enforces the capacity rule, even for this client. */
export const POST = handler({
  auth: "user",
  body: tierSchema,
  rateLimit: { name: "studio-write", limit: { max: 120, perSeconds: 60 } },
  status: 201,
  run: async ({ body, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const db = await userDb();
    const { data: ev } = await db.from("events").select("id").eq("id", id.data).maybeSingle();
    if (!ev) throw new ApiError("not_found", 404);
    const { data, error } = await db.from("ticket_types").insert({ event_id: id.data, ...body }).select("id, name, price_cents, quantity_total, per_order_max, sort").single();
    if (error) {
      if (error.code === "23505") throw new ApiError("conflict", 409, "A ticket type with that name already exists.");
      if (error.code === "42501") throw new ApiError("forbidden", 403, "You do not have access to this.");
      failed(error);
    }
    return data;
  },
});

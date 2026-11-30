import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { venueCreateSchema } from "@/lib/schemas/studio";
import { failed, userDb } from "@/lib/studio/db";

/** POST /api/studio/venues: add a venue owned by the organization (owner or manager, enforced by RLS). */
export const POST = handler({
  auth: "user",
  body: venueCreateSchema,
  rateLimit: { name: "studio-write", limit: { max: 30, perSeconds: 60 } },
  status: 201,
  run: async ({ body }) => {
    const db = await userDb();
    const { data, error } = await db.from("venues").insert({ organization_id: body.organization_id, name: body.name, city: body.city, address: body.address ?? null, capacity: body.capacity }).select("id, name, city, capacity").single();
    if (error) { if (error.code === "42501") throw new ApiError("forbidden", 403, "You do not have access to this."); failed(error); }
    return data;
  },
});

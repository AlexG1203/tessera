import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { getMemberships } from "@/lib/auth/session";
import { eventCreateSchema } from "@/lib/schemas/studio";
import { failed, slugify, userDb } from "@/lib/studio/db";

/**
 * POST /api/studio/events: create a draft for an organization the caller can write to. Creating the draft first gives every
 * later autosave an id and a version (there is no "unsaved new event"). Runs on the caller's own session, so RLS decides.
 */
export const POST = handler({
  auth: "user",
  body: eventCreateSchema,
  rateLimit: { name: "studio-write", limit: { max: 60, perSeconds: 60 } },
  status: 201,
  run: async ({ user, body }) => {
    const m = (await getMemberships(user!.id)).orgs.find((o) => o.organization_id === body.organization_id);
    if (!m) throw new ApiError("not_found", 404);
    if (m.role === "viewer") throw new ApiError("forbidden", 403, "You do not have access to this.");
    const db = await userDb();
    // a unique slug: the title is still the placeholder, so a short random suffix keeps it unique and stable
    const slug = `${slugify("Untitled event")}-${crypto.randomUUID().slice(0, 8)}`;
    const { data, error } = await db.from("events").insert({ organization_id: body.organization_id, slug, title: "Untitled event" }).select("id, slug, version, status").single();
    if (error) failed(error);
    return data;
  },
});

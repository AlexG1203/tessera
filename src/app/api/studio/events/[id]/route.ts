import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { eventPatchSchema } from "@/lib/schemas/studio";
import { uuidParam } from "@/lib/schemas/holds";
import { getMemberships } from "@/lib/auth/session";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { failed, userDb } from "@/lib/studio/db";

/**
 * PATCH /api/studio/events/:id: autosave. Carries the version the editor last saw; the UPDATE only matches that version, so
 * a second editor who saved first makes this return 409 version_conflict with the current version (never a silent overwrite).
 * Runs on the caller's session: a viewer or another organization's member updates 0 rows and gets a 404.
 */
export const PATCH = handler({
  auth: "user",
  body: eventPatchSchema,
  rateLimit: { name: "studio-write", limit: { max: 120, perSeconds: 60 } },
  run: async ({ user, body, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    // Role first: a viewer is told "forbidden" and learns nothing about versions; another organization sees a plain 404.
    const { data: owner } = await createAdminSupabase().from("events").select("organization_id").eq("id", id.data).maybeSingle();
    const m = owner ? (await getMemberships(user!.id)).orgs.find((o) => o.organization_id === owner.organization_id) : undefined;
    if (!m) throw new ApiError("not_found", 404);
    if (m.role === "viewer") throw new ApiError("forbidden", 403, "You do not have access to this.");
    const { version, confirm_date_change, ...fields } = body;
    if (Object.keys(fields).length === 0) throw new ApiError("invalid_request", 400, "Nothing to change.");
    const db = await userDb();

    const { data: current } = await db.from("events").select("id, version").eq("id", id.data).maybeSingle();
    if (!current) throw new ApiError("not_found", 404); // not visible to this user: another organization's, or missing
    if (current.version !== version) throw new ApiError("version_conflict", 409, "Someone else changed this. Review the update.", undefined, { current_version: current.version });

    const { data, error } = await db.rpc("studio_update_event", { p_event: id.data, p_version: version, p_fields: fields, p_confirm_dates: confirm_date_change === true });
    if (error) {
      if (error.message === "version_conflict") throw new ApiError("version_conflict", 409, "Someone else changed this. Review the update.", undefined, { current_version: Number(error.details ?? current.version) });
      failed(error);
    }
    return data;
  },
});

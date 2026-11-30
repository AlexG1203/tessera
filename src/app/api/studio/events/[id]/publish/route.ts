import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { json } from "@/lib/api/respond";
import { publishSchema } from "@/lib/schemas/studio";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * POST /api/studio/events/:id/publish. The SQL function checks the role (owner or manager), the version, and every blocker;
 * 422 returns the full checklist so the wizard can point at each fix. Idempotent.
 */
export const POST = handler({
  auth: "user",
  body: publishSchema,
  rateLimit: { name: "studio-write", limit: { max: 30, perSeconds: 60 } },
  run: async ({ user, body, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("publish_event", { p_actor: user!.id, p_event: id.data, p_expected_version: body.version });
    if (error) {
      if (error.message === "version_conflict") throw new ApiError("version_conflict", 409, "Someone else changed this. Review the update.", undefined, { current_version: Number(error.details) });
      throw fromPgError(error);
    }
    const r = data as { ok: boolean; blockers?: unknown[]; event?: unknown };
    return r.ok ? r : json({ error: { code: "not_publishable", message: "Fix the items below to publish.", blockers: r.blockers } }, { status: 422 });
  },
});

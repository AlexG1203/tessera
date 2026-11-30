import { crewHoldSeconds } from "@/lib/config/env";
import { handler } from "@/lib/api/handler";
import { fromPgError } from "@/lib/api/errors";
import { requireIdempotencyKey } from "@/lib/api/idempotency";
import { planCreateSchema } from "@/lib/schemas/plans";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * POST /api/plans: create a Crew Plan (2 to 6 seats of ONE tier, one shared hold). The hold length is the Crew duration, or the
 * short DEMO_HOLD_SECONDS when set (never in production). The same Idempotency-Key always returns the same plan.
 */
export const POST = handler({
  auth: "user",
  body: planCreateSchema,
  rateLimit: { name: "plans", limit: { max: 10, perSeconds: 60 } },
  status: 201,
  run: async ({ req, user, body }) => {
    const key = requireIdempotencyKey(req.headers);
    const { data, error } = await createAdminSupabase().rpc("create_crew_plan", {
      p_host: user!.id, p_event: body.event_id, p_tier: body.ticket_type_id, p_seats: body.seats, p_name: body.name ?? "", p_idem: key, p_ttl_seconds: crewHoldSeconds(),
    });
    if (error) throw fromPgError(error);
    return { ...(data as Record<string, unknown>), server_now: new Date().toISOString() };
  },
});

import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * GET /api/orders/:id: the page's poll target. Applies lazy expiry, then returns the order, its latest payment, its
 * tickets (once paid), the latest refund and `ui_state`, the single word the page switches on. Owner only; anyone else
 * gets the same 404 as a missing order (no existence leak).
 */
export const GET = handler({
  auth: "user",
  rateLimit: { name: "order-read", limit: { max: 120, perSeconds: 60 } },
  run: async ({ user, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("order_not_found", 404);
    const { data, error } = await createAdminSupabase().rpc("get_order_view", { p_user: user!.id, p_order: id.data });
    if (error) throw fromPgError(error);
    const view = data as { ui_state: string };
    return { ...view, retry_after_ms: view.ui_state === "confirming" ? 2000 : null };
  },
});

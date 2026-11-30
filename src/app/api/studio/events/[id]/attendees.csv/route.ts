import { z } from "zod";
import { handler } from "@/lib/api/handler";
import { ApiError, fromPgError } from "@/lib/api/errors";
import { toCsv } from "@/lib/domain/csv";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { getMemberships } from "@/lib/auth/session";

const query = z.object({ q: z.string().trim().max(80).optional(), status: z.enum(["valid", "used", "refunded", "cancelled"]).optional() });
type Row = { code: string; attendee: string; email: string | null; tier: string; ticket_status: string; order_short: string; order_status: string; ordered_at: string; checked_in_at: string | null; issued_at: string; ticket_id: string };

/**
 * GET /api/studio/events/:id/attendees.csv: owners and managers only (viewers can read the list but not take the data away).
 * The export is written to the audit log BEFORE any data leaves, with who, which event, how many rows and which filter.
 */
export const GET = handler({
  auth: "user",
  query,
  rateLimit: { name: "studio-export", limit: { max: 10, perSeconds: 60 } },
  run: async ({ user, query: q, params }) => {
    const id = uuidParam.safeParse(params.id);
    if (!id.success) throw new ApiError("not_found", 404);
    const admin = createAdminSupabase();
    const { data: ev } = await admin.from("events").select("organization_id, title").eq("id", id.data).maybeSingle();
    if (!ev) throw new ApiError("not_found", 404);
    const m = (await getMemberships(user!.id)).orgs.find((o) => o.organization_id === ev.organization_id);
    if (!m) throw new ApiError("not_found", 404);
    if (m.role === "viewer") throw new ApiError("forbidden", 403, "Only owners and managers can export.");

    const rows: Row[] = [];
    let after: { at: string; id: string } | null = null;
    for (let page = 0; page < 200; page++) { // 200 x 200 = 40,000 tickets at most
      const res: { data: { rows: Row[] } | null; error: { code?: string; message?: string } | null } = await admin.rpc("studio_attendees", { p_user: user!.id, p_event: id.data, p_q: q.q ?? null, p_status: q.status ?? null, p_limit: 200, p_after_issued: after?.at ?? null, p_after_id: after?.id ?? null });
      if (res.error || !res.data) throw fromPgError(res.error ?? {});
      const batch: Row[] = res.data.rows;
      rows.push(...batch);
      if (batch.length < 200) break;
      const last: Row = batch[batch.length - 1]!;
      after = { at: last.issued_at, id: last.ticket_id };
    }
    await admin.rpc("audit", { p_actor: user!.id, p_action: "export.attendees", p_entity: "event", p_entity_id: id.data, p_meta: { rows: rows.length, filter: { q: q.q ?? null, status: q.status ?? null } } });

    const csv = toCsv(
      ["Ticket code", "Attendee", "Buyer email", "Ticket type", "Ticket status", "Order", "Order status", "Ordered at", "Checked in at"],
      rows.map((r) => [r.code, r.attendee, r.email, r.tier, r.ticket_status, r.order_short, r.order_status, r.ordered_at, r.checked_in_at]),
    );
    const name = ev.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "attendees";
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}-attendees.csv"`, "cache-control": "no-store" } });
  },
});

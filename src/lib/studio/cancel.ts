import "server-only";
import { fromPgError } from "@/lib/api/errors";
import { createAdminSupabase } from "@/lib/supabase/admin";

export interface CancelPreview { status: string; version: number; orders: number; tickets: number; used: number; refund_cents: number; holds: number }
export interface RefundProgress { total: number; sent: number; waiting: number; needs_manual: number; refunded_cents: number; total_cents: number }

/** What cancelling this event would do, as numbers. The SQL function re-checks that the user belongs to the organization. */
export async function getCancelPreview(userId: string, eventId: string): Promise<CancelPreview> {
  const { data, error } = await createAdminSupabase().rpc("cancel_preview", { p_user: userId, p_event: eventId });
  if (error) throw fromPgError(error);
  return data as CancelPreview;
}

/** How far the refunds of a cancelled event have got (counted in the database, never from a list of ids). */
export async function getRefundProgress(userId: string, eventId: string): Promise<RefundProgress> {
  const { data, error } = await createAdminSupabase().rpc("cancel_refund_progress", { p_user: userId, p_event: eventId });
  if (error) throw fromPgError(error);
  return data as RefundProgress;
}

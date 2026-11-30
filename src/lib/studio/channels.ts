import "server-only";
import { fromPgError } from "@/lib/api/errors";
import { createAdminSupabase } from "@/lib/supabase/admin";

export interface ChannelRow { source: string; orders: number; revenue_cents: number }

/** Orders and revenue by referral channel for one event ('direct' when an order has none). The SQL function re-checks membership. */
export async function getChannelSplit(userId: string, eventId: string): Promise<ChannelRow[]> {
  const { data, error } = await createAdminSupabase().rpc("studio_channel_split", { p_user: userId, p_event: eventId });
  if (error) throw fromPgError(error);
  return (data ?? []) as ChannelRow[];
}

import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Service-role client. Bypasses RLS. Server only: webhooks, cron, token minting and the
 * SECURITY DEFINER SQL functions. ESLint forbids importing this from client code.
 */
let instance: SupabaseClient | undefined;

export function createAdminSupabase(): SupabaseClient {
  if (instance) return instance;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase admin client is not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).");
  instance = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return instance;
}

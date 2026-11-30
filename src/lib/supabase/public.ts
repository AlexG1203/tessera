import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Anonymous, cookie-free client for PUBLIC reads (discovery, event pages, availability). It carries no session, so it
 * can be used where reading cookies would force a page to render per request, and it is subject to the same RLS as any
 * visitor. The service-role key is never needed for public data.
 */
let instance: SupabaseClient | undefined;

export function createPublicSupabase(): SupabaseClient {
  if (instance) return instance;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Supabase public client is not configured.");
  instance = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return instance;
}

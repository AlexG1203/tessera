import { createBrowserClient } from "@supabase/ssr";

/**
 * Browser client (publishable/anon key only). Used for the re-authentication dialog and
 * Storage signed uploads. It is never used for application data reads or writes: those go
 * through route handlers / server components so that RLS and handler checks both apply.
 */
export function createBrowserSupabase() {
  return createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
}

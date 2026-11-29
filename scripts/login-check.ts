// Dev check: sign in every demo identity through the real Supabase Auth API and report what the user can see.
import { createClient } from "@supabase/supabase-js";
import { PEOPLE } from "./seed/world";

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
  for (const p of PEOPLE) {
    const sb = createClient(url, key, { auth: { persistSession: false } });
    const { data, error } = await sb.auth.signInWithPassword({ email: p.email, password: process.env.SEED_DEMO_PASSWORD ?? "Demo!2026" });
    if (error) { console.log(p.key.padEnd(7), "LOGIN FAILED:", error.message); continue; }
    const me = await sb.from("profiles").select("display_name,is_platform_admin").single();
    const orgs = await sb.from("organization_members").select("role").eq("user_id", data.user.id);
    const staff = await sb.from("event_staff").select("role").eq("user_id", data.user.id);
    const drafts = await sb.from("events").select("id", { count: "exact", head: true });
    console.log(p.key.padEnd(7), "ok", JSON.stringify({ name: me.data?.display_name, admin: me.data?.is_platform_admin, org: orgs.data?.map((o) => o.role), door: staff.data?.map((s) => s.role), eventsVisible: drafts.count }));
  }
  const bad = createClient(url, key, { auth: { persistSession: false } });
  const r = await bad.auth.signInWithPassword({ email: "maya@demo.tessera.test", password: "wrong-password" });
  console.log("wrong password ->", r.error ? "rejected (" + r.error.message + ")" : "ACCEPTED (BUG)");
  const admin = createClient(url, key, { auth: { persistSession: false } });
  const a = await admin.auth.signInWithPassword({ email: "ioana@eps.demo.test", password: "Demo!2026" });
  console.log("admin with the demo password ->", a.error ? "rejected (good: password is random)" : "ACCEPTED (BUG)");
}
main();

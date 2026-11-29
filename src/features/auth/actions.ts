"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { defaultLimiter, LIMITS } from "@/lib/api/rate-limit";
import { getEnv } from "@/lib/config/env";
import { getMemberships } from "@/lib/auth/session";
import { resolveDestination } from "@/lib/auth/redirect";
import { createServerSupabase } from "@/lib/supabase/server";
import { loginSchema, registerSchema, type FormState } from "@/lib/schemas/auth";

/**
 * The only server actions in the app (decision R-20): cookies are set on the server, and everything else goes through
 * route handlers. An attendee is created by registration; organizations and door assignments are seeded, never
 * chosen at sign-up (decision R-02), so there is no role field here.
 */
function fieldsOf(err: import("zod").ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of err.issues) out[String(i.path[0] ?? "_")] ??= i.message;
  return out;
}

async function throttled(): Promise<boolean> {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  // The limit comes from validated config (default 10 per minute); the production guard caps it at 20.
  return defaultLimiter.take(`login:${ip}`, { max: getEnv().LOGIN_RATE_LIMIT_PER_MINUTE, perSeconds: LIMITS.login.perSeconds }) > 0;
}

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = Object.fromEntries(formData) as Record<string, string>;
  const parsed = loginSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, fields: fieldsOf(parsed.error), values: { email: raw.email } };
  if (await throttled()) return { ok: false, message: "Too many attempts. Wait a minute and try again.", values: { email: parsed.data.email } };

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.signInWithPassword({ email: parsed.data.email, password: parsed.data.password });
  if (error || !data.user) {
    // One message for every failure: no hint about whether the email exists.
    return { ok: false, message: "Email or password is incorrect.", values: { email: parsed.data.email } };
  }
  redirect(resolveDestination(await getMemberships(data.user.id), parsed.data.next));
}

export async function registerAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = Object.fromEntries(formData) as Record<string, string>;
  const parsed = registerSchema.safeParse(raw);
  const values = { email: raw.email, display_name: raw.display_name };
  if (!parsed.success) return { ok: false, fields: fieldsOf(parsed.error), values };
  if (await throttled()) return { ok: false, message: "Too many attempts. Wait a minute and try again.", values };

  const supabase = await createServerSupabase();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: { data: { display_name: parsed.data.display_name } },
  });
  if (error) {
    // Do not reveal whether an email is already registered.
    return { ok: false, message: "We could not create that account. Check your details, or sign in if you already have one.", values };
  }
  if (!data.session) {
    return { ok: false, message: "Check your email to confirm your account, then sign in.", values };
  }
  redirect(resolveDestination({ orgs: [], staff: [] }, parsed.data.next));
}

export async function logoutAction(): Promise<void> {
  const supabase = await createServerSupabase();
  await supabase.auth.signOut();
  redirect("/");
}

"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import type { FormState } from "@/lib/schemas/auth";
import { loginAction, registerAction } from "@/server/auth-actions";

const initial: FormState = { ok: false };

/** Shared by /login and /register. Errors are shown inline per field and as a summary the screen reader announces. */
export function AuthForm({ mode, next }: { mode: "login" | "register"; next?: string }) {
  const [state, action, pending] = useActionState(mode === "login" ? loginAction : registerAction, initial);
  const summary = useRef<HTMLDivElement>(null);
  const hasError = !!state.message || !!state.fields;

  // Move focus to the error summary after a failed submit, so keyboard and screen-reader users land on it.
  useEffect(() => {
    if (hasError) summary.current?.focus();
  }, [hasError, state]);

  const f = state.fields ?? {};
  const isLogin = mode === "login";

  return (
    <form action={action} noValidate className="flex flex-col gap-5" aria-busy={pending}>
      {next ? <input type="hidden" name="next" value={next} /> : null}

      <div ref={summary} tabIndex={-1} role="alert" aria-live="assertive" className="outline-none">
        {hasError ? (
          <div className="rounded-sm border border-danger bg-surface p-3 text-sm text-danger">
            <p className="font-semibold">{state.message ?? "Check the fields below."}</p>
            {Object.values(f).length > 1 ? (
              <ul className="mt-1 list-disc pl-5">
                {Object.entries(f).map(([k, v]) => (
                  <li key={k}>{v}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      {!isLogin ? (
        <Field name="display_name" label="Your name" autoComplete="name" defaultValue={state.values?.display_name} error={f.display_name} required />
      ) : null}
      <Field name="email" label="Email" type="email" inputMode="email" autoComplete="email" defaultValue={state.values?.email} error={f.email} required />
      <Field
        name="password"
        label="Password"
        type="password"
        autoComplete={isLogin ? "current-password" : "new-password"}
        hint={isLogin ? undefined : "At least 8 characters."}
        error={f.password}
        required
      />

      <Button type="submit" disabled={pending} className="w-full">
        {pending ? (isLogin ? "Signing in…" : "Creating account…") : isLogin ? "Sign in" : "Create account"}
      </Button>

      <p className="text-center text-sm text-text-secondary">
        {isLogin ? "New to Tessera? " : "Already have an account? "}
        <Link className="font-medium text-lapis underline-offset-4 hover:underline" href={`${isLogin ? "/register" : "/login"}${next ? `?next=${encodeURIComponent(next)}` : ""}`}>
          {isLogin ? "Create an account" : "Sign in"}
        </Link>
      </p>
    </form>
  );
}

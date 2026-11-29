import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DemoAccounts } from "@/components/shared/DemoAccounts";
import { AuthForm } from "@/features/auth/components/AuthForm";
import { getMemberships, getSessionUser } from "@/lib/auth/session";
import { resolveDestination } from "@/lib/auth/redirect";
import { safeNext } from "@/lib/auth/safe-next";

export const metadata: Metadata = { title: "Sign in" };

/** Everything that depends on the request (the `next` parameter, the session) lives here, inside <Suspense>. */
async function LoginBody({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const sp = await searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : undefined) ?? undefined;

  // Already signed in: go where the account belongs instead of showing the form.
  const user = await getSessionUser();
  if (user) redirect(resolveDestination(await getMemberships(user.id), next));

  const showDemo = process.env.APP_ENV !== "production";
  return (
    <>
      <div className="mt-8">
        <AuthForm mode="login" next={next} />
      </div>
      {showDemo ? (
        <div className="mt-8">
          <DemoAccounts password={process.env.SEED_DEMO_PASSWORD ?? "Demo!2026"} />
        </div>
      ) : null}
    </>
  );
}

export default function LoginPage(props: PageProps<"/login">) {
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-12">
      <h1 className="text-3xl">Sign in</h1>
      <p className="mt-2 text-text-secondary">Welcome back. Pick up where you left off.</p>
      <Suspense fallback={<div className="mt-8 h-72 animate-pulse rounded-md bg-sand/60" aria-hidden />}>
        <LoginBody searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

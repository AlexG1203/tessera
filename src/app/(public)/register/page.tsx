import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AuthForm } from "@/features/auth/components/AuthForm";
import { getMemberships, getSessionUser } from "@/lib/auth/session";
import { resolveDestination } from "@/lib/auth/redirect";
import { safeNext } from "@/lib/auth/safe-next";

export const metadata: Metadata = { title: "Create account" };

async function RegisterBody({ searchParams }: { searchParams: PageProps<"/register">["searchParams"] }) {
  const sp = await searchParams;
  const next = safeNext(typeof sp.next === "string" ? sp.next : undefined) ?? undefined;
  const user = await getSessionUser();
  if (user) redirect(resolveDestination(await getMemberships(user.id), next));
  return (
    <div className="mt-8">
      <AuthForm mode="register" next={next} />
    </div>
  );
}

export default function RegisterPage(props: PageProps<"/register">) {
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-12">
      <h1 className="text-3xl">Create your account</h1>
      <p className="mt-2 text-text-secondary">
        Buy tickets alone or with friends, and keep them in your wallet. Organizer access is granted by an organization, not chosen here.
      </p>
      <Suspense fallback={<div className="mt-8 h-80 animate-pulse rounded-md bg-sand/60" aria-hidden />}>
        <RegisterBody searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

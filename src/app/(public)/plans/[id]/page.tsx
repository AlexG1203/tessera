import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { PlanView, type PlanData } from "@/features/crew/components/PlanView";
import { getSessionUser } from "@/lib/auth/session";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Crew plan", robots: { index: false } };

async function Body({ params }: PageProps<"/plans/[id]">) {
  await connection();
  const { id } = await params;
  const parsed = uuidParam.safeParse(id);
  if (!parsed.success) notFound();
  const user = await getSessionUser().catch(() => null);
  // The plan's id in the link is the capability: anyone with it may look. What they see is public fields only.
  const { data, error } = await createAdminSupabase().rpc("get_plan_view", { p_plan: parsed.data, p_viewer: user?.id ?? null });
  if (error) {
    if (error.message === "not_found") notFound();
    throw new Error("plan view failed");
  }
  return <PlanView initial={data as PlanData} signedIn={Boolean(user)} />;
}

export default function PlanPage(props: PageProps<"/plans/[id]">) {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6">
      <Suspense fallback={<div className="h-64 animate-pulse rounded-md bg-sand" aria-hidden />}>
        <Body {...props} />
      </Suspense>
    </main>
  );
}

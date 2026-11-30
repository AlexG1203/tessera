import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { DoorConsole } from "@/features/door/components/DoorConsole";
import { getEnv } from "@/lib/config/env";
import { getMemberships, getSessionUser } from "@/lib/auth/session";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Door", robots: { index: false } };

async function Body({ params }: PageProps<"/door/[eventId]">) {
  await connection();
  const { eventId } = await params;
  const id = uuidParam.safeParse(eventId);
  if (!id.success) notFound();
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/door/${eventId}`)}`);
  // Staff of THIS event only. Anyone else, including staff of another event, sees the same not-found as a missing page.
  const staff = (await getMemberships(user.id)).staff.find((s) => s.event_id === id.data);
  if (!staff) notFound();

  const admin = createAdminSupabase();
  const [{ data: ev }, occ] = await Promise.all([
    admin.from("events").select("title").eq("id", id.data).maybeSingle(),
    admin.rpc("door_occupancy", { p_staff: user.id, p_event: id.data }),
  ]);
  if (!ev || occ.error) notFound();
  const o = occ.data as { entered: number; capacity: number | null };
  return <DoorConsole eventId={id.data} eventTitle={ev.title} role={staff.role} initial={{ entered: Number(o.entered), capacity: o.capacity }} demoOpen={getEnv().DEMO_DOOR_ALWAYS_OPEN} />;
}

export default function DoorPage(props: PageProps<"/door/[eventId]">) {
  return (
    <Suspense fallback={<div className="mx-auto min-h-dvh max-w-md animate-pulse bg-sand" aria-hidden />}>
      <Body {...props} />
    </Suspense>
  );
}

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { OrderStatus, type OrderView } from "@/features/checkout/components/OrderStatus";
import { getSessionUser } from "@/lib/auth/session";
import { uuidParam } from "@/lib/schemas/holds";
import { createAdminSupabase } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Your order", robots: { index: false } };

async function OrderBody({ params }: PageProps<"/account/orders/[id]">) {
  await connection();
  const { id } = await params;
  const parsed = uuidParam.safeParse(id);
  if (!parsed.success) notFound();
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/account/orders/${id}`)}`);

  // Same function the polling endpoint uses: owner only, lazy expiry applied, one `ui_state`.
  const { data, error } = await createAdminSupabase().rpc("get_order_view", { p_user: user.id, p_order: parsed.data });
  if (error) {
    if (error.message === "order_not_found") notFound(); // someone else's order reads exactly like a missing one
    throw new Error("order view failed");
  }
  return <OrderStatus initial={data as OrderView} />;
}

export default function OrderPage(props: PageProps<"/account/orders/[id]">) {
  return (
    <main className="mx-auto w-full max-w-[1100px] flex-1 px-4 py-10 sm:px-6">
      <Suspense fallback={<div className="h-64 animate-pulse rounded-md bg-sand" aria-hidden />}>
        <OrderBody {...props} />
      </Suspense>
    </main>
  );
}

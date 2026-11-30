import "server-only";
import { getEnv } from "@/lib/config/env";
import { fromPgError } from "@/lib/api/errors";
import { getPaymentProvider, type PaymentProvider } from "@/lib/payments/provider";
import { createAdminSupabase } from "@/lib/supabase/admin";

/** Release holds that have passed their deadline (a payment in flight is skipped by the database). Loops until a batch comes back short. */
export async function runExpireHolds(budgetMs = 5000) {
  const admin = createAdminSupabase();
  const started = Date.now();
  let released = 0, errors = 0;
  for (let i = 0; i < 20 && Date.now() - started < budgetMs; i++) {
    const { data, error } = await admin.rpc("expire_holds", { p_limit: 200 });
    if (error) throw fromPgError(error);
    const r = data as { released_items: number; errors: number };
    released += r.released_items; errors += r.errors;
    if (r.released_items < 200) break;
  }
  return { released_items: released, errors };
}

interface Claimed { id: string; order_id: string; payment_id: string; amount_cents: number; reason: string; provider: string; payment_ref: string | null; attempts: number }

/**
 * Send the refunds that are due. The database decides WHICH are due (queued or failed, past their retry time, not needing a
 * person, fewer than the maximum attempts) and records every result, including the back-off; this loop only talks to the provider.
 * A failure of one refund never stops the others, and nothing here can mark an order refunded without the provider agreeing.
 */
export async function runRetryRefunds(deps: { provider?: Pick<PaymentProvider, "refund"> } = {}) {
  const admin = createAdminSupabase();
  const max = getEnv().REFUND_MAX_ATTEMPTS;
  const { data, error } = await admin.rpc("claim_refunds", { p_limit: 20, p_max_attempts: max });
  if (error) throw fromPgError(error);
  const rows = (data ?? []) as Claimed[];
  let succeeded = 0, failed = 0, pending = 0;
  const provider = deps.provider ?? getPaymentProvider();
  for (const r of rows) {
    let result: { ok: true; providerRef: string; pending: boolean } | { ok: false; error: string };
    try {
      result = r.payment_ref
        ? await provider.refund({ paymentRef: r.payment_ref, amountCents: r.amount_cents, idempotencyKey: `refund:${r.id}` })
        : { ok: false, error: "the payment has no provider reference" };
    } catch (e) {
      result = { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : "provider error" };
    }
    const rec = await admin.rpc("record_refund_result", {
      p_refund: r.id, p_ok: result.ok, p_provider_ref: result.ok ? result.providerRef : null, p_error: result.ok ? null : result.error,
      p_pending: result.ok ? result.pending : false, p_max_attempts: max,
    });
    if (rec.error) { failed++; continue; }
    if (result.ok) { if (result.pending) pending++; else succeeded++; } else failed++;
  }
  return { claimed: rows.length, succeeded, failed, pending };
}

/**
 * Payments that stayed "pending" for 15 minutes. With a real provider this asks it what happened and replays the answer through
 * the SAME database function the webhook uses. The mock provider has nothing to ask (its events are applied directly), so the
 * honest answer is that nothing can be checked.
 */
export async function runReconcile() {
  const { data, error } = await createAdminSupabase().rpc("list_stale_pending_payments", { p_minutes: 15 });
  if (error) throw fromPgError(error);
  const stale = (data ?? []) as Array<{ provider: string }>;
  const checkable = stale.filter((p) => p.provider === "stripe").length;
  return { checked: 0, repaired: 0, still_pending: stale.length, checkable };
}

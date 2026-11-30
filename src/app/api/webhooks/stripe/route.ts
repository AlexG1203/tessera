import Stripe from "stripe";
import { NextRequest } from "next/server";
import { getEnv } from "@/lib/config/env";
import { json, newRequestId } from "@/lib/api/respond";
import { normalizeStripeEvent } from "@/lib/payments/events";
import { createAdminSupabase } from "@/lib/supabase/admin";

/**
 * POST /api/webhooks/stripe. The ONLY way a card payment becomes real. Order of work, and why:
 *   1. read the RAW body (a parsed-and-reserialised body would not match the signature);
 *   2. verify the signature BEFORE touching the database: a forged event causes no query and no side effect (400);
 *   3. hand the verified event to apply_payment_event(), which is one atomic, idempotent database transaction;
 *   4. answer 200 for anything handled, duplicate or deliberately ignored, and 500 when the database asks for a retry
 *      (for example the payment row is not visible yet) so the provider sends it again.
 * It never logs a body, a card, an email or a secret; only the event id, type and outcome.
 */
export async function POST(req: NextRequest): Promise<Response> {
  const requestId = newRequestId(null);
  const env = getEnv();
  const secret = env.STRIPE_WEBHOOK_SECRET;
  const signature = req.headers.get("stripe-signature");
  if (!secret || !signature) return json({ error: { code: "bad_signature", message: "Missing signature." }, request_id: requestId }, { status: 400 });

  const raw = await req.text();
  let event: Stripe.Event;
  try {
    // constructEvent only needs the secret: no API key, no network
    event = Stripe.webhooks.constructEvent(raw, signature, secret);
  } catch {
    console.warn(JSON.stringify({ request_id: requestId, route: "/api/webhooks/stripe", result: "bad_signature" }));
    return json({ error: { code: "bad_signature", message: "The signature did not match." }, request_id: requestId }, { status: 400 });
  }

  const n = normalizeStripeEvent({ id: event.id, type: event.type, data: { object: event.data.object as unknown as Record<string, unknown> } });
  if ("ignored" in n) {
    console.log(JSON.stringify({ request_id: requestId, event: event.id, type: event.type, result: "ignored" }));
    return json({ ok: true, result: "ignored" });
  }

  try {
    const { data, error } = await createAdminSupabase().rpc("apply_payment_event", {
      p_provider: n.provider, p_event_id: n.eventId, p_type: n.type, p_ref: n.ref || null, p_payment_id: n.paymentId,
      p_amount: n.amountCents, p_failure: n.failure, p_summary: n.summary,
    });
    if (error) throw new Error(error.code ?? "db_error");
    const status = (data as { status?: string }).status ?? "unknown";
    console.log(JSON.stringify({ request_id: requestId, event: event.id, type: event.type, result: status }));
    // 'retry' means the database could not process it yet (leaving it unprocessed): ask the provider to deliver it again
    if (status === "retry") return json({ ok: false, result: "retry" }, { status: 500 });
    return json({ ok: true, result: status });
  } catch (e) {
    console.error(JSON.stringify({ level: "error", request_id: requestId, event: event.id, type: event.type, cause: e instanceof Error ? e.message.slice(0, 120) : "unknown" }));
    return json({ ok: false, result: "error" }, { status: 500 }); // the transaction rolled back: the provider will retry
  }
}

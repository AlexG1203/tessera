import { after } from "next/server";
import { getEnv } from "@/lib/config/env";
import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import { json } from "@/lib/api/respond";
import { normalizeCard, TEST_CARDS } from "@/lib/payments/test-cards";
import { mockPaySchema } from "@/lib/schemas/orders";
import { createAdminSupabase } from "@/lib/supabase/admin";


const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * POST /api/mock/pay: stands in for the card network while PAYMENT_PROVIDER=mock. It answers 202 at once and, a moment
 * later, sends the SAME events Stripe would (processing, then succeeded or failed) through the SAME database function
 * the real webhook uses, so the order page genuinely sits in "confirming" and polls. It does not shortcut any rule.
 * Unreachable (404) unless the mock provider is on, and never in production.
 */
export const POST = handler({
  auth: "user",
  body: mockPaySchema,
  rateLimit: { name: "mock-pay", limit: { max: 20, perSeconds: 60 } },
  run: async ({ user, body }) => {
    const env = getEnv();
    if (env.PAYMENT_PROVIDER !== "mock" || env.APP_ENV === "production") throw new ApiError("not_found", 404);

    const card = body.card ? normalizeCard(body.card) : undefined;
    const byCard = card ? TEST_CARDS[card] : undefined;
    if (!body.outcome && !byCard) throw new ApiError("invalid_request", 400, "That test card number is not recognised.", { card: "Use 4242 4242 4242 4242 to succeed." });
    const outcome = body.outcome ?? byCard!.outcome;
    const failure = outcome === "fail" ? (byCard?.failure ?? "card_declined") : undefined;

    const admin = createAdminSupabase();
    // The payment must be the caller's, and the browser must have called begin-payment first (the real contract).
    const { data: pay, error } = await admin
      .from("payments")
      .select("id, status, amount_cents, order_id, orders!inner(user_id, status)")
      .eq("id", body.payment_id)
      .maybeSingle();
    const order = pay ? (Array.isArray(pay.orders) ? pay.orders[0] : pay.orders) : null;
    if (error || !pay || !order || order.user_id !== user!.id) throw new ApiError("order_not_found", 404);
    if (pay.status !== "processing") throw new ApiError("payment_not_started", 409, "Start the payment before confirming it.");

    const paymentId = pay.id as string;
    const amount = pay.amount_cents as number;
    const delay = env.MOCK_DELAY_MS;
    after(async () => {
      try {
        await sleep(delay);
        const apply = (type: string, extra: { amount?: number; failure?: string }) =>
          admin.rpc("apply_payment_event", {
            p_provider: "mock",
            p_event_id: `mock_evt_${crypto.randomUUID()}`,
            p_type: type,
            p_ref: null,
            p_payment_id: paymentId,
            p_amount: extra.amount ?? null,
            p_failure: extra.failure ?? null,
            p_summary: { source: "mock" },
          });
        await apply("payment_processing", {});
        const res = outcome === "success" ? await apply("payment_succeeded", { amount }) : await apply("payment_failed", { failure });
        if (res.error) console.error(JSON.stringify({ level: "error", route: "/api/mock/pay", code: res.error.code ?? "unknown" }));
      } catch (e) {
        console.error(JSON.stringify({ level: "error", route: "/api/mock/pay", cause: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
      }
    });

    return json({ status: "processing" }, { status: 202 });
  },
});

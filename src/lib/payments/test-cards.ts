/**
 * The mock provider's test cards (the same numbers Stripe documents). One list, used by the server (to decide the outcome)
 * AND by the browser (to refuse an unknown number BEFORE a payment is started, because starting one protects the held
 * tickets for ten minutes and a typo must not lock them).
 */
export const TEST_CARDS: Record<string, { outcome: "success" | "fail"; failure?: string; label: string }> = {
  "4242424242424242": { outcome: "success", label: "Succeeds" },
  "4000000000000002": { outcome: "fail", failure: "card_declined", label: "Declined" },
  "4000000000009995": { outcome: "fail", failure: "insufficient_funds", label: "Insufficient funds" },
};

export const normalizeCard = (s: string) => s.replace(/[\s-]/g, "");

export function groupCard(s: string): string {
  return normalizeCard(s).replace(/\D/g, "").slice(0, 19).replace(/(.{4})/g, "$1 ").trim();
}

export function cardProblem(s: string): string | null {
  const n = normalizeCard(s);
  if (!n) return "Enter a card number.";
  if (!/^\d+$/.test(n)) return "Card numbers only contain digits.";
  if (!TEST_CARDS[n]) return "This prototype only accepts the test cards listed below.";
  return null;
}

export const FAILURE_COPY: Record<string, string> = {
  card_declined: "Your card was declined. Try another card.",
  insufficient_funds: "Your card has insufficient funds. Try another card.",
  hold_expired: "Your hold expired before payment finished.",
  hold_released_by_user: "This checkout was cancelled.",
  canceled: "The payment was cancelled.",
  superseded: "A newer payment attempt replaced this one.",
};

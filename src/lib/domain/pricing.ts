/**
 * Pricing (blueprint §10 rule 7, decision R-19). All amounts are integer cents.
 * Fee = 4% of face value (rounded half up) + 40 cents, per ticket, shown inside the all-in price.
 * The SQL function fee_cents() implements the same formula; tests compare them over a large range.
 */
export const FEE_PERCENT = 4;
export const FEE_FIXED_CENTS = 40;

export function feeCents(priceCents: number): number {
  if (!Number.isInteger(priceCents) || priceCents < 0) throw new RangeError("priceCents must be a non-negative integer");
  return Math.floor((priceCents * FEE_PERCENT + 50) / 100) + FEE_FIXED_CENTS;
}

export function allInCents(priceCents: number): number {
  return priceCents + feeCents(priceCents);
}

export interface LineTotals {
  subtotal: number;
  fees: number;
  discount: number;
  total: number;
}

export function lineTotals(unitPriceCents: number, quantity: number, discountCents = 0): LineTotals {
  if (!Number.isInteger(quantity) || quantity < 1) throw new RangeError("quantity must be a positive integer");
  const subtotal = unitPriceCents * quantity;
  const fees = feeCents(unitPriceCents) * quantity;
  return { subtotal, fees, discount: discountCents, total: subtotal + fees - discountCents };
}

/** "€29.52". Intl is avoided for the symbol so server and client always agree. */
export function formatEuro(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = (abs % 100).toString().padStart(2, "0");
  return `${sign}€${whole}.${frac}`;
}

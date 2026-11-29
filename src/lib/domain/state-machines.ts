/**
 * State machines (blueprint §10 rules 3 to 5, decisions R-03, R-04). This table is mirrored in SQL by
 * `allowed_transitions()` and enforced there by triggers; tests/integration/state-machines.test.ts compares them.
 */
export type Machine = "order" | "payment" | "ticket" | "hold_item" | "seat" | "plan" | "refund";

export const STATUSES: Record<Machine, readonly string[]> = {
  order: ["pending", "paid", "failed", "expired", "refund_required", "refunded", "partially_refunded", "cancelled"],
  payment: ["requires_payment", "processing", "succeeded", "failed", "refunded"],
  ticket: ["valid", "used", "refunded", "cancelled"],
  hold_item: ["active", "consumed", "released"],
  seat: ["invited", "claimed", "paying", "paid", "payment_failed", "released", "removed", "declined"],
  plan: ["open", "completed", "partially_completed", "expired", "cancelled"],
  refund: ["queued", "processing", "succeeded", "failed"],
};

export const TRANSITIONS: Record<Machine, ReadonlyArray<readonly [string, string]>> = {
  order: [
    ["pending", "paid"], ["pending", "failed"], ["pending", "expired"], ["pending", "refund_required"],
    ["expired", "paid"], ["expired", "refund_required"], ["failed", "paid"], ["failed", "refund_required"],
    ["paid", "refunded"], ["paid", "partially_refunded"], ["paid", "cancelled"],
    ["partially_refunded", "refunded"], ["refund_required", "refunded"], ["cancelled", "refunded"],
  ],
  payment: [
    ["requires_payment", "processing"], ["requires_payment", "succeeded"], ["requires_payment", "failed"],
    ["processing", "succeeded"], ["processing", "failed"], ["failed", "succeeded"], ["succeeded", "refunded"],
  ],
  ticket: [["valid", "used"], ["valid", "refunded"], ["valid", "cancelled"]],
  hold_item: [["active", "consumed"], ["active", "released"], ["released", "consumed"]],
  seat: [
    ["invited", "claimed"], ["invited", "removed"], ["invited", "declined"], ["invited", "released"],
    ["claimed", "paying"], ["claimed", "removed"], ["claimed", "declined"], ["claimed", "released"],
    ["paying", "paid"], ["paying", "payment_failed"], ["paying", "released"],
    ["payment_failed", "paying"], ["payment_failed", "released"], ["payment_failed", "paid"],
    ["released", "paid"],
  ],
  plan: [
    ["open", "completed"], ["open", "partially_completed"], ["open", "expired"], ["open", "cancelled"],
    ["expired", "partially_completed"], ["expired", "completed"], ["partially_completed", "completed"],
  ],
  refund: [["queued", "processing"], ["processing", "succeeded"], ["processing", "failed"], ["failed", "processing"]],
};

export function canTransition(machine: Machine, from: string, to: string): boolean {
  return TRANSITIONS[machine].some(([f, t]) => f === from && t === to);
}

export class IllegalTransitionError extends Error {
  constructor(
    readonly machine: Machine,
    readonly from: string,
    readonly to: string,
  ) {
    super(`illegal_transition: ${machine}: ${from} -> ${to}`);
  }
}

export function assertTransition(machine: Machine, from: string, to: string): void {
  if (from === to) return; // no change is always fine
  if (!canTransition(machine, from, to)) throw new IllegalTransitionError(machine, from, to);
}

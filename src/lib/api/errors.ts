/**
 * One error shape for the whole API (blueprint §10): { error: { code, message, fields?, details? }, request_id }.
 * `code` is the machine contract; `message` is user-safe English. Internal details never reach the client.
 */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message?: string,
    readonly fields?: Record<string, string>,
    readonly details?: Record<string, unknown>,
    readonly headers?: Record<string, string>,
  ) {
    super(message ?? code);
  }
}

/** User-facing sentences for the codes the SQL functions and handlers raise. Anything missing falls back to a generic line. */
const MESSAGES: Record<string, string> = {
  invalid_request: "The request was not valid.",
  unauthenticated: "Sign in to continue.",
  forbidden: "You do not have access to this.",
  bad_origin: "This request came from an unexpected origin.",
  not_found: "We could not find that.",
  rate_limited: "You are going too fast. Try again in a moment.",
  unsupported_media_type: "Send JSON.",
  sold_out: "Those tickets are no longer available.",
  per_order_limit: "That is more than the per-order limit.",
  event_full: "This event is full.",
  event_not_on_sale: "This event is not on sale.",
  tier_off_sale: "This ticket type is no longer on sale.",
  hold_expired: "Your hold expired. Choose your tickets again.",
  hold_not_found: "We could not find that hold.",
  payment_in_progress: "A payment is in progress.",
  already_paid: "This order is already paid.",
  order_not_pending: "This order can no longer be paid.",
  order_not_found: "We could not find that order.",
  order_exists_for_hold: "An order already exists for these tickets.",
  idempotency_key_required: "A request key is required.",
  idempotency_key_reused: "That request key was already used for something else.",
  free_tickets_unsupported: "Free tickets are not supported in this prototype.",
  version_conflict: "Someone else changed this. Review the update.",
  tiers_exceed_capacity: "The ticket types add up to more than the capacity allows.",
  price_locked: "The price cannot change once tickets have been ordered.",
  quantity_below_sold: "The quantity cannot be lower than the tickets already sold or held.",
  capacity_below_sold: "The capacity cannot be lower than the tickets already sold or held.",
  date_change_needs_confirmation: "Tickets were already sold. Confirm the date change to continue.",
  tier_in_use: "This ticket type has orders and cannot be deleted. Deactivate it instead.",
  field_locked: "That cannot be changed.",
  status_locked: "That cannot be changed.",
  event_not_draft: "Only a draft can be published.",
  payment_not_started: "Start the payment before confirming it.",
  payment_provider_unavailable: "We could not reach the payment service. Try again.",
  use_plan_checkout: "This belongs to a Crew Plan. Pay from the plan page.",
  seat_not_payable: "This seat cannot be paid for right now.",
  promo_unknown: "We do not know that code for this event.",
  promo_inactive: "That code is not active.",
  promo_not_started: "That code is not valid yet.",
  promo_expired: "That code has expired.",
  promo_limit_reached: "That code has been fully used.",
  internal_error: "Something went wrong on our side. Try again.",
  unavailable: "The service is busy. Try again in a moment.",
};

export const messageFor = (code: string) => MESSAGES[code] ?? "That did not work. Try again.";

const SQLSTATE_STATUS: Record<string, number> = { TS400: 400, TS403: 403, TS404: 404, TS409: 409, TS422: 422 };

export interface PgLikeError {
  code?: string;
  message?: string;
  details?: string | null;
  detail?: string | null;
  hint?: string | null;
}

/**
 * Map a Postgres / PostgREST error to an ApiError.
 * Our functions raise `exception '<code>' using errcode = 'TSxxx'`, so `message` is the code and `code` is the status class.
 */
export function fromPgError(e: PgLikeError): ApiError {
  const sqlstate = e.code ?? "";
  const message = (e.message ?? "").trim();
  const detail = (e.details ?? e.detail ?? undefined) || undefined;

  if (sqlstate in SQLSTATE_STATUS) {
    const code = /^[a-z0-9_]+$/.test(message) ? message : "invalid_request";
    return new ApiError(code, SQLSTATE_STATUS[sqlstate]!, messageFor(code), undefined, detail ? { detail } : undefined);
  }
  switch (sqlstate) {
    case "23505":
      return new ApiError("conflict", 409, "That already exists.");
    case "23514":
    case "23503":
    case "22P02":
      return new ApiError("invalid_request", 422, messageFor("invalid_request"));
    case "40P01": // deadlock
    case "40001": // serialization failure
      return new ApiError("unavailable", 503, messageFor("unavailable"), undefined, undefined, { "Retry-After": "1" });
    case "42501": // permission denied (RLS or privilege)
      return new ApiError("forbidden", 403, messageFor("forbidden"));
    default:
      // The VISITOR gets the generic sentence (never the database message), but the OPERATOR must be able to tell what broke: an empty database, a
      // rejected key and a missing permission all land here and would otherwise be indistinguishable in the host's log. One structured line, once.
      logUnexpected(e);
      return new ApiError("internal_error", 500, messageFor("internal_error"));
  }
}

/**
 * Writes WHY a database call failed to the server log (never to the response). Codes and messages of the database, nothing the visitor typed.
 * The text is cut short on purpose: it is a diagnosis, not a data dump.
 */
function logUnexpected(e: PgLikeError): void {
  // Not a database fault: while Next builds the static part of a page it cancels the requests still in flight, and the client reports that as an
  // error object. React discards that pass and renders for real. Logging it would bury the failures an operator needs to see.
  if ((e.message ?? "").includes("During prerendering, fetch() rejects")) return;
  const clip = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, " ").slice(0, 300);
  console.error(JSON.stringify({ level: "error", event: "database_error", pg_code: e.code ?? null, message: clip(e.message), hint: clip(e.hint), details: clip(e.details ?? e.detail) }));
}

export function isRetryablePg(e: PgLikeError): boolean {
  return e.code === "40P01" || e.code === "40001";
}

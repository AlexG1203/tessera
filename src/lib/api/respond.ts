import { ApiError } from "./errors";

/** JSON responses. Authenticated and mutating responses are never cached. */
export function json(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...init.headers },
  });
}

export function errorResponse(e: ApiError, requestId: string): Response {
  return json(
    {
      error: { code: e.code, message: e.message, ...(e.fields ? { fields: e.fields } : {}), ...(e.details ? { details: e.details } : {}) },
      request_id: requestId,
    },
    { status: e.status, headers: { "x-request-id": requestId, ...(e.headers ?? {}) } },
  );
}

export function newRequestId(incoming?: string | null): string {
  // Accept a sane upstream id (for tracing); never trust arbitrary content in logs.
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return `req_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

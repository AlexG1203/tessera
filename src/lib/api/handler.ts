import "server-only";
import type { NextRequest } from "next/server";
import type { z } from "zod";
import type { User } from "@supabase/supabase-js";
import { getEnv } from "@/lib/config/env";
import { requireUser } from "@/lib/auth/session";
import { ApiError, fromPgError, type PgLikeError } from "./errors";
import { assertJson, assertSameOrigin, parseAllowedOrigins } from "./origin";
import { defaultLimiter, type Limit } from "./rate-limit";
import { errorResponse, json, newRequestId } from "./respond";

/**
 * The single wrapper every /api route handler goes through. Lifecycle (plan section 15.3):
 * request id -> Origin + JSON checks -> authenticate -> rate limit -> Zod parse -> run -> serialise -> one log line.
 * A handler body only contains business wiring: one SQL function call, then return the result.
 */
export interface HandlerContext<TBody, TQuery> {
  req: NextRequest;
  user: User | null;
  body: TBody;
  query: TQuery;
  params: Record<string, string>;
  requestId: string;
}

type Infer<T> = T extends z.ZodType ? z.infer<T> : undefined;

export interface HandlerOptions<TBody extends z.ZodType | undefined, TQuery extends z.ZodType | undefined> {
  auth?: "public" | "user";
  body?: TBody;
  query?: TQuery;
  /** bucket name and limit; the key is the user id, else the client IP */
  /** the limit, or a function that returns it when the request arrives (for a limit that comes from configuration, which is only known at run time) */
  rateLimit?: { name: string; limit: Limit | (() => Limit) };
  /** status for a successful response (default 200) */
  status?: number;
  run: (ctx: HandlerContext<Infer<TBody>, Infer<TQuery>>) => Promise<unknown>;
}

function zodFields(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of err.issues) out[i.path.join(".") || "_"] ??= i.message;
  return out;
}

function clientIp(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
}

function isPgLike(e: unknown): e is PgLikeError {
  return typeof e === "object" && e !== null && typeof (e as PgLikeError).code === "string" && !(e instanceof ApiError);
}

function causeOf(e: unknown): string {
  return e instanceof Error ? e.message.slice(0, 200) : typeof e === "string" ? e.slice(0, 200) : "unknown";
}

export function handler<TBody extends z.ZodType | undefined = undefined, TQuery extends z.ZodType | undefined = undefined>(
  opts: HandlerOptions<TBody, TQuery>,
) {
  return async (req: NextRequest, routeCtx?: { params?: Promise<Record<string, string>> }): Promise<Response> => {
    const started = Date.now();
    const requestId = newRequestId(req.headers.get("x-request-id"));
    let userId: string | null = null;
    let status = 500;
    try {
      const env = getEnv();
      assertSameOrigin(req.headers, req.method, parseAllowedOrigins(env.ALLOWED_ORIGINS));

      let rawBody: unknown;
      if (opts.body !== undefined && !["GET", "HEAD", "DELETE"].includes(req.method)) {
        assertJson(req.headers, req.method, true);
        const text = await req.text();
        if (text.length > 65_536) throw new ApiError("invalid_request", 413, "That request is too large.");
        try {
          rawBody = text ? JSON.parse(text) : {};
        } catch {
          throw new ApiError("invalid_request", 400, "The request was not valid JSON.");
        }
      }

      const user = (opts.auth ?? "public") === "user" ? await requireUser() : null;
      userId = user?.id ?? null;

      if (opts.rateLimit) defaultLimiter.check(`${opts.rateLimit.name}:${userId ?? clientIp(req)}`, typeof opts.rateLimit.limit === "function" ? opts.rateLimit.limit() : opts.rateLimit.limit);

      let body: unknown = undefined;
      if (opts.body) {
        const parsed = opts.body.safeParse(rawBody);
        if (!parsed.success) throw new ApiError("invalid_request", 400, "Check the highlighted fields.", zodFields(parsed.error));
        body = parsed.data;
      }
      let query: unknown = undefined;
      if (opts.query) {
        const parsed = opts.query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
        if (!parsed.success) throw new ApiError("invalid_request", 400, "Check the highlighted fields.", zodFields(parsed.error));
        query = parsed.data;
      }

      const params = (await routeCtx?.params) ?? {};
      const result = await opts.run({ req, user, body: body as Infer<TBody>, query: query as Infer<TQuery>, params, requestId });
      if (result instanceof Response) {
        status = result.status;
        return result;
      }
      status = opts.status ?? 200;
      return json(result ?? {}, { status, headers: { "x-request-id": requestId } });
    } catch (e) {
      const err =
        e instanceof ApiError ? e : isPgLike(e) ? fromPgError(e) : new ApiError("internal_error", 500, "Something went wrong on our side. Try again.");
      status = err.status;
      if (err.status >= 500) {
        console.error(JSON.stringify({ level: "error", request_id: requestId, route: req.nextUrl.pathname, code: err.code, cause: causeOf(e) }));
      }
      return errorResponse(err, requestId);
    } finally {
      // One line per request: ids and timing only. Never bodies, tokens, emails or payment data.
      console.log(JSON.stringify({ request_id: requestId, method: req.method, route: req.nextUrl.pathname, status, ms: Date.now() - started, user: userId }));
    }
  };
}

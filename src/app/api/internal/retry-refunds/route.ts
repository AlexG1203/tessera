import { NextRequest } from "next/server";
import { requireCron } from "@/lib/api/cron";
import { ApiError } from "@/lib/api/errors";
import { errorResponse, json, newRequestId } from "@/lib/api/respond";
import { runRetryRefunds } from "@/lib/jobs";

/** Scheduled job. GET and POST are both accepted (a scheduler may use either). Bearer CRON_SECRET only; returns counts, never data. */
async function run(req: NextRequest): Promise<Response> {
  const requestId = newRequestId(req.headers.get("x-request-id"));
  try {
    requireCron(req.headers);
    const result = await runRetryRefunds();
    console.log(JSON.stringify({ request_id: requestId, job: "retry-refunds", ...result }));
    return json({ ok: true, ...result }, { headers: { "x-request-id": requestId } });
  } catch (e) {
    if (e instanceof ApiError) return errorResponse(e, requestId);
    console.error(JSON.stringify({ level: "error", request_id: requestId, job: "retry-refunds", cause: e instanceof Error ? e.message.slice(0, 200) : "unknown" }));
    return errorResponse(new ApiError("internal_error", 500), requestId);
  }
}
export const GET = run;
export const POST = run;

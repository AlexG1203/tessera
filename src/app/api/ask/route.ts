import { z } from "zod";
import { handler } from "@/lib/api/handler";
import { getEnv } from "@/lib/config/env";
import { answer } from "@/lib/ask/engine";
import { askTessera } from "@/lib/ask";
import { resolvedFiltersSchema } from "@/lib/ask/types";

/** Either a sentence (interpreted by the model or the rules) or filters (a chip was removed: no interpretation at all). */
const bodySchema = z.union([
  z.strictObject({ q: z.string().trim().min(1, "Type what you are looking for.").max(1000) }),
  z.strictObject({ filters: resolvedFiltersSchema }),
]);

/**
 * POST /api/ask. Public, rate limited (10 a minute). Never fails to the visitor because of the model: the pipeline falls back
 * to the rules on any model problem and the response says which mode answered. The sentence is never written to the log.
 */
export const POST = handler({
  auth: "public",
  body: bodySchema,
  // 10 a minute by default; a test run raises it (ASK_RATE_LIMIT_PER_MINUTE), and production refuses anything above 20
  rateLimit: { name: "ask", limit: () => ({ max: getEnv().ASK_RATE_LIMIT_PER_MINUTE, perSeconds: 60 }) },
  run: async ({ body }) => {
    const now = new Date();
    if ("filters" in body) {
      return {
        ...(await answer({
          query: "", truncated: false, mode: "rules", fallbackReason: null, now,
          resolution: { filters: body.filters, notes: [], droppedTags: [], dateLabel: null },
        })),
        server_now: now.toISOString(),
      };
    }
    const result = await askTessera(body.q, { now, log: (line) => console.log(JSON.stringify({ level: "info", ...line })) });
    return { ...result, server_now: now.toISOString() };
  },
});

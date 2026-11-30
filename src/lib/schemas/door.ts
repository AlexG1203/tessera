import { z } from "zod";

const gate = z.string().trim().max(20).optional();
export const checkInSchema = z.strictObject({
  event_id: z.string().uuid(),
  token: z.string().min(1).max(2048),
  gate,
});
export const manualCheckInSchema = z.strictObject({
  event_id: z.string().uuid(),
  ticket_id: z.string().uuid(),
  reason: z.string().trim().min(3, "Say why, in at least 3 characters.").max(200),
  gate,
});
export const lookupQuerySchema = z.object({ q: z.string().trim().max(60).optional() });

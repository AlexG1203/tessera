import { z } from "zod";

export const planCreateSchema = z.strictObject({
  event_id: z.string().uuid(),
  ticket_type_id: z.string().uuid(),
  seats: z.number().int().min(2).max(6),
  name: z.string().trim().max(60).optional(),
});
export const seatOrderSchema = z.strictObject({ source: z.string().trim().max(40).optional() });

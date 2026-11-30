import { z } from "zod";

/** A hold request names a tier and a quantity. Never a price, an event or a user: the server derives all of those. */
export const holdCreateSchema = z.strictObject({
  ticket_type_id: z.string().uuid(),
  quantity: z.number().int().min(1).max(20),
});
export type HoldCreate = z.infer<typeof holdCreateSchema>;

export const uuidParam = z.string().uuid();

import { z } from "zod";

/** The body never carries an amount, a price or a user: the server derives all of them from the hold. */
export const orderCreateSchema = z.strictObject({
  hold_id: z.string().uuid(),
  source: z.string().trim().max(40).optional(),
});

export const beginPaymentSchema = z.strictObject({ payment_id: z.string().uuid() });

export const mockPaySchema = z.strictObject({
  payment_id: z.string().uuid(),
  outcome: z.enum(["success", "fail"]).optional(),
  /** only the last four digits matter to the mock; the rest is ignored and never stored */
  card: z.string().max(24).optional(),
});

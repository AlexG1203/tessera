import { z } from "zod";

/** Shared by the server actions and the client forms. Messages are written for the person filling the form. */
export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password.").max(128, "That password is too long."),
  next: z.string().max(300).optional(),
});

export const registerSchema = z.object({
  display_name: z
    .string()
    .trim()
    .min(2, "Enter your name (at least 2 characters).")
    .max(60, "That name is too long (60 characters at most)."),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254, "That email address is too long."),
  password: z.string().min(8, "Use at least 8 characters.").max(72, "Use 72 characters at most."),
  next: z.string().max(300).optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;

/** Result of a form action: either field errors / a banner message, or nothing (success redirects). */
export interface FormState {
  ok: boolean;
  message?: string;
  fields?: Record<string, string>;
  values?: { email?: string; display_name?: string };
}

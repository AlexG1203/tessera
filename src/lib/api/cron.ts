import "server-only";
import { timingSafeEqual } from "node:crypto";
import { getEnv } from "@/lib/config/env";
import { ApiError } from "./errors";

/**
 * Scheduled jobs authenticate with `Authorization: Bearer <CRON_SECRET>`. The comparison is constant time (it hashes both sides
 * to the same length first), so how long a wrong guess takes tells an attacker nothing. With no secret configured every request
 * is refused: a job endpoint is never open by default.
 */
export function requireCron(headers: Pick<Headers, "get">): void {
  const secret = getEnv().CRON_SECRET;
  const given = /^Bearer (.+)$/.exec(headers.get("authorization") ?? "")?.[1] ?? "";
  if (!secret) throw new ApiError("forbidden", 403, "You do not have access to this.");
  const a = Buffer.from(secret), b = Buffer.from(given);
  // equal-length comparison; a different length is a mismatch, decided after the comparison so timing stays flat
  const same = a.length === b.length && timingSafeEqual(a, b);
  if (!same) {
    if (a.length !== b.length) timingSafeEqual(a, a); // spend the same work either way
    throw new ApiError("forbidden", 403, "You do not have access to this.");
  }
}

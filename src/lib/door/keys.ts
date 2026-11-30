import "server-only";
import { getEnv } from "@/lib/config/env";
import type { KeyConfig } from "@/lib/tokens/keys";

/** Key configuration for verifying scanned tokens, read from the validated environment. */
export function tokenKeyConfig(): KeyConfig {
  const env = getEnv();
  return { signingKid: env.QR_SIGNING_KID, privateKeyB64: env.QR_SIGNING_PRIVATE_KEY_B64, publicKeysJson: env.QR_PUBLIC_KEYS_JSON };
}

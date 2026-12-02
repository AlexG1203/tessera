import { connection } from "next/server";
import { getEnv } from "@/lib/config/env";
import { buildJwks } from "@/lib/tokens/jwks";

/**
 * GET /api/jwks: the PUBLIC keys that verify Living Ticket tokens, by key id. Public by design; holds no secret.
 *
 * `await connection()` first: the keys come from configuration, so this can only be answered for a real request. Without it Next treats the route
 * as static and runs it while the app is being BUILT, when no secrets exist yet (they are only set on the host), and the whole build fails.
 * The response is still cached by browsers and CDNs through the header below.
 */
export async function GET() {
  await connection();
  const env = getEnv();
  const jwks = await buildJwks({ signingKid: env.QR_SIGNING_KID, privateKeyB64: env.QR_SIGNING_PRIVATE_KEY_B64, publicKeysJson: env.QR_PUBLIC_KEYS_JSON });
  return new Response(JSON.stringify(jwks), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}

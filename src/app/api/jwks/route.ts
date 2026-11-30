import { getEnv } from "@/lib/config/env";
import { buildJwks } from "@/lib/tokens/jwks";

/** GET /api/jwks: the PUBLIC keys that verify Living Ticket tokens, by key id. Public by design; holds no secret. */
export async function GET() {
  const env = getEnv();
  const jwks = await buildJwks({ signingKid: env.QR_SIGNING_KID, privateKeyB64: env.QR_SIGNING_PRIVATE_KEY_B64, publicKeysJson: env.QR_PUBLIC_KEYS_JSON });
  return new Response(JSON.stringify(jwks), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=300" },
  });
}

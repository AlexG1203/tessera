import "server-only";
import { exportJWK, importSPKI } from "jose";
import { parsePublicKeys, type KeyConfig } from "./keys";

/** Public keys by kid as a JWKS document (blueprint: "public key published by key id"). */
export async function buildJwks(cfg: KeyConfig, now: Date = new Date()) {
  const keys = [];
  for (const e of parsePublicKeys(cfg.publicKeysJson)) {
    if (e.not_after && new Date(e.not_after).getTime() < now.getTime()) continue;
    const jwk = await exportJWK(await importSPKI(Buffer.from(e.spki_b64, "base64").toString("utf8"), "EdDSA"));
    keys.push({ ...jwk, kid: e.kid, use: "sig", alg: "EdDSA" });
  }
  return { keys };
}

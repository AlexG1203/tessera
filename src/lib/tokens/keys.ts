import "server-only";
import { importPKCS8, importSPKI, type CryptoKey, type KeyObject } from "jose";

/**
 * Key handling for the Living Ticket (Ed25519 / EdDSA). The private key never leaves the server.
 * Rotation: add a new `kid` with a new private key; keep the old PUBLIC key listed with `not_after`
 * (rotation time + 24 h) so tokens signed with it still verify (blueprint §10).
 */
export interface PublicKeyEntry {
  kid: string;
  spki_b64: string;
  not_after: string | null;
}
type AnyKey = CryptoKey | KeyObject | Uint8Array;

const decode = (b64: string) => Buffer.from(b64, "base64").toString("utf8");

export interface KeyConfig {
  signingKid: string;
  privateKeyB64?: string;
  publicKeysJson?: string;
}

export function parsePublicKeys(json: string | undefined): PublicKeyEntry[] {
  if (!json) return [];
  const raw = JSON.parse(json) as unknown;
  if (!Array.isArray(raw)) throw new Error("QR_PUBLIC_KEYS_JSON must be a JSON array");
  return raw.map((e) => {
    const x = e as Partial<PublicKeyEntry>;
    if (!x.kid || !x.spki_b64) throw new Error("each public key needs kid and spki_b64");
    return { kid: x.kid, spki_b64: x.spki_b64, not_after: x.not_after ?? null };
  });
}

export async function loadSigningKey(cfg: KeyConfig): Promise<{ kid: string; key: AnyKey }> {
  if (!cfg.privateKeyB64) throw new Error("QR_SIGNING_PRIVATE_KEY_B64 is not configured");
  return { kid: cfg.signingKid, key: await importPKCS8(decode(cfg.privateKeyB64), "EdDSA") };
}

/** Public keys that are still valid at `now`, keyed by kid. */
export async function loadVerificationKeys(cfg: KeyConfig, now: Date = new Date()): Promise<Map<string, AnyKey>> {
  const out = new Map<string, AnyKey>();
  for (const e of parsePublicKeys(cfg.publicKeysJson)) {
    if (e.not_after && new Date(e.not_after).getTime() < now.getTime()) continue; // retired key
    out.set(e.kid, await importSPKI(decode(e.spki_b64), "EdDSA"));
  }
  return out;
}

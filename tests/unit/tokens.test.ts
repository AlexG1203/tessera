import { beforeAll, describe, expect, it } from "vitest";
import { SignJWT, exportPKCS8, exportSPKI, generateKeyPair } from "jose";
import { mintTicketToken } from "@/lib/tokens/sign";
import { verifyTicketToken } from "@/lib/tokens/verify";
import { buildJwks } from "@/lib/tokens/jwks";
import type { KeyConfig } from "@/lib/tokens/keys";

const TID = "11111111-1111-4111-8111-111111111111";
const EID = "22222222-2222-4222-8222-222222222222";
const b64 = (s: string) => Buffer.from(s).toString("base64");

async function makeKeys(kid: string) {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  return { kid, priv: b64(await exportPKCS8(privateKey)), spki: await exportSPKI(publicKey), privateKey, publicKey };
}

let k1: Awaited<ReturnType<typeof makeKeys>>;
let k2: Awaited<ReturnType<typeof makeKeys>>;
let cfg: KeyConfig;

beforeAll(async () => {
  k1 = await makeKeys("k1");
  k2 = await makeKeys("k2");
  cfg = {
    signingKid: "k1",
    privateKeyB64: k1.priv,
    publicKeysJson: JSON.stringify([{ kid: "k1", spki_b64: b64(k1.spki), not_after: null }]),
  };
});

const mint = (over: Partial<{ ver: number; ttl: number; nowMs: number; cfg: KeyConfig }> = {}) =>
  mintTicketToken(over.cfg ?? cfg, { ticketId: TID, eventId: EID, credentialVersion: over.ver ?? 1 }, over.ttl ?? 60, over.nowMs ?? Date.now());

describe("T8 — a genuine token", () => {
  it("verifies and carries exactly tid, eid, ver, iat, exp (= iat + 60) and no personal data", async () => {
    const { token, issuedAt, expiresAt } = await mint({ ver: 3 });
    expect(expiresAt - issuedAt).toBe(60);
    const r = await verifyTicketToken(cfg, token);
    expect(r).toEqual({ ok: true, claims: { tid: TID, eid: EID, ver: 3, iat: issuedAt, exp: expiresAt } });
    const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
    expect(Object.keys(payload).sort()).toEqual(["aud", "eid", "exp", "iat", "iss", "tid", "ver"]);
  });

  it("header names the algorithm and the key id", async () => {
    const { token } = await mint();
    const header = JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString());
    expect(header).toMatchObject({ alg: "EdDSA", typ: "JWT", kid: "k1" });
  });
});

describe("T8 — expiry (60 seconds, no tolerance)", () => {
  it("accepted at 59 s, rejected as expired from 61 s, regardless of the holder's phone clock", async () => {
    const t0 = Date.parse("2026-12-05T20:00:00Z");
    const { token } = await mint({ nowMs: t0 });
    expect((await verifyTicketToken(cfg, token, new Date(t0 + 59_000))).ok).toBe(true);
    expect(await verifyTicketToken(cfg, token, new Date(t0 + 61_000))).toEqual({ ok: false, reason: "expired" });
    expect(await verifyTicketToken(cfg, token, new Date(t0 + 3_600_000))).toEqual({ ok: false, reason: "expired" });
  });

  it("a token minted 120 s ago (the Door demo's 'expired' token) is expired", async () => {
    const { token } = await mint({ nowMs: Date.now() - 120_000 });
    expect(await verifyTicketToken(cfg, token)).toEqual({ ok: false, reason: "expired" });
  });

  it("a token that claims a lifetime longer than 60 s is refused even if correctly signed", async () => {
    const { token } = await mint({ ttl: 3600 });
    expect(await verifyTicketToken(cfg, token)).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("T8 — tampering", () => {
  it("changing any claim invalidates the signature", async () => {
    const { token } = await mint();
    const [h, p, s] = token.split(".") as [string, string, string];
    const payload = JSON.parse(Buffer.from(p, "base64url").toString());
    for (const change of [{ ver: 99 }, { eid: "33333333-3333-4333-8333-333333333333" }, { tid: "44444444-4444-4444-8444-444444444444" }, { exp: payload.exp + 100000 }]) {
      const forged = `${h}.${Buffer.from(JSON.stringify({ ...payload, ...change })).toString("base64url")}.${s}`;
      const r = await verifyTicketToken(cfg, forged);
      expect(r.ok).toBe(false);
    }
  });

  it("a corrupted signature is rejected", async () => {
    const { token } = await mint();
    const [h, p, s] = token.split(".") as [string, string, string];
    const flipped = (s[0] === "A" ? "B" : "A") + s.slice(1);
    expect(await verifyTicketToken(cfg, `${h}.${p}.${flipped}`)).toMatchObject({ ok: false });
  });

  it("PROPERTY: 300 random single-character mutations of a valid token never verify", async () => {
    const { token } = await mint();
    let seed = 20261130;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let accepted = 0;
    for (let i = 0; i < 300; i++) {
      const pos = Math.floor(rnd() * token.length);
      if (token[pos] === ".") continue;
      let c = alphabet[Math.floor(rnd() * alphabet.length)]!;
      if (c === token[pos]) c = c === "A" ? "B" : "A";
      const mutated = token.slice(0, pos) + c + token.slice(pos + 1);
      if ((await verifyTicketToken(cfg, mutated)).ok) accepted++;
    }
    expect(accepted).toBe(0);
  });

  it.each(["", "abc", "a.b", "a.b.c.d", "..", "a..c", ".b.c", "x".repeat(3000)])("garbage input %j is malformed, not a crash", async (bad) => {
    const r = await verifyTicketToken(cfg, bad);
    expect(r.ok).toBe(false);
  });
});

describe("T8 — algorithm confusion attacks", () => {
  it("alg:none (unsigned) token is rejected", async () => {
    const now = Math.floor(Date.now() / 1000);
    const head = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT", kid: "k1" })).toString("base64url");
    const body = Buffer.from(JSON.stringify({ tid: TID, eid: EID, ver: 1, iat: now, exp: now + 60, iss: "tessera", aud: "tessera-door" })).toString("base64url");
    expect((await verifyTicketToken(cfg, `${head}.${body}.`)).ok).toBe(false);
    expect((await verifyTicketToken(cfg, `${head}.${body}.xxxx`)).ok).toBe(false);
  });

  it("HS256 token signed with the PUBLIC key as the HMAC secret is rejected (classic key-confusion)", async () => {
    const secret = new TextEncoder().encode(k1.spki);
    const now = Math.floor(Date.now() / 1000);
    const forged = await new SignJWT({ tid: TID, eid: EID, ver: 1 })
      .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: "k1" })
      .setIssuer("tessera").setAudience("tessera-door").setIssuedAt(now).setExpirationTime(now + 60)
      .sign(secret);
    expect(await verifyTicketToken(cfg, forged)).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("a token signed by an attacker's own EdDSA key but claiming kid k1 is rejected", async () => {
    const attacker = await makeKeys("k1");
    const forged = await mint({ cfg: { signingKid: "k1", privateKeyB64: attacker.priv, publicKeysJson: cfg.publicKeysJson } });
    expect(await verifyTicketToken(cfg, forged.token)).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("unknown kid is rejected without trying any key", async () => {
    const other = await mint({ cfg: { signingKid: "zzz", privateKeyB64: k1.priv, publicKeysJson: cfg.publicKeysJson } });
    expect(await verifyTicketToken(cfg, other.token)).toEqual({ ok: false, reason: "unknown_kid" });
  });
});

describe("T8 — issuer and audience", () => {
  const forge = async (iss: string, aud: string) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ tid: TID, eid: EID, ver: 1 })
      .setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: "k1" })
      .setIssuer(iss).setAudience(aud).setIssuedAt(now).setExpirationTime(now + 60)
      .sign(k1.privateKey);
  };
  it("wrong audience (a token minted for another purpose) is rejected", async () => {
    expect((await verifyTicketToken(cfg, await forge("tessera", "somewhere-else"))).ok).toBe(false);
  });
  it("wrong issuer is rejected", async () => {
    expect((await verifyTicketToken(cfg, await forge("evil", "tessera-door"))).ok).toBe(false);
  });
  it("correct issuer and audience accepted (control for the two tests above)", async () => {
    expect((await verifyTicketToken(cfg, await forge("tessera", "tessera-door"))).ok).toBe(true);
  });
  it("claims with the wrong shape (non-uuid ids, ver 0) are rejected", async () => {
    const now = Math.floor(Date.now() / 1000);
    const bad = async (claims: Record<string, unknown>) =>
      verifyTicketToken(cfg, await new SignJWT(claims).setProtectedHeader({ alg: "EdDSA", kid: "k1" }).setIssuer("tessera").setAudience("tessera-door").setIssuedAt(now).setExpirationTime(now + 60).sign(k1.privateKey));
    expect((await bad({ tid: "nope", eid: EID, ver: 1 })).ok).toBe(false);
    expect((await bad({ tid: TID, eid: EID, ver: 0 })).ok).toBe(false);
    expect((await bad({ tid: TID, eid: EID })).ok).toBe(false);
  });
});

describe("T8 — key rotation (24 h overlap)", () => {
  const rotated = (not_after: string | null): KeyConfig => ({
    signingKid: "k2",
    privateKeyB64: k2.priv,
    publicKeysJson: JSON.stringify([
      { kid: "k1", spki_b64: b64(k1.spki), not_after },
      { kid: "k2", spki_b64: b64(k2.spki), not_after: null },
    ]),
  });

  it("tokens signed with the old key still verify during the overlap and fail after it", async () => {
    const old = await mint(); // signed with k1
    const rotatedAt = Date.now();
    const overlap = rotated(new Date(rotatedAt + 24 * 3600_000).toISOString());
    expect((await verifyTicketToken(overlap, old.token)).ok).toBe(true);
    const after = await verifyTicketToken(overlap, old.token, new Date(rotatedAt + 25 * 3600_000));
    expect(after.ok).toBe(false); // retired key, and the token has expired anyway
    const retired = rotated(new Date(rotatedAt - 1000).toISOString());
    expect(await verifyTicketToken(retired, old.token)).toEqual({ ok: false, reason: "unknown_kid" });
  });

  it("new tokens are signed with the new key and carry its kid", async () => {
    const { token } = await mintTicketToken(rotated(null), { ticketId: TID, eventId: EID, credentialVersion: 1 });
    expect(JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString()).kid).toBe("k2");
    expect((await verifyTicketToken(rotated(null), token)).ok).toBe(true);
  });
});

describe("JWKS", () => {
  it("publishes only public Ed25519 keys (no private material) and drops retired keys", async () => {
    const jwks = await buildJwks({ ...cfg, publicKeysJson: JSON.stringify([
      { kid: "k1", spki_b64: b64(k1.spki), not_after: "2000-01-01T00:00:00Z" },
      { kid: "k2", spki_b64: b64(k2.spki), not_after: null },
    ]) });
    expect(jwks.keys).toHaveLength(1);
    expect(jwks.keys[0]).toMatchObject({ kty: "OKP", crv: "Ed25519", kid: "k2", alg: "EdDSA", use: "sig" });
    expect(JSON.stringify(jwks)).not.toMatch(/"d"/); // no private component
  });
});

import jsQR from "jsqr";
import qrcode from "qrcode-generator";
import { describe, expect, it } from "vitest";
import { looksLikeTicket } from "../../src/features/door/scan-gate";

/**
 * The Door's decoder (jsQR) must read what the wallet's generator (qrcode-generator, level L) draws, for a REAL signed ticket token, at the
 * sizes a phone screen and a door camera actually produce. If this ever breaks, scanning is broken, whatever the camera code does.
 */
async function realToken(): Promise<string> {
  // A token of exactly the shape and size of a real one (an EdDSA JWT: header, payload, 64-byte signature, about 366 characters), signed with a
  // throwaway key made here. The decoder only cares about the length and the characters, so this test needs no secret and always runs.
  const { SignJWT, generateKeyPair } = await import("jose");
  const { privateKey } = await generateKeyPair("EdDSA", { extractable: true });
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ tid: "11111111-2222-3333-4444-555555555555", eid: "66666666-7777-8888-9999-000000000000", ver: 1 })
    .setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: "k1" }).setIssuer("tessera").setAudience("tessera-door").setIssuedAt(now).setExpirationTime(now + 60).sign(privateKey);
}

/** Render the module matrix (with the wallet's 4-module quiet zone) to RGBA at `scale` pixels per module, optionally blurred and noisy like a camera. */
function render(value: string, scale: number, opts: { noise?: number; blur?: boolean } = {}) {
  const qr = qrcode(0, "L");
  qr.addData(value, "Byte");
  qr.make();
  const n = qr.getModuleCount(), size = (n + 8) * scale;
  const gray = new Float32Array(size * size).fill(255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) {
    for (let y = 0; y < scale; y++) for (let x = 0; x < scale; x++) gray[((r + 4) * scale + y) * size + (c + 4) * scale + x] = 0;
  }
  let g = gray;
  if (opts.blur) {                                   // a 3x3 box blur: a slightly out-of-focus camera
    g = new Float32Array(gray.length);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let sum = 0, k = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < size && xx >= 0 && xx < size) { sum += gray[yy * size + xx]!; k++; } }
      g[y * size + x] = sum / k;
    }
  }
  const rgba = new Uint8ClampedArray(size * size * 4);
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, g[i]! + (opts.noise ? rnd() * opts.noise : 0)));
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v; rgba[i * 4 + 3] = 255;
  }
  return { rgba, size, modules: n };
}

describe("the wallet's QR can be read by the Door's decoder", () => {
  it("a real signed token is a ticket-shaped string of the size the wallet draws (about 65 modules at level L)", async () => {
    const token = await realToken();
    expect(looksLikeTicket(token)).toBe(true);
    const { modules } = render(token, 4);
    expect(modules).toBeGreaterThanOrEqual(57);
    expect(modules).toBeLessThanOrEqual(85);
  });

  for (const scale of [3, 4, 6, 10]) {
    it(`decodes it exactly at ${scale} pixels per module`, async () => {
      const token = await realToken();
      const { rgba, size } = render(token, scale);
      expect(jsQR(rgba, size, size)?.data).toBe(token);
    });
  }

  it("still decodes it with camera-like blur and noise", async () => {
    const token = await realToken();
    const { rgba, size } = render(token, 5, { blur: true, noise: 40 });
    expect(jsQR(rgba, size, size)?.data).toBe(token);
  });

  it("reads nothing from a blank frame and nothing wrong from a different code", async () => {
    const blank = new Uint8ClampedArray(200 * 200 * 4).fill(255);
    expect(jsQR(blank, 200, 200)).toBeNull();
    const other = render("https://example.com/menu", 6);
    const got = jsQR(other.rgba, other.size, other.size)?.data;
    expect(got).toBe("https://example.com/menu");       // decoded faithfully...
    expect(looksLikeTicket(got!)).toBe(false);           // ...and then rejected by the gate, never sent as a scan
  });
});

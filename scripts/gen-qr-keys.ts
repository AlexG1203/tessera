// Generates an Ed25519 signing key pair for the Living Ticket and prints the env lines. Run: npm run keys:generate
import { exportPKCS8, exportSPKI, generateKeyPair } from "jose";

async function main() {
  const kid = process.argv[2] ?? "k1";
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519", extractable: true });
  const pkcs8 = await exportPKCS8(privateKey);
  const spki = await exportSPKI(publicKey);
  console.log(`QR_SIGNING_KID=${kid}`);
  console.log(`QR_SIGNING_PRIVATE_KEY_B64=${Buffer.from(pkcs8).toString("base64")}`);
  console.log(`QR_PUBLIC_KEYS_JSON=${JSON.stringify([{ kid, spki_b64: Buffer.from(spki).toString("base64"), not_after: null }])}`);
  console.error("\nKeep the PRIVATE key server-side only. Never commit it, never paste it into chat.");
}
main();

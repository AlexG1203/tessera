// Prints ready-to-paste Living Ticket tokens for the Door demo (blueprint scenario 3), so it can be run without a phone camera.
// Usage: npm run demo:tokens          (local or demo database only; refuses production)
import { Client } from "pg";
import { SignJWT, importPKCS8 } from "jose";

async function main() {
  const env = process.env;
  if (env.APP_ENV === "production") throw new Error("demo:tokens refuses to run in production");
  if (!env.SUPABASE_DB_URL || !env.QR_SIGNING_PRIVATE_KEY_B64) throw new Error("SUPABASE_DB_URL and QR_SIGNING_PRIVATE_KEY_B64 must be set (see .env.local)");
  const host = new URL(env.SUPABASE_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) throw new Error(`demo:tokens only runs against a local database, not ${host}`);
  const kid = env.QR_SIGNING_KID ?? "k1";
  const key = await importPKCS8(Buffer.from(env.QR_SIGNING_PRIVATE_KEY_B64, "base64").toString("utf8"), "EdDSA");

  const mint = (tid: string, eid: string, ver: number, ageSeconds = 0) => {
    const iat = Math.floor(Date.now() / 1000) - ageSeconds;
    return new SignJWT({ tid, eid, ver }).setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid }).setIssuer("tessera").setAudience("tessera-door")
      .setIssuedAt(iat).setExpirationTime(iat + 60).sign(key);
  };

  const c = new Client({ connectionString: env.SUPABASE_DB_URL });
  await c.connect();
  try {
    const one = async (email: string, slug: string, status?: string) =>
      (await c.query(
        `select t.id, t.event_id, t.credential_version, t.code, t.attendee_name from tickets t join profiles p on p.id = t.owner_id join events e on e.id = t.event_id
          where p.email = $1 and e.slug = $2 ${status ? "and t.status = $3" : ""} order by t.issued_at limit 1`, status ? [email, slug, status] : [email, slug])).rows[0];
    const maya = await one("maya@demo.tessera.test", "nocturne-warehouse-07", "valid");
    const luca = await one("luca@demo.tessera.test", "nocturne-warehouse-07", "valid");
    const radu = await one("radu@seed.demo.test", "nocturne-warehouse-07", "refunded");
    const other = (await c.query(`select t.id, t.event_id, t.credential_version from tickets t join events e on e.id = t.event_id where e.slug <> 'nocturne-warehouse-07' and t.status = 'valid' order by t.issued_at limit 1`)).rows[0];
    const nocturne = (await c.query("select id from events where slug = 'nocturne-warehouse-07'")).rows[0]?.id;
    if (!maya || !luca || !radu || !other || !nocturne) throw new Error("the demo world is not seeded: run npm run seed:reset first");

    const out: Array<[string, string, string]> = [
      ["1. VALID: Maya's ticket (green: Maya R., General Admission)", `${maya.attendee_name} ${maya.code}`, await mint(maya.id, maya.event_id, maya.credential_version)],
      ["2. DUPLICATE: scan #1 again (red: Already entered, with the first scan time)", "same as 1", ""],
      ["3. EXPIRED: Luca's ticket, 70 seconds old (amber: Code expired)", `${luca.attendee_name} ${luca.code}`, await mint(luca.id, luca.event_id, luca.credential_version, 70)],
      ["4. REFUNDED: Radu's ticket (red: Refunded or cancelled ticket)", `${radu.attendee_name} ${radu.code}`, await mint(radu.id, radu.event_id, radu.credential_version)],
      ["5. WRONG EVENT: a ticket of another event (amber: Wrong event)", "another event", await mint(other.id, other.event_id, other.credential_version)],
      ["6. FRESH for Luca: find by name in Lookup and let in manually (lead only, reason required)", `${luca.attendee_name} ${luca.code}`, await mint(luca.id, luca.event_id, luca.credential_version)],
    ];
    console.log(`Door URL: /door/${nocturne}   (sign in as tudor@nocturne.demo.test)\n`);
    for (const [label, who, token] of out) { console.log(`# ${label}\n#   ${who}`); if (token) console.log(token); console.log(); }
    console.log("Tokens live for 60 seconds. Paste #1 quickly, then #2 (the same token). Re-run this script for fresh ones.");
  } finally {
    await c.end();
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });

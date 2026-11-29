// Tiny helper: run SQL against SUPABASE_DB_URL and print the rows as JSON. Dev tool only.
import { Client } from "pg";

async function main() {
  const sql = process.argv.slice(2).join(" ");
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  try {
    const r = await c.query(sql);
    const rs = Array.isArray(r) ? r : [r];
    for (const x of rs) console.log(JSON.stringify(x.rows));
  } finally {
    await c.end();
  }
}

main().catch((e) => {
  console.error("SQL ERROR:", e.message);
  process.exit(1);
});

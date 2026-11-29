import { Client } from "pg";
import { report, runAssertions } from "./assertions";

// `npm run seed:assert`: check the current database against the blueprint without changing anything.
async function main() {
  const c = new Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  try {
    const results = await runAssertions(c);
    console.log(report(results));
    if (results.some((r) => !r.ok)) process.exit(1);
    console.log("\nall seed assertions pass");
  } finally {
    await c.end();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

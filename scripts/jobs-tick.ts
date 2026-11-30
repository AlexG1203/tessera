// Runs the three scheduled jobs once against a RUNNING app: `npm run jobs:tick` (the app must be up, for example `npm run build && npx next start`).
// A stand-in for the platform scheduler during local work and demos. It reads CRON_SECRET from the environment and never prints it.
const base = process.env.JOBS_BASE_URL ?? process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const secret = process.env.CRON_SECRET;

async function main() {
  if (!secret) throw new Error("CRON_SECRET is not set (see .env.local)");
  for (const job of ["expire-holds", "retry-refunds", "reconcile"]) {
    const res = await fetch(`${base}/api/internal/${job}`, { method: "POST", headers: { authorization: `Bearer ${secret}` } }).catch((e) => { throw new Error(`could not reach ${base}: ${(e as Error).message}`); });
    const body = await res.json().catch(() => ({}));
    console.log(`${job.padEnd(14)} ${res.status} ${JSON.stringify(body)}`);
    if (!res.ok) process.exitCode = 1;
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });

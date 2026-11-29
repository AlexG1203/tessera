import { Client } from "pg";

/**
 * Run `n` copies of a task on `n` SEPARATE database connections, released together by a barrier.
 * This is what makes concurrency tests meaningful: a single connection cannot race with itself.
 */
export async function runConcurrently<T>(
  n: number,
  task: (c: Client, i: number) => Promise<T>,
): Promise<PromiseSettledResult<T>[]> {
  const url = process.env.SUPABASE_DB_URL!;
  const clients = await Promise.all(
    Array.from({ length: n }, async () => {
      const c = new Client({ connectionString: url });
      await c.connect();
      return c;
    }),
  );
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  try {
    const running = clients.map(async (c, i) => {
      await gate; // everyone waits here
      return task(c, i);
    });
    // Give every task a tick to reach the gate, then open it.
    await new Promise((r) => setTimeout(r, 25));
    release();
    return await Promise.allSettled(running);
  } finally {
    await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  }
}

export function pgCode(r: PromiseRejectedResult): string | undefined {
  return (r.reason as { code?: string }).code;
}
export function pgMessage(r: PromiseRejectedResult): string {
  return (r.reason as { message?: string }).message ?? String(r.reason);
}

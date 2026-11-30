// `npm run proof`: reset the demo world, run the three scenarios, reset again, run them again. Both passes must be green.
// Local database only (the seed refuses anything else). Needs a production build: run `npm run build` first.
import { spawnSync } from "node:child_process";

const run = (label: string, cmd: string, args: string[]) => {
  console.log(`\n=== ${label}`);
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) { console.error(`\nPROOF FAILED at: ${label}`); process.exit(r.status ?? 1); }
};

for (const pass of [1, 2]) {
  run(`pass ${pass}: reset the demo world`, "npm", ["run", "seed:reset", "--silent"]);
  run(`pass ${pass}: scenarios 1, 2 and 3`, "node", ["--env-file=.env.local", "node_modules/@playwright/test/cli.js", "test", "--config=playwright.proof.config.ts"]);
}
console.log("\nPROOF PASSED: all three scenarios passed twice, each time from a freshly reset demo world.");

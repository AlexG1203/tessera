import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: { globalSetup: ["./tests/helpers/global-setup.ts"], environment: "node", include: ["tests/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 180_000 },
  resolve: { alias: { "@": path.resolve(__dirname, "src"), "server-only": path.resolve(__dirname, "tests/helpers/server-only-stub.ts") } },
});

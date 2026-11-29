import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Server-only modules that must never be reachable from client bundles (blueprint §11 security).
const SERVER_ONLY = [
  { group: ["@/lib/supabase/admin"], message: "Service-role client is server only." },
  { group: ["@/lib/tokens/sign", "@/lib/tokens/keys"], message: "QR signing keys are server only." },
  { group: ["@/lib/payments/stripe"], message: "Stripe secret client is server only." },
  { group: ["@/lib/ask/model"], message: "Anthropic client is server only." },
  { group: ["@/lib/config/env"], message: "Server env is server only; use public-config in the UI." },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Client-facing code: components, features and client-side hooks.
    files: ["src/components/**/*.{ts,tsx}", "src/features/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: SERVER_ONLY }] },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "node_modules/**"]),
]);

export default eslintConfig;

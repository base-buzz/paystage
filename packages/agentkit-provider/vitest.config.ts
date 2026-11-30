import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["tests/**/*.test.ts"] },
  resolve: {
    alias: {
      // The real AgentKit is a peer dependency, not installed in this workspace. Tests exercise the
      // override against a fixture that reproduces its shape and the exact body of
      // `createX402Client` from 0.10.4; `tests/real-agentkit.test.ts` runs the same assertions
      // against the published package whenever it is installed (skipped otherwise).
      "@coinbase/agentkit": new URL("./tests/fixtures/agentkit.ts", import.meta.url).pathname,
    },
  },
});

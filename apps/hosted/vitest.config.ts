import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    /**
     * 84 test files spawn 84 workers, and several tests drive a route through the
     * in-process app; under that load vitest's 5s default is a coin flip.
     * Measured 2026-12-26 on origin/main: 2 of 2 runs failed a different file
     * under CPU load with `TestTimeoutError`, never an assertion, while the
     * suite is green in isolation. A timeout budget is not an acceptance
     * criterion, so it is raised here rather than a test being skipped.
     */
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

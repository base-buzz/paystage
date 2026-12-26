import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // Components use the automatic JSX runtime (as Next does); without this, rendering one in a test fails on a
  // missing `React` global that the app never needs.
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.mjs", "src/**/*.test.ts"],
    /**
     * 325 test files spawn 325 workers; under that load a test that shells out
     * (`spawnSync` in numeric-boundary, a dynamic import in market-observatory)
     * can exceed vitest's 5s default while the suite is otherwise green. The
     * failure was a timeout, never an assertion (measured 2026-12-26 on
     * origin/main: 1 of 4 full runs, different file each time). A timeout budget
     * is not an acceptance criterion, so it is raised here rather than a test
     * being marked flaky or skipped.
     */
    testTimeout: 30_000,
    /** The same load applies to `beforeAll` hooks, which import a route module each. */
    hookTimeout: 30_000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});

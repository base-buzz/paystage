import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { include: ["tests/**/*.test.ts"] },
  resolve: {
    alias: {
      // The real SDK is not a dependency. The composition test stands in for its one public
      // signing step so the ordering proof does not install px402's runtime (row #399).
      "@prxvt/sdk": fileURLToPath(new URL("./tests/stubs/prxvt-sdk.ts", import.meta.url)),
    },
  },
});

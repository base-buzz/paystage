import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { PUBLISHED_PACKAGES } from "@/lib/packages";

/**
 * The page's package list is the release list, not a copy that drifts.
 *
 * `release.yml` publishes every workspace package whose manifest is not `private`. If someone publishes
 * a new adapter, or a private package is made public, this test fails before the page can leave it out.
 */
const PACKAGES_DIR = join(__dirname, "..", "..", "..", "packages");

function publishedWorkspacePackages(): string[] {
  const names: string[] = [];
  for (const entry of readdirSync(PACKAGES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      const manifest = JSON.parse(readFileSync(join(PACKAGES_DIR, entry.name, "package.json"), "utf8")) as {
        name?: unknown;
        private?: unknown;
      };
      if (typeof manifest.name === "string" && manifest.private !== true) names.push(manifest.name);
    } catch {
      // A directory without a manifest is not a package; the release list cannot include it either.
    }
  }
  return names.sort();
}

describe("the published package list", () => {
  it("has exactly the packages the workspace would publish", () => {
    expect([...PUBLISHED_PACKAGES].sort()).toEqual(publishedWorkspacePackages());
  });

  it("is the 20 packages the workspace publishes", () => {
    expect(PUBLISHED_PACKAGES).toHaveLength(20);
  });

  it("has no duplicates", () => {
    expect(new Set(PUBLISHED_PACKAGES).size).toBe(PUBLISHED_PACKAGES.length);
  });
});

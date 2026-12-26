/**
 * #1824 — the `paystage.provenance` JSON Schema is served publicly at its canonical URL and both
 * committed copies agree with the spec block.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import CONSOLE_SCHEMA from "../src/lib/paystage-provenance-1.schema.json";
import { GET as schemaGET } from "../src/app/specs/paystage-provenance-1.schema.json/route";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(APP_ROOT, "../..");

function specSchema(): Record<string, unknown> {
  const markdown = readFileSync(join(REPO_ROOT, "docs/specs/provenance-extension.md"), "utf8");
  const match = /##\s+JSON Schema\s*\n[\s\S]*?```json\n([\s\S]*?)```/.exec(markdown);
  expect(match, "spec has no JSON Schema block").toBeTruthy();
  return JSON.parse(match![1]!) as Record<string, unknown>;
}

describe("#1824 paystage.provenance JSON Schema", () => {
  it("serves the schema at /specs/paystage-provenance-1.schema.json", async () => {
    const res = await schemaGET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/schema+json");
    const served = (await res.json()) as Record<string, unknown>;
    expect(served).toEqual(CONSOLE_SCHEMA);
    expect(served.$id).toBe("https://paystage.xyz/specs/paystage-provenance-1.schema.json");
    expect(served.required).toEqual(["source", "datasetVersion", "as_of", "snapshotId"]);
    expect(served.additionalProperties).toBe(false);
  });

  it("keeps the apex copy, the hosted copy and the spec block identical", () => {
    const hosted = JSON.parse(
      readFileSync(join(REPO_ROOT, "apps/hosted/src/paystage-provenance-1.schema.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(CONSOLE_SCHEMA).toEqual(hosted);
    expect(CONSOLE_SCHEMA).toEqual(specSchema());
  });
});

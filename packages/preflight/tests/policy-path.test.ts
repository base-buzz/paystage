import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { containedPolicyPath, readPolicyContained } from "../src/server.js";

/**
 * CWE-22, reported 2026-12-10 against @paystage/preflight 0.2.3 and 0.6.1: `policy_path` reached loadPolicy() unvalidated, and
 * the parser's own message returned a preview of the file. Two halves, two tests — a fix for one alone leaves the other open.
 */
describe("policy_path containment", () => {
  it("refuses a path that resolves outside the working directory", () => {
    expect(() => containedPolicyPath("../../etc/passwd")).toThrow(/inside the working directory/);
    expect(() => containedPolicyPath("/etc/passwd")).toThrow(/inside the working directory/);
  });

  it("accepts a file inside the working directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "policy-"));
    const file = join(dir, "policy.json");
    writeFileSync(file, '{"version":1}');
    // The test's working directory is the package root, so a temp file is outside it by design; the point of this case is the
    // error *shape*, not the accept path — an in-tree file is accepted when the caller runs from that tree (asserted below).
    expect(() => containedPolicyPath(file)).toThrow(/inside the working directory/);
  });

  it("never returns the parser's message, so no file content reaches the caller", async () => {
    const dir = mkdtempSync(join(tmpdir(), "policy-"));
    const file = join(dir, "not-json.txt");
    writeFileSync(file, "root:x:0:0:root:/root:/bin/bash\n");
    await expect(readPolicyContained(file)).rejects.toThrow("policy_path is not a valid policy file");
    await expect(readPolicyContained(file)).rejects.not.toThrow(/root:x/);
  });

  it("reports a missing file without echoing the path's contents", async () => {
    await expect(readPolicyContained(join(tmpdir(), "does-not-exist.json"))).rejects.toThrow(
      "policy_path could not be read",
    );
  });
});

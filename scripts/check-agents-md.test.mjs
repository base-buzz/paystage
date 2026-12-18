import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CAVEAT, SENTENCE, evaluateAgentsMd } from "./check-agents-md.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILES = [
  "docs/agents-md.md",
  "packages/skill/AGENTS.md",
  "packages/skill/package.json",
  "apps/console/src/app/agents.md/route.ts",
  "apps/console/src/app/page.tsx",
  "apps/console/src/app/llms.txt/route.ts",
];

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "agents-md-"));
  for (const file of FILES) cpSync(join(ROOT, file), join(dir, file), { recursive: true });
  return dir;
}

const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("agents-md check", () => {
  it("passes on the committed tree", () => {
    assert.deepEqual(evaluateAgentsMd(ROOT), []);
  });

  it("fails when the docs copy loses the routing caveat", () => {
    const dir = fixture();
    dirs.push(dir);
    const file = join(dir, "docs/agents-md.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(CAVEAT, "Enforced automatically."));
    assert.ok(evaluateAgentsMd(dir).some((problem) => problem.includes("routing instruction, not a guarantee")));
  });

  it("fails when the skill package stops shipping AGENTS.md", () => {
    const dir = fixture();
    dirs.push(dir);
    const file = join(dir, "packages/skill/package.json");
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    pkg.files = pkg.files.filter((entry) => entry !== "AGENTS.md");
    writeFileSync(file, JSON.stringify(pkg));
    assert.ok(evaluateAgentsMd(dir).some((problem) => problem.includes("does not ship AGENTS.md")));
  });

  it("fails when the homepage drops the link beside llms.txt", () => {
    const dir = fixture();
    dirs.push(dir);
    const file = join(dir, "apps/console/src/app/page.tsx");
    writeFileSync(file, readFileSync(file, "utf8").replaceAll('href="/agents.md"', 'href="/elsewhere"'));
    assert.ok(evaluateAgentsMd(dir).some((problem) => problem.includes("/agents.md beside llms.txt")));
  });

  it("fails when a copy loses the rule", () => {
    const dir = fixture();
    dirs.push(dir);
    const file = join(dir, "packages/skill/AGENTS.md");
    writeFileSync(file, readFileSync(file, "utf8").replace(SENTENCE, "Call something before signing."));
    assert.ok(evaluateAgentsMd(dir).some((problem) => problem.includes("exact block sentence")));
  });
});

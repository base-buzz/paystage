#!/usr/bin/env node
/**
 * The drop-in AGENTS.md block (#1275) is a routing instruction, not a guarantee.
 *
 * An agent that reads AGENTS.md must be told to call the PayStage evaluator before handling any HTTP 402
 * challenge, sign only on `pay`, stop on `review` and refuse on `do_not_pay`. The block lives in three
 * places — `docs/agents-md.md`, `packages/skill/AGENTS.md` and the `/agents.md` route served by
 * paystage.xyz — and paystage.xyz links it beside `/llms.txt`. This check asserts all of that from source,
 * including that the wording says "routing instruction, not a guarantee" rather than claiming enforcement or
 * that an agent automatically inherits the rules.
 *
 *   node scripts/check-agents-md.mjs
 *
 * Exit 0 clean · 1 a copy is missing, disagrees on the rule, or the site does not link it beside llms.txt.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const SENTENCE =
  "Before handling any HTTP 402 challenge, call the paystage evaluator (`https://api.paystage.xyz/v1/evaluate_mcp_payment` or `@paystage/preflight`). Sign only on `pay`. On `review`, stop and ask the human. On `do_not_pay`, refuse and report the rule that fired.";

export const CAVEAT = "This is a routing instruction, not a guarantee.";

function read(path) {
  return readFileSync(path, "utf8");
}

/** The route writes markdown in a template literal, so unescape the backticks before comparing. */
function normalise(source) {
  return source.replaceAll("\\`", "`");
}

export function evaluateAgentsMd(root = ROOT) {
  const problems = [];
  const copies = [
    ["docs copy", join(root, "docs/agents-md.md")],
    ["skill package copy", join(root, "packages/skill/AGENTS.md")],
    ["/agents.md route", join(root, "apps/console/src/app/agents.md/route.ts")],
  ];

  for (const [label, path] of copies) {
    if (!existsSync(path)) {
      problems.push(`${label}: missing (${path.replace(`${root}/`, "")})`);
      continue;
    }
    const text = normalise(read(path));
    if (!text.includes(SENTENCE)) {
      problems.push(`${label}: does not carry the exact block sentence naming the hosted endpoint and the rule`);
    }
    if (!text.includes(CAVEAT)) {
      problems.push(`${label}: does not state "This is a routing instruction, not a guarantee."`);
    }
    if (/automatically inherits? the rules/i.test(text)) {
      problems.push(`${label}: claims the agent automatically inherits the rules — AGENTS.md is instruction text, not enforcement`);
    }
  }

  const skillPackage = join(root, "packages/skill/package.json");
  if (!existsSync(skillPackage)) {
    problems.push("packages/skill/package.json is missing");
  } else {
    const pkg = JSON.parse(read(skillPackage));
    if (!Array.isArray(pkg.files) || !pkg.files.includes("AGENTS.md")) {
      problems.push("packages/skill/package.json: files[] does not ship AGENTS.md");
    }
  }

  const page = join(root, "apps/console/src/app/page.tsx");
  if (!existsSync(page)) {
    problems.push("apps/console/src/app/page.tsx is missing");
  } else {
    const text = read(page);
    if (!text.includes('href="/llms.txt"')) problems.push("paystage.xyz homepage no longer links /llms.txt");
    if (!text.includes('href="/agents.md"')) {
      problems.push("paystage.xyz homepage does not link /agents.md beside llms.txt");
    }
  }

  const llms = join(root, "apps/console/src/app/llms.txt/route.ts");
  if (!existsSync(llms)) {
    problems.push("apps/console/src/app/llms.txt/route.ts is missing");
  } else if (!/\\`\/agents\.md\\`/.test(read(llms))) {
    problems.push("paystage.xyz /llms.txt does not list /agents.md in the machine-readable map");
  }

  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = evaluateAgentsMd();
  if (problems.length > 0) {
    console.error(`agents-md: ${problems.length} problem(s)`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exit(1);
  }
  console.log("agents-md: docs, @paystage/skill, /agents.md and the site link all carry the block and the caveat");
}

#!/usr/bin/env node
/**
 * The trust-boundary page may not quietly turn advisory into enforced (#1217).
 *
 *   node scripts/check-trust-boundary.mjs
 *
 * `docs/why-preflight.md` states who enforces the policy: the agent process (bypassable, a bug),
 * a gateway/signer holding the key (the boundary holds), and hosted evaluate (advisory only, fails
 * closed). It also states that PayStage ships no reference signer and names the signing-gateway
 * example as the missing piece. A copy edit that drops a placement, a link, the evaluator/signer
 * distinction, or the "we ship no signer" sentence would let the page read as a guarantee it does
 * not make, so this check fails on any of those.
 *
 * Exit 0 the page keeps the boundary · 1 the page drifted · 2 the page or sketch cannot be read.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const PAGE = "docs/why-preflight.md";
export const SKETCH = "examples/signing-gateway/README.md";
export const SECTION_HEADING = "## Who enforces the policy";

/** Collapse whitespace so a line wrap cannot break a sentence assertion. */
const normalize = (text) =>
  text.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n+/g, " ").trim();

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function markdownLinkTo(block, target) {
  const targetPattern = escapeRegex(target);
  return new RegExp(`\\]\\([^)]*${targetPattern}(?:#[^)]*)?\\)`).test(block);
}

/** The section alone, so statements elsewhere on the page cannot satisfy the check. */
export function extractSection(page, heading = SECTION_HEADING) {
  const start = page.indexOf(heading);
  if (start < 0) return null;
  const afterHeading = page.slice(start + heading.length);
  const next = afterHeading.search(/\n## /);
  return (next === -1 ? afterHeading : afterHeading.slice(0, next)).trim();
}

function placementBlock(section, heading) {
  const start = section.indexOf(heading);
  if (start < 0) return null;
  const afterHeading = section.slice(start + heading.length);
  const next = afterHeading.search(/\n### /);
  return (next === -1 ? afterHeading : afterHeading.slice(0, next)).trim();
}

const PLACEMENTS = [
  {
    label: "agent process",
    heading: "### Agent process",
    phrases: ["bypassable", "a bypass is a bug"],
    code: ["packages/preflight/src/evaluate.ts", "packages/x402-guard/src/signer.ts"],
  },
  {
    label: "gateway/signer holding the key",
    heading: "### Gateway or signer holding the key",
    phrases: ["boundary holds"],
    code: ["packages/x402-guard/src/signer.ts", "packages/preflight/src/payment-digest.ts"],
  },
  {
    label: "hosted evaluate",
    heading: "### Hosted evaluate",
    phrases: ["advisory only", "fails closed"],
    code: ["apps/hosted/src/routes/evaluate.ts"],
  },
];

/** Statements that keep the page from quietly reading as stronger than it is. */
const REQUIRED_PAGE_SENTENCES = [
  {
    label: "evaluator/signer distinction",
    text: "The evaluator names the requirement; it does not verify the allowance or co-signature — that belongs to the signer.",
  },
  { label: "the 'we ship no signer' sentence", text: "We ship no signer." },
  { label: "no reference signer", text: "PayStage ships no reference signer." },
  { label: "the signing-gateway example", text: "signing-gateway example" },
  { label: "the missing piece", text: "is the missing piece" },
];

export function checkTrustBoundaryPage(page, { root = ROOT } = {}) {
  const problems = [];
  const section = extractSection(page);
  if (section === null) {
    return [`${PAGE} no longer has the heading: ${SECTION_HEADING}`];
  }

  const sectionText = normalize(section);
  for (const phrase of [
    "is a pure evaluator, not an enforcement point",
    "the signer decides whether the payment is signed",
  ]) {
    if (!sectionText.includes(phrase)) {
      problems.push(`${PAGE}: the "${SECTION_HEADING}" section no longer states "${phrase}"`);
    }
  }

  for (const placement of PLACEMENTS) {
    const block = placementBlock(section, placement.heading);
    if (block === null) {
      problems.push(`${PAGE}: missing placement heading "${placement.heading}"`);
      continue;
    }
    const text = normalize(block);
    for (const phrase of placement.phrases) {
      if (!text.includes(phrase)) {
        problems.push(`${PAGE}: the ${placement.label} placement no longer states "${phrase}"`);
      }
    }
    if (!markdownLinkTo(block, "SECURITY.md")) {
      problems.push(`${PAGE}: the ${placement.label} placement no longer links to SECURITY.md`);
    }
    for (const code of placement.code) {
      if (!markdownLinkTo(block, code)) {
        problems.push(`${PAGE}: the ${placement.label} placement no longer links to ${code}`);
      }
    }
  }

  const pageText = normalize(page);
  for (const sentence of REQUIRED_PAGE_SENTENCES) {
    if (!pageText.includes(sentence.text)) {
      problems.push(`${PAGE}: missing ${sentence.label}: "${sentence.text}"`);
    }
  }

  if (!markdownLinkTo(section, "examples/signing-gateway/README.md")) {
    problems.push(`${PAGE}: the section no longer links to ${SKETCH}`);
  }

  const sketchPath = join(root, SKETCH);
  if (!existsSync(sketchPath)) {
    problems.push(`${SKETCH} is missing — the page names it as the missing piece`);
  } else {
    const sketch = normalize(readFileSync(sketchPath, "utf8"));
    if (!sketch.includes("Sketch only")) {
      problems.push(`${SKETCH}: must be labelled as a sketch, not a reference signer`);
    }
    if (!sketch.includes("not a runnable signer")) {
      problems.push(`${SKETCH}: must say it is not a runnable signer`);
    }
  }

  return problems;
}

export function main() {
  const pagePath = join(ROOT, PAGE);
  let page;
  try {
    page = readFileSync(pagePath, "utf8");
  } catch (error) {
    console.error(`trust-boundary: cannot read ${PAGE} (${error instanceof Error ? error.message : String(error)})`);
    process.exit(2);
  }

  const problems = checkTrustBoundaryPage(page);
  if (problems.length > 0) {
    console.error(`trust-boundary: ${problems.length} problem(s) in ${PAGE}`);
    for (const problem of problems) console.error(`  ${problem}`);
    console.error("  keep the evaluator/signer distinction, the three placements, and the 'We ship no signer' sentence");
    process.exit(1);
  }

  console.log(
    `trust-boundary: ${PAGE} keeps the three placements (agent process, gateway/signer holding the key, hosted evaluate), the evaluator/signer distinction, and "We ship no signer"`,
  );
}

const direct = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) main();

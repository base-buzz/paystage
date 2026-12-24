#!/usr/bin/env node
/**
 * #1217: docs/why-preflight.md keeps the trust boundary honest.
 *
 * The page says the policy is evaluated before signing, and the signer is what enforces it. A copy edit
 * could quietly turn the hosted advisory into an enforcement claim, or drop the sentence that PayStage
 * ships no reference signer. This check quotes the exact phrases below, so the page has to keep the
 * evaluator/signer distinction, the three placements, and the "no reference signer" sentence.
 *
 *   node scripts/check-why-preflight.mjs
 *
 * Exit 0 clean · 1 a required phrase or link is missing · 2 the page could not be read.
 * The check is static and offline; `checkWhyPreflight` is exported so the test can prove both sides.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const PAGE = "docs/why-preflight.md";
export const SECTION = "## Who enforces the policy";

/**
 * Phrases the page must contain, quoted verbatim from docs/why-preflight.md. Each carries why losing it
 * would change the meaning a reader takes away, not just the wording.
 */
export const REQUIRED_PHRASES = [
  {
    text: "The policy is evaluated before signing, but the signer is what enforces it.",
    why: "the evaluator/signer distinction",
  },
  {
    text: "**Agent process — bypassable, and a bypass is a bug.**",
    why: "placement (a): the agent-process check is bypassable and a bypass is a bug",
  },
  {
    text: "**Gateway or signer holding the key — the boundary holds.**",
    why: "placement (b): the key-holding boundary holds",
  },
  {
    text: "**Hosted evaluate — advisory only, and it fails closed.**",
    why: "placement (c): the hosted evaluate is advisory and fails closed",
  },
  {
    text: "PayStage ships no reference signer.",
    why: "the no-reference-signer sentence",
  },
  {
    text: "the signing-gateway example",
    why: "names the missing reference piece",
  },
];

/**
 * Links the section must keep. SECURITY.md appears once per placement, so a missing placement cannot
 * hide behind the other two still being linked.
 */
export const REQUIRED_LINKS = [
  { needle: "../SECURITY.md", minimum: 3, why: "each placement must link SECURITY.md" },
  { needle: "../packages/preflight/src/evaluate.ts", minimum: 1, why: "the evaluator code" },
  { needle: "../packages/x402-guard/src/signer.ts", minimum: 1, why: "the signer-side adapter" },
  { needle: "../apps/hosted/src/routes/evaluate.ts", minimum: 1, why: "the hosted evaluate route" },
  { needle: "../apps/hosted/SLO.md", minimum: 1, why: "the hosted SLO's evaluate/does-not-settle statement" },
  { needle: "](signing-gateway.md)", minimum: 1, why: "the signing-gateway sketch" },
];

/** Collapse wrapping whitespace so a rewrap does not fail a phrase, while the words still have to be there. */
const flatten = (text) => text.replace(/\s+/g, " ");

export function checkWhyPreflight(text) {
  const problems = [];
  const sectionStart = text.indexOf(SECTION);
  if (sectionStart < 0) {
    problems.push(`missing required section heading: ${SECTION}`);
  }
  const sectionEnd = sectionStart < 0 ? -1 : text.indexOf("\n## ", sectionStart + SECTION.length);
  const section = flatten(
    sectionStart < 0 ? "" : sectionEnd < 0 ? text.slice(sectionStart) : text.slice(sectionStart, sectionEnd),
  );

  for (const { text: phrase, why } of REQUIRED_PHRASES) {
    if (!section.includes(phrase)) problems.push(`missing phrase (${why}): "${phrase}"`);
  }
  for (const { needle, minimum, why } of REQUIRED_LINKS) {
    const count = section.split(needle).length - 1;
    if (count < minimum) {
      problems.push(`missing link (${why}): expected at least ${minimum} "${needle}", found ${count}`);
    }
  }
  return problems;
}

function main() {
  let text;
  try {
    text = readFileSync(join(ROOT, PAGE), "utf8");
  } catch (error) {
    console.error(`why-preflight: cannot read ${PAGE}: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const problems = checkWhyPreflight(text);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`FAIL ${problem}`);
    console.error(
      "\nwhy-preflight: the trust-boundary section lost a required phrase or link. " +
        "The evaluator returns a verdict; the signer enforces it; PayStage ships no reference signer.",
    );
    return 1;
  }
  console.log(
    `why-preflight: clean — ${PAGE} keeps the evaluator/signer distinction, the three placements and the no-reference-signer sentence`,
  );
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}

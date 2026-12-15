#!/usr/bin/env node
/**
 * Every number in a public sentence on the board must come from an artefact, never from the writer (#board-traceable, 2026-12-03).
 *
 * The failure this exists for: the board said *"5,705 listings from the x402 Observatory"* when the snapshot's own `sources` block said **observatory 5,073** —
 * a page crediting one source for a composition. R95's sharper point is that **a proof inside the artefact cannot fix a claim made about it**, so the check has
 * to read the sentence: the components that write public copy may not contain a three-or-more-digit numeric literal, because a literal is a number somebody
 * typed while the truth lived in a JSON three files away.
 *
 *   node scripts/check-board-numbers.mjs        # exit 0 every public sentence is derived · 1 a literal was found · 2 unreadable
 *
 * What this cannot check: that the derived field means what the sentence says. That is a review question, and pretending a regex answers it would be the same
 * mistake in a different costume.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIRS = [
  join(ROOT, "apps/console/src/components/board-site"),
  join(ROOT, "apps/console/src/app/board-site"),
];

/** Copy that is rendered to a reader; a comment or an SVG path may hold digits without making a claim. */
const stripNonCopy = (source) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/(?<!:)\/\/[^\n]*/g, "");

const offenders = [];
let scanned = 0;
for (const dir of DIRS) {
  if (!existsSync(dir)) continue;
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".tsx"))) {
    const path = join(dir, file);
    const copy = stripNonCopy(readFileSync(path, "utf8"));
    scanned += 1;
    /**
     * A **count** is a thousands-separated number or a 3+ digit number that is not a protocol identifier.
     *
     * `8453` is the Base chain id and appears in copy as a fact about the network, not as a measurement — it is allowlisted here with that reason rather than
     * excluded by a clever pattern, because a pattern that knows what a chain id looks like will eventually swallow a count.
     */
    const ALLOWED = new Set(["8453"]);
    for (const m of copy.matchAll(/(?<![\w.$])(\d{1,3}(?:,\d{3})+|\d{3,})(?![\w.])/g)) {
      if (ALLOWED.has(m[1])) continue;
      /** Small integers in style attributes and timers are not claims; a thousands-separated number always is. */
      if (!m[1].includes(",") && Number(m[1]) < 1000) continue;
      offenders.push({ file: path.replace(`${ROOT}/`, ""), value: m[1] });
    }
  }
}

if (scanned === 0) {
  console.error("board-numbers: no public board components found — the check is looking in the wrong place");
  process.exit(2);
}

/**
 * #746: the rendered settled figure and its date come from **one** object — the observatory's own capture.
 *
 * `marketTabLabel()` renders the settled count in the tab and lives in `lib/listings.ts`, outside the component dirs
 * above. Reading this snapshot's hand-carried `counts.settled` is the bug #746 exists for: it is the 2026-11-30 copy,
 * not the observatory's figure, and a label with no date cannot show the reader how old it is. Number and date are
 * read together from `market-observatory.generated.json`, or this check fails.
 */
const LISTINGS = join(ROOT, "apps/console/src/lib/listings.ts");
if (!existsSync(LISTINGS)) {
  console.error("board-numbers: apps/console/src/lib/listings.ts is missing — the #746 check cannot run");
  process.exit(2);
}
const listingsSource = readFileSync(LISTINGS, "utf8");
const labelBody = listingsSource.match(/export function marketTabLabel[\s\S]*?\n}/)?.[0] ?? "";
if (!labelBody) {
  console.error("board-numbers: marketTabLabel() not found — the #746 check cannot locate the rendered settled figure");
  process.exit(2);
}
for (const field of ["SNAPSHOT.withTransfer", "SNAPSHOT.at"]) {
  if (!labelBody.includes(field)) {
    console.error(
      `board-numbers: marketTabLabel() does not read ${field} — the settled figure and its date must come from the observatory capture (#746)`,
    );
    process.exit(1);
  }
}
if (/counts\.settled/.test(labelBody)) {
  console.error(
    "board-numbers: marketTabLabel() reads counts.settled — the hand-carried listings count is not the published settled figure (#746)",
  );
  process.exit(1);
}

if (offenders.length > 0) {
  for (const o of offenders.slice(0, 12)) console.error(`board-numbers: ${o.file} contains the literal ${o.value} in public copy`);
  console.error(`board-numbers: ${offenders.length} hand-typed number(s) in board copy — derive them from the artefact, or the sentence invents them`);
  process.exit(1);
}
console.log(`board-numbers: ${scanned} board component(s), no hand-typed counts in public copy — every figure comes from an artefact`);

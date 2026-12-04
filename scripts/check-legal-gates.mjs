#!/usr/bin/env node
/**
 * The release flow's legal checkpoint — the operator's consideration, made a gate rather than a good intention.
 *
 *   node scripts/check-legal-gates.mjs            # the same contract the release workflow uses
 *   node scripts/check-legal-gates.mjs --json
 *
 * **Exit 0** nothing outstanding · **10** a release blocker has no recorded decision · **11** outstanding but the config says `warn` · **2** the config is missing or
 * unreadable (never a pass: an unconfigured checkpoint answers nothing).
 *
 * **Why this file exists in the repo rather than in the ops tree.** The release workflow runs on a clean checkout of this repository, so the policy has to travel with
 * the code that is being released. `docs/legal-gates.json` is committed here and is the operator's to edit: `mode` (`block` or `warn`), the tag definitions, and
 * `release_blockers` — the questions that must be answered before a stable tag. Decisions are recorded in `docs/legal-decisions.jsonl` as
 * `{row, tag, verdict, by, at, scope}`, and a `restricted` verdict must carry its conditions, because "cleared with conditions" is the common answer and the conditions
 * are the part that matters.
 *
 * **The gate sits at release, not at build** — the operator's model (2026-12-02): contemplate licensing *after* the insights exist and *before* they reach a market, because by
 * then the question is specific ("these insights, from these sources") instead of abstract. Producing derived data is therefore never blocked by this check; publishing or
 * selling it is.
 *
 * A canary is not a promise to anyone; this gates stable tags. That distinction is in the config, not in the workflow, so the operator can change it without a code change.
 */
import { existsSync, readFileSync } from "node:fs";

const CONFIG = "docs/legal-gates.json";
const DECISIONS = "docs/legal-decisions.jsonl";
const JSON_OUT = process.argv.includes("--json");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

if (!existsSync(CONFIG)) fail(2, `check-legal-gates: no ${CONFIG} — an unconfigured checkpoint is not a clear one`);

let config;
try {
  config = JSON.parse(readFileSync(CONFIG, "utf8"));
} catch {
  fail(2, `check-legal-gates: ${CONFIG} is not readable JSON`);
}

const mode = config.mode === "warn" ? "warn" : "block";
const blockers = Array.isArray(config.release_blockers) ? config.release_blockers : [];

const decisions = existsSync(DECISIONS)
  ? readFileSync(DECISIONS, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean)
  : [];

/**
 * **A floor on the blocker list (2026-12-04, #752).** The blockers live in `docs/legal-gates.json`, and a list that lives in a file can shrink — by an edit, a
 * merge, or an accident — and this check would then report "0 release blocker(s), all with a recorded decision", which is true and is the opposite of
 * consent. So the config declares a `floor`, and a list shorter than the floor fails as a configuration error rather than passing as a clean run. **The
 * floor is a number the operator sets, not one we infer from the current list**, because inferring it would let the same shrinkage lower it silently.
 */
const floor = Number(config.floor ?? 0);
if (Number.isFinite(floor) && floor > 0 && blockers.length < floor) {
  fail(2, `check-legal-gates: ${blockers.length} release blocker(s) against a floor of ${floor} — the list shrank, which is not the same as the questions being answered`);
}

const answered = new Set(decisions.filter((d) => d?.row && d?.tag && d?.verdict).map((d) => `${d.row}:${String(d.tag).toLowerCase()}`));
const outstanding = blockers.filter((b) => !answered.has(`${b.row}:${String(b.tag).toLowerCase()}`));
const scoped = decisions.filter((d) => d.verdict === "restricted" && !d.scope);

if (scoped.length) {
  for (const d of scoped) console.error(`  #${d.row} is "restricted" with no scope — the conditions are the decision`);
  fail(2, "check-legal-gates: a conditional clearance without its conditions is not a clearance");
}

if (JSON_OUT) console.log(JSON.stringify({ mode, blockers: blockers.length, outstanding: outstanding.length, decisions: decisions.length }, null, 2));

if (outstanding.length === 0) {
  if (!JSON_OUT) console.log(`legal-gates: ${blockers.length} release blocker(s), all with a recorded decision (${decisions.length} on file)`);
  process.exit(0);
}

if (!JSON_OUT) {
  for (const b of outstanding) console.log(`  #${b.row}  ${b.tag}  — ${b.why ?? "no reason recorded"}`);
  console.log(`legal-gates: ${outstanding.length} release blocker(s) unconsidered — mode is "${mode}"`);
}

/**
 * **Exit 11 is not a pass.** Warn mode says the release proceeds and the operator has not considered the question; a caller that treats any non-zero as success would
 * miss exit 2 (unreadable) — which is why the workflow matches the codes explicitly rather than testing `-ne 0`.
 */
process.exit(mode === "block" ? 10 : 11);

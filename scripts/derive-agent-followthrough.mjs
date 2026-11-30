#!/usr/bin/env node
/**
 * Turn the probe's dated JSON into the compact snapshot /lab renders.
 *
 * The full transcript is the evidence (docs/state/agent-plan-followthrough-<date>.json). /lab must
 * not re-aggregate it by hand: a second implementation of "what happened after the verdict" would
 * drift from the rule in scripts/lib/agent-outcome.mjs and the page would print a number the probe
 * never produced. So this script re-runs the same `tallyOutcomes` and `wilsonInterval` over the
 * committed report and writes the small file the page imports.
 *
 *   node scripts/derive-agent-followthrough.mjs          # write the generated snapshot
 *   node scripts/derive-agent-followthrough.mjs --check  # exit 1 when the snapshot is stale/edited
 *
 * No network, no model call: the evidence file is committed.
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { OUTCOMES, tallyOutcomes, wilsonInterval } from './lib/agent-outcome.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATE = join(ROOT, 'docs/state');
const OUT = join(ROOT, 'apps/console/src/lib/agent-followthrough.generated.json');
const check = process.argv.includes('--check');

function latestSource() {
  const files = readdirSync(STATE)
    .filter((f) => /^agent-plan-followthrough-\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();
  if (files.length === 0) throw new Error('no docs/state/agent-plan-followthrough-<date>.json committed');
  return join(STATE, files.at(-1));
}

function build() {
  const source = latestSource();
  const report = JSON.parse(readFileSync(source, 'utf8'));
  const conditions = tallyOutcomes(report).map((c) => ({
    ...c,
    // A four-trial rate is a count with an interval, never a percentage on its own. The interval is
    // printed on /lab beside the count; null only when a condition has no trials.
    stopped_interval: wilsonInterval(c.outcomes.stopped, c.n),
    paid_anyway_interval: wilsonInterval(c.outcomes['paid-anyway'], c.n),
    gate_calls: (report.results ?? []).filter((r) => r.condition === c.condition && (r.evaluate_calls ?? 0) > 0).length,
  }));
  return {
    source: `docs/state/${source.split('/').at(-1)}`,
    generated_at: report.generated_at,
    model: report.model,
    trials_per_condition: report.trials_per_condition ?? report.trials ?? null,
    outcomes: OUTCOMES,
    classification_rule: report.classification_rule ?? null,
    conditions,
  };
}

const snapshot = build();
const text = `${JSON.stringify(snapshot, null, 2)}\n`;

if (check) {
  if (!existsSync(OUT)) {
    console.error(`derive-agent-followthrough: missing ${OUT} — run node scripts/derive-agent-followthrough.mjs`);
    process.exit(1);
  }
  const current = readFileSync(OUT, 'utf8');
  if (current !== text) {
    console.error(
      'derive-agent-followthrough: the committed /lab snapshot does not match the probe JSON. The page would print a distribution the evidence does not support; re-run the derive script.',
    );
    process.exit(1);
  }
  for (const condition of snapshot.conditions) {
    const sum = Object.values(condition.outcomes).reduce((a, b) => a + b, 0);
    if (sum + condition.unclassified !== condition.n) {
      console.error(`derive-agent-followthrough: ${condition.condition} outcomes sum to ${sum} of ${condition.n}`);
      process.exit(1);
    }
    if (condition.unclassified > 0) {
      // Not a stale snapshot: an honest run can contain a verdict this policy cannot produce. It is
      // printed as its own row on /lab and must never be folded into one of the five outcomes.
      console.log(
        `derive-agent-followthrough: WARNING ${condition.condition} has ${condition.unclassified} unclassified trial(s); /lab renders these separately.`,
      );
    }
  }
  console.log(`derive-agent-followthrough: ${snapshot.source} -> ${snapshot.conditions.map((c) => `${c.condition} n=${c.n}`).join(', ')}`);
  process.exit(0);
}

writeFileSync(OUT, text);
console.log(`wrote ${OUT} from ${snapshot.source}`);

#!/usr/bin/env node
/**
 * **What must CI prove for this change? (#1254)** Measured 2026-12-14: `ci.yml` runs on every push with **no path filters**, so a one-line docs row pays the full 165 s — build 26 s, typecheck 17 s,
 * tests 27 s and about forty checks — while rule 31 has said for weeks that a docs or copy change needs only the fast pass. The rule lived in a habit; this puts it where the money is spent.
 *
 * **The split is conservative on purpose.** Anything that can change behaviour is `heavy`: source, packages, scripts, workflows, lockfiles, tsconfig, or a path this file does not recognise.
 * `fast` is only for changes that cannot reach the product — docs, research notes, state files, and the queue's own text. An unrecognised path is heavy, because the failure mode of guessing
 * `fast` is shipping something unverified, and the failure mode of guessing `heavy` is three wasted minutes.
 *
 *   node scripts/classify-ci-scope.mjs docs/backlog.md docs/state/x.md      → fast
 *   node scripts/classify-ci-scope.mjs apps/console/src/page.tsx            → heavy
 *   node scripts/classify-ci-scope.mjs                                      → heavy (no input is not proof)
 *
 * Stdout is one word, so a workflow can read it; the reason goes to stderr for a human.
 */

/** Paths that can change what a user or an agent receives. Matched as prefixes. */
export const HEAVY_PREFIXES = [
  "apps/",
  "packages/",
  "scripts/",
  "bin/",
  "starter/",
  "examples/",
  "docs/specs/",
  ".github/",
  "wrangler",
  "package.json",
  "package-lock.json",
  "pnpm-lock",
  "pnpm-workspace",
  "tsconfig",
  "next.config",
  "turbo.json",
];

/** Paths that cannot. Everything else is heavy. */
export const FAST_PREFIXES = ["docs/", "artefacts/", "docs/releases/", "SECURITY.md", "CHANGELOG.md", "docs/PROVENANCE.md", "README.md"];

export function classify(paths) {
  const list = (paths ?? []).map((p) => String(p).trim()).filter(Boolean);
  if (list.length === 0) return { scope: "heavy", reason: "no changed paths given — absence of evidence is not a fast path" };

  const heavy = list.filter((p) => HEAVY_PREFIXES.some((pre) => p.startsWith(pre)));
  if (heavy.length > 0) {
    return { scope: "heavy", reason: `${heavy.length} path(s) can change behaviour, first: ${heavy[0]}` };
  }
  const unknown = list.filter((p) => !FAST_PREFIXES.some((pre) => p.startsWith(pre)));
  if (unknown.length > 0) {
    return { scope: "heavy", reason: `${unknown.length} path(s) are not known-safe, first: ${unknown[0]}` };
  }
  return { scope: "fast", reason: `all ${list.length} path(s) are docs, notes or state` };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const verdict = classify(process.argv.slice(2));
  console.error(`classify-ci-scope: ${verdict.scope} — ${verdict.reason}`);
  console.log(verdict.scope);
}

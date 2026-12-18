#!/usr/bin/env node
/**
 * #1211 — merge health on the admin Machine surface, as a guard.
 *
 * Fails (exit 1) when:
 *   - the committed merge-health snapshot has no base ref, or a base ref other than `origin/main`
 *     (a local `main` base is the stale-ref bug this panel exists to expose);
 *   - the snapshot's buckets, abandoned tail or sole-blocker table do not re-derive from its lane rows,
 *     or a lane conflicted on more than 10 files is not labelled `abandoned`;
 *   - the merge panel renders a figure without its base ref (a raw `<Figure` bypassing
 *     `MeasuredFigure`, no `assertMergeFigureBaseRef(baseRef)` guard, or a missing `data-base-ref`).
 *
 *   node scripts/check-admin-merge-health.mjs
 *   node scripts/check-admin-merge-health.mjs --json
 *   node scripts/check-admin-merge-health.mjs --root <dir>
 *
 * Static, no network, no clock. Exit 0 clean · 1 a violation · 2 unreadable root.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { assertMergeHealthRecord, REQUIRED_BASE_REF } from "./lib/merge-health.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const JSON_OUT = args.includes("--json");
const rootIndex = args.indexOf("--root");
const ROOT = rootIndex >= 0 && args[rootIndex + 1] ? resolve(args[rootIndex + 1]) : REPO_ROOT;

export const RULES = Object.freeze({
  BASE_REF: "base-ref",
  ABANDONED: "abandoned",
  PANEL_BASE_REF: "panel-base-ref",
  MERGE_HEALTH: "merge-health",
});

const ARTEFACT = "apps/console/src/lib/merge-health.generated.json";
const PANEL = "apps/console/src/components/admin/tabs/MergeHealthPanel.tsx";
const MACHINE_TAB = "apps/console/src/components/admin/tabs/MachineTab.tsx";

if (!existsSync(ROOT)) {
  console.error(`admin-merge-health: --root ${ROOT} is unreadable`);
  process.exit(2);
}

const hits = [];
const add = (rule, file, message) => hits.push({ rule, file, message });

const artefactPath = join(ROOT, ARTEFACT);
let record = null;
if (!existsSync(artefactPath)) {
  add(RULES.MERGE_HEALTH, ARTEFACT, "the merge-health snapshot is missing");
} else {
  try {
    record = JSON.parse(readFileSync(artefactPath, "utf8"));
  } catch (error) {
    add(RULES.MERGE_HEALTH, ARTEFACT, `the merge-health snapshot is not JSON: ${String(error?.message ?? error).split("\n")[0]}`);
  }
}

if (record) {
  if (!record.base || record.base.ref !== REQUIRED_BASE_REF) {
    add(
      RULES.BASE_REF,
      ARTEFACT,
      `merge figures must name base ref ${REQUIRED_BASE_REF}; got ${JSON.stringify(record.base?.ref)}`,
    );
  }
  try {
    assertMergeHealthRecord(record);
  } catch (error) {
    const message = String(error?.message ?? error);
    const rule = /base ref|origin\/main/.test(message)
      ? RULES.BASE_REF
      : /abandoned|mergeWork|classified/.test(message)
        ? RULES.ABANDONED
        : RULES.MERGE_HEALTH;
    add(rule, ARTEFACT, message);
  }
}

const panelPath = join(ROOT, PANEL);
if (!existsSync(panelPath)) {
  add(RULES.PANEL_BASE_REF, PANEL, "the merge-health panel is missing");
} else {
  const panel = readFileSync(panelPath, "utf8");
  if (/<Figure\b/.test(panel)) {
    add(RULES.PANEL_BASE_REF, PANEL, "renders a raw <Figure>; every merge figure must go through MeasuredFigure so it names its base ref");
  }
  if (!panel.includes("assertMergeFigureBaseRef(baseRef)")) {
    add(RULES.PANEL_BASE_REF, PANEL, "does not guard its base ref with assertMergeFigureBaseRef(baseRef)");
  }
  if (!panel.includes("data-base-ref={baseRef}")) {
    add(RULES.PANEL_BASE_REF, PANEL, "merge figures do not stamp data-base-ref={baseRef}");
  }
  if (!panel.includes("data-merge-figure=")) {
    add(RULES.PANEL_BASE_REF, PANEL, "no merge figure is rendered with a data-merge-figure marker");
  }
  const figures = panel.match(/<MeasuredFigure\b[\s\S]*?\/>/g) ?? [];
  if (figures.length === 0) {
    add(RULES.PANEL_BASE_REF, PANEL, "no MeasuredFigure is rendered");
  }
  for (const tag of figures) {
    if (!tag.includes("baseRef={baseRef}")) {
      add(RULES.PANEL_BASE_REF, PANEL, "a MeasuredFigure is rendered without baseRef={baseRef}");
    }
  }
  if (panel.includes('base: { ...') || /REQUIRED_BASE_REF\s*=\s*["']main["']/.test(panel)) {
    add(RULES.PANEL_BASE_REF, PANEL, "the panel invents or defaults a local main base ref");
  }
}

const tabPath = join(ROOT, MACHINE_TAB);
if (!existsSync(tabPath) || !readFileSync(tabPath, "utf8").includes("MergeHealthPanel")) {
  add(RULES.MERGE_HEALTH, MACHINE_TAB, "the Machine tab does not render MergeHealthPanel");
}

if (JSON_OUT) {
  console.log(JSON.stringify({ ok: hits.length === 0, hits, root: ROOT }, null, 2));
  process.exit(hits.length ? 1 : 0);
}

for (const hit of hits) console.error(`admin-merge-health: ${hit.file} [${hit.rule}] ${hit.message}`);
if (hits.length) {
  console.error(
    `admin-merge-health: ${hits.length} violation(s) — every merge figure must name its origin/main base ref, ` +
      "a lane conflicted on more than 10 files must be abandoned (not merge work), and the snapshot must re-derive.",
  );
  process.exit(1);
}
console.log(
  `admin-merge-health: ok — snapshot measured against ${record.base.ref}@${record.base.sha.slice(0, 12)}, ` +
    `${record.laneCount} lane branches, ${record.buckets.populated} non-empty, ${record.buckets.abandoned} abandoned, ` +
    "every merge figure names its base ref",
);

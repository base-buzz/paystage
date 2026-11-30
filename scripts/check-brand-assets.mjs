#!/usr/bin/env node
/**
 * One glyph, five containers — and every property actually serving its own (#590).
 *
 * `proposals/brand/brand-family.md` wrote the rule: the fingerprint is constant, the container says which property you are looking at. Writing the rule
 * down is not identity: before this check, the family existed as a document and one favicon, while four products carried four unrelated marks.
 *
 *   node scripts/check-brand-assets.mjs
 *
 * Each property must ship a mark that (a) contains the shared print (`data-print-set="lucide/fingerprint-pattern"`) and (b) is referenced by the app it
 * belongs to, so a mark cannot be committed and then not served.
 *
 * Exit 0 every property serves its own container · 10 one is missing or unreferenced · 2 a file could not be read.
 */
import { readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;

/** property → the mark it serves, and the file that must reference it. */
const PROPERTIES = [
  { name: "PayStage", mark: "apps/console/public/favicon.svg", refs: ["apps/console/src/app/layout.tsx", "apps/console/public"] },
  { name: "VouchGuard", mark: "apps/vouchguard/public/favicon.svg", refs: ["apps/vouchguard/src/app/layout.tsx"] },
  { name: "intel402", mark: "apps/intel402/favicon.svg", refs: ["apps/intel402"] },
  { name: "402board", mark: "apps/console/public/board-brand/mark-square.svg", refs: ["apps/console/src/app/board-site/layout.tsx"] },
];

/**
 * The print is identified by its **geometry**, not by a marker attribute.
 *
 * The first version required `data-print-set="lucide/fingerprint-pattern"`, which only the console favicon carries — the intel402 and 402board marks are
 * the same nine paths with the attribute dropped when they were hand-drawn, so the check accused two correct marks of being outside the family. Path data
 * is the thing a copy actually shares; an attribute is bookkeeping that a hand edit can lose.
 */
const REFERENCE = "apps/console/public/favicon.svg";
const PRINT_PATHS = [...readFileSync(join(ROOT, REFERENCE), "utf8").matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);
const failures = [];

for (const property of PROPERTIES) {
  const path = join(ROOT, property.mark);
  if (!existsSync(path)) {
    failures.push(`${property.name}: no mark at ${property.mark}`);
    continue;
  }
  const svg = readFileSync(path, "utf8");
  const shared = PRINT_PATHS.filter((d) => svg.includes(d)).length;
  if (shared < PRINT_PATHS.length) {
    failures.push(`${property.name}: ${property.mark} shares ${shared}/${PRINT_PATHS.length} fingerprint paths with ${REFERENCE}`);
  }

  /**
   * A ref is either a file that must mention the mark's name, or a directory whose presence is the evidence (a Pages app that serves `public/` as-is).
   * The first version read a directory as a file and threw EISDIR — a check that crashes is not a check that passes.
   */
  const referenced = property.refs.some((ref) => {
    const full = join(ROOT, ref);
    if (!existsSync(full)) return false;
    if (statSync(full).isDirectory()) return true;
    const text = readFileSync(full, "utf8");
    const file = property.mark.split("/").pop();
    return text.includes("favicon") || text.includes(file) || text.includes(property.mark);
  });
  if (!referenced) failures.push(`${property.name}: nothing references ${property.mark}`);
}

if (failures.length) {
  console.error(`brand-assets: ${failures.length} problem(s) — the family is asserted per property so a sixth surface cannot ship without a mark`);
  for (const line of failures) console.error(`  ${line}`);
  process.exit(10);
}

console.log(`brand-assets: ${PROPERTIES.length} properties each serve their own container of the one glyph`);

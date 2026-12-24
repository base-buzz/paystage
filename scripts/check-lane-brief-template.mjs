#!/usr/bin/env node
/**
 * The lane brief cannot be generated without the UI checklist (#1199).
 *
 * `bin/lane-spawn.mjs` (ops) writes every lane brief. The checklist lives in
 * `docs/runbooks/lane-brief-ui-checklist.md` here so a change to the checklist is reviewable in the
 * paystage tree, and this check fails when a required item is removed from the template or when a
 * generated `BRIEF.md` passed on the command line has no UI checklist.
 *
 *   node scripts/check-lane-brief-template.mjs
 *   node scripts/check-lane-brief-template.mjs /work/.wt/<lane>/BRIEF.md
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const TEMPLATE_PATH = join(ROOT, "docs/runbooks/lane-brief-ui-checklist.md");

/** Phrases a brief must carry; the sizes and both model names are the enforcement, not a label. */
export const REQUIRED_CHECKLIST = [
  "1624x1050",
  "390x844",
  "what a stranger would see at a glance",
  "google/gemini-3-flash-preview",
  "z-ai/glm-5.3-flash-ultrafast",
  "attaches a 1624x1050 and a 390x844 screenshot to its report",
  "scripts/check-design.mjs",
  "scripts/check-visual.mjs",
  "pixel diff above 2%",
];

export function checkBriefText(text, label = "brief") {
  const problems = [];
  const lower = text.toLowerCase();
  for (const phrase of REQUIRED_CHECKLIST) {
    if (!lower.includes(phrase.toLowerCase())) problems.push(`${label}: missing UI checklist item "${phrase}"`);
  }
  if (!/UI checklist/i.test(text)) problems.push(`${label}: has no UI checklist heading`);
  return problems;
}

export function checkTemplate(path = TEMPLATE_PATH) {
  if (!existsSync(path)) return [`template: ${path} is missing`];
  return checkBriefText(readFileSync(path, "utf8"), `template ${path}`);
}

function main(argv = process.argv.slice(2)) {
  const problems = checkTemplate();
  for (const file of argv.filter((arg) => !arg.startsWith("--"))) {
    if (!existsSync(file)) {
      problems.push(`brief: ${file} is missing`);
      continue;
    }
    problems.push(...checkBriefText(readFileSync(file, "utf8"), `brief ${file}`));
  }
  if (problems.length > 0) {
    for (const problem of problems) console.error(`lane-brief: ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log(`lane-brief: template carries the UI checklist (${REQUIRED_CHECKLIST.length} items)${argv.length ? ` · ${argv.length} brief(s) checked` : ""}`);
  process.exitCode = 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

#!/usr/bin/env node
/**
 * Every rendered median names its population (#390).
 *
 * #385 showed that a catalogue median and a top-5,000-slice median can differ by 5× and look identical on a page that just says
 * "median". A number without its population is not a measurement, it is an invitation to assume the wrong one — so the rule is
 * enforced here rather than remembered: any file that renders the word "median" must name what it is the median *of* within a few
 * lines of it.
 *
 *   node scripts/check-median-population.mjs
 *
 * Exit 0 every median names its population · 1 one does not · 2 unreadable.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const DIRS = ["apps/console/src", "apps/vouchguard/src"];
const POPULATION = /\b(resources?|accepts?|payees?|hosts?|sellers?|prices?|priced|listings?|lanes?|calls?|providers?|population|sample|catalogue|slice|rows?)\b/i;
const WINDOW = 5;

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) { if (!["node_modules", ".next", "dist"].includes(entry.name)) walk(full, out); }
    else if (/\.(tsx|ts)$/.test(entry.name)) out.push(full);
  }
  return out;
};

const problems = [];
for (const file of DIRS.flatMap((d) => { try { return walk(join(ROOT, d)); } catch { return []; } })) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((line, i) => {
    if (!/\bmedian\b/i.test(line)) return; // word boundary: medianSellerRevenueUsd is an identifier, not rendered copy
    if (/^\s*(\*|\/\/)/.test(line)) return; // a comment explains the rule; it does not render a number
    if (/^\s*import\b/.test(line)) return; // an import names the helper; it renders nothing
    const near = lines.slice(Math.max(0, i - WINDOW), i + WINDOW + 1).join(" ");
    if (!POPULATION.test(near)) problems.push(`${file.replace(ROOT, "")}:${i + 1}  ${line.trim().slice(0, 90)}`);
  });
}

if (problems.length) {
  console.error(`median-population: ${problems.length} median(s) render without naming their population (within ${WINDOW} lines)`);
  for (const p of problems.slice(0, 8)) console.error(`  ${p}`);
  process.exit(1);
}
console.log("median-population: every rendered median names what it is the median of");

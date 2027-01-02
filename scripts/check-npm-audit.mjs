#!/usr/bin/env node
/**
 * The production-tree audit, with a dated allowlist for advisories that have no fix.
 *
 * The daily `cadence` workflow ran `npm audit --omit=dev` and was red every day from 2026-12-25:
 * a fixable `ws` advisory (now bumped) and 19 high advisories in transitive dependencies with
 * `fixAvailable: false`. A check that can never go green is a check nobody reads; this one fails
 * on every high/critical advisory that is NOT in `docs/state/audit-allowlist.json` (or whose
 * review date has passed), and prints the allowed ones with their review date.
 *
 *   node scripts/check-npm-audit.mjs
 *
 * Exit 0 every advisory is fixed or allowlisted · 1 an unallowlisted/expired one · 2 audit unreadable.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
let audit;
try {
  audit = JSON.parse(execFileSync("npm", ["audit", "--omit=dev", "--json"], { cwd: ROOT, encoding: "utf8", timeout: 180_000 }));
} catch (e) {
  // npm audit exits non-zero when it finds anything; the JSON is still on stdout.
  const text = String(e.stdout ?? "");
  if (!text.trim()) { console.error("npm-audit: could not run npm audit"); process.exit(2); }
  try { audit = JSON.parse(text); } catch { console.error("npm-audit: unreadable npm audit output"); process.exit(2); }
}
const allowPath = join(ROOT, "docs/state/audit-allowlist.json");
const allow = existsSync(allowPath) ? (JSON.parse(readFileSync(allowPath, "utf8")).entries ?? []) : [];
const byPkg = new Map(allow.map((e) => [e.package, e]));
const today = new Date().toISOString().slice(0, 10);
const vulns = audit.vulnerabilities ?? {};
const problems = [];
const allowed = [];
for (const [name, v] of Object.entries(vulns)) {
  if (v.severity !== "high" && v.severity !== "critical") continue;
  const a = byPkg.get(name);
  if (!a) { problems.push(`${name} (${v.severity}) — not allowlisted`); continue; }
  if (a.review_by && a.review_by < today) { problems.push(`${name} (${v.severity}) — allowlist review date ${a.review_by} has passed`); continue; }
  allowed.push(`${name} until ${a.review_by ?? "?"}`);
}
if (problems.length) {
  for (const p of problems) console.error(`npm-audit: ${p}`);
  console.error(`npm-audit: ${problems.length} unallowlisted advisory(ies) — fix or add a dated entry to docs/state/audit-allowlist.json`);
  process.exit(1);
}
console.log(`npm-audit: ok — ${allowed.length} allowlisted (${allowed.slice(0, 3).join(", ")}${allowed.length > 3 ? ", …" : ""})`);

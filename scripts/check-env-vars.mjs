#!/usr/bin/env node
/**
 * The access table claims a set of environment variables; the code reads another (#139).
 *
 * A claim about what a process touches is exactly the kind of copy that rots unnoticed: SECURITY.md says "one policy
 * file, two environment variables", the code grows a third, and the sentence stays confidently wrong. This compares the
 * two directions and fails on either asymmetry.
 *
 *   node scripts/check-env-vars.mjs
 *
 * Exit 0 both directions agree · 1 an asymmetry · 2 cannot read a required file.
 *
 * A variable read only under a test or a dev script does not count as a promise about production; the allowlist below
 * is for those, and each entry needs a reason beside it.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Read but deliberately not published: internal wiring a reader has no way to set. */
const INTERNAL = new Set([
  "NODE_ENV", // set by the runtime, not by a caller
  "CI", // set by the runner
  "GITHUB_ACTIONS", // set by the runner
  /**
   * #1113 first-external-call alert: `GITHUB_REPOSITORY` and `GITHUB_API_URL` are supplied by the Actions
   * runner to open and search the one issue per package; the test overrides `GITHUB_API_URL` to point at a
   * local server. They are not deployment configuration a reader can set. (`GITHUB_TOKEN` and
   * `ADMIN_FIXTURES` are documented in SECURITY.md, so they stay in the checked set.)
   */
  "GITHUB_REPOSITORY",
  "GITHUB_API_URL",
  /**
   * #498 test/ops overrides: these point the census checker at a fixture or a different copy of a source file. They are
   * not production configuration — nothing in the deployed app reads them — and the test that spawns the checker is the
   * only caller that needs them, so documenting them as settings would claim a knob no reader can use.
   */
  "PAYSTAGE_SUPPLY_FILE",
  "PAYSTAGE_CENSUS_PUBLISHED",
  "PAYSTAGE_CATALOGUE",
  "PAYSTAGE_CHECKED_SELLERS_GENERATED",
  /**
   * #528 test/ops overrides, same rule as the census overrides above: `PAYSTAGE_ORIGINS_CLASSIFIED` points the checker
   * at a classifier run, `PAYSTAGE_ORIGIN_GENERATED` at a different published copy, and neither is read by the app.
   */
  "PAYSTAGE_ORIGINS_CLASSIFIED",
  "PAYSTAGE_ORIGIN_GENERATED",
  /**
   * #157 research probe: the free model key used by `scripts/agent-plan-probe.mjs` to drive an agent
   * against the MCP server. It is an ops-vault credential for a local measurement, not configuration
   * of anything we deploy, and a reader cannot supply it to a production process.
   */
  "NVIDIA_NEMOTRON_3_5_BOLT_E4B",
  /**
   * Hosted-endpoint registry test/ops override: points `/operators` and `/api/hosted/<slug>` at a JSON file instead
   * of Supabase, so a local build can render a registered slug and the route test can assert a challenge without a
   * database. The deployed app never sets it; a reader cannot supply it to a production process.
   */
  "HOSTED_ENDPOINTS_FILE",
  /**
   * #1243 takedown-register test/ops override: points the takedown reads at a JSON file instead of Supabase, so the
   * route test can prove one endpoint answers 451 while another still answers 402. Like HOSTED_ENDPOINTS_FILE it is a
   * local seam only; the deployed app never sets it and a reader cannot supply it to a production process.
   */
  "MINT_TAKEDOWNS_FILE",
  /**
   * #1296 external-endpoint registry test/ops override: renders `/operators` with example registered (BYO) rows
   * without a database. Read-only and never set by the deployed app; a reader cannot supply it to production.
   */
  "EXTERNAL_ENDPOINTS_FILE",
  /**
   * #959 MCP-parity test overrides: the parity check shells out to npm, and its test fakes npm by
   * pointing `PAYSTAGE_NPM_BIN` at a script and feeding that script a version, a mode and a tarball.
   * They are read only inside `check-mcp-manifest-parity.test.mjs` and the script's own env hook; the
   * deployed console and the published package never see them, and a reader cannot set them.
   */
  "PAYSTAGE_NPM_BIN",
  "FAKE_NPM_MODE",
  "FAKE_NPM_VERSION",
  "FAKE_TARBALL",
  /**
   * #1183 private-manifest guard test override: points `check-private-published.mjs` at a temporary
   * packages/ fixture so the test can serve a fake npm registry without touching the real tree. It is
   * read only by that check and its test; the deployed app never sets it and a reader cannot supply it.
   */
  "PAYSTAGE_ROOT",
  /**
   * Developer-program screenshot/test fixture: renders the apps screen with example member and app rows so a
   * local build can be looked at without a sign-in. The deployed app never sets it; a reader cannot supply it.
   */
  "DEVELOPER_FIXTURES",
  /**
   * #1633 dashboard screenshot fixture: renders the account state (usage, allowance, claimed wallet,
   * apps, offers) with example rows so the shadcn dashboard can be screenshotted and read without a
   * database or a sign-in. Same rule as DEVELOPER_FIXTURES: read only by the page, never set by the
   * deployed app, and a reader cannot supply it.
   */
  "DASHBOARD_FIXTURES",
  /**
   * #1293 MCP x402 superset generator/guard overrides: point the builder and its check at the ops artefacts, a
   * fixture directory or a narrower sweep. Read only by `scripts/gen-mcp-x402-superset.mjs` and
   * `scripts/check-mcp-x402-superset.mjs`; nothing deployed reads them and a reader cannot set them.
   */
  "MCP_SUPERSET_ATLAS",
  "MCP_SUPERSET_LISTINGS",
  "MCP_SUPERSET_CANDIDATES",
  "MCP_SUPERSET_CONCURRENCY",
  "MCP_SUPERSET_TIMEOUT_MANIFEST",
  "MCP_SUPERSET_TIMEOUT_MCP",
  "MCP_SUPERSET_DIR",
  /**
   * #1172 marketplace directory test/ops override: points `/market` and `/market.json` at committed sample listings
   * for local rendering and vision screenshots. The deployed app never sets it; a reader cannot supply it and the
   * page prints its own fixture-mode notice when it is on.
   */
  "MARKETPLACE_FIXTURES",
  /**
   * #1198 facilitator-costs generator test/ops overrides: PAYSTAGE_FACILITATOR_FIXTURES points the generator at
   * committed fixture inputs instead of the live fetch; PAYSTAGE_FACILITATOR_OUT redirects its output record.
   * Both are read only by scripts/gen-facilitator-costs.mjs; the deployed app never sets them and a reader cannot
   * supply them to a production process.
   */
  "PAYSTAGE_FACILITATOR_FIXTURES",
  "PAYSTAGE_FACILITATOR_OUT",
]);

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (["node_modules", "dist", ".next", ".open-next", ".wrangler"].includes(entry.name)) continue;
      walk(full, out);
    } else if (/\.(ts|tsx|mjs|js)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

// Every surface that reads configuration: the workers, the console, the packages a reader runs, and the scripts that
// document themselves through environment variables.
const sources = [
  ...walk(join(ROOT, "apps/hosted/src")),
  ...walk(join(ROOT, "apps/console/src")),
  // `apps/vouchguard` is deployed (deploy-vouchguard.yml) and reads its own secrets; leaving it out of this walk is how three pass-signing
  // variables could be documented in SECURITY.md and never checked against the code that sets them (2026-12-13).
  ...walk(join(ROOT, "apps/vouchguard/src")),
  ...walk(join(ROOT, "packages")),
  ...walk(join(ROOT, "scripts")),
  ...walk(join(ROOT, "apps/hosted/scripts")),
  ...walk(join(ROOT, "apps/console/scripts")),
];
const read = new Set();
for (const file of sources) {
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/(?:process\.)?env\??\.\s*([A-Z][A-Z0-9_]{2,})/g)) read.add(m[1]);
  for (const m of text.matchAll(/(?:process\.)?env\["([A-Z][A-Z0-9_]{2,})"\]/g)) read.add(m[1]);
  // `env as { NAME?: string }` — the cast form, which the dot pattern cannot see and which hid a real read.
  for (const block of text.matchAll(/env as \{([^}]*)\}/g)) {
    for (const m of block[1].matchAll(/([A-Z][A-Z0-9_]{2,})\??:/g)) read.add(m[1]);
  }
  /**
   * **Indirection through a named constant (2026-12-13).** `packages/pass` does the right thing — `export const PASS_CERT_PASSWORD_PATH_ENV =
   * "APPLE_PASS_CERT_PASSWORD"` and then `process.env[PASS_CERT_PASSWORD_PATH_ENV]` — and this scanner called that variable "documented but never
   * read", because its two patterns only match a literal after `env.` or `env["…"]`. The code was correct and the guard was blind, which is the
   * version of this bug that teaches people to write worse code to satisfy a checker.
   *
   * So: collect quoted `const NAME = "…"` declarations in the same file, then resolve `env[NAME]` and `env?.[NAME]` through them.
   */
  const constants = new Map();
  for (const m of text.matchAll(/(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*"([A-Z][A-Z0-9_]{2,})"/g)) {
    constants.set(m[1], m[2]);
  }
  for (const m of text.matchAll(/env\??\.?\[\s*([A-Za-z_$][\w$]*)\s*\]/g)) {
    const name = constants.get(m[1]);
    if (name) read.add(name);
  }
}
for (const name of INTERNAL) read.delete(name);

/** Where we promise what is touched. Both are read; a name in either counts as documented. */
const DOCS = ["SECURITY.md", "apps/hosted/README.md"];
const documented = new Set();
let readabledocs = 0;
for (const doc of DOCS) {
  const path = join(ROOT, doc);
  if (!existsSync(path)) continue;
  readabledocs += 1;
  const text = readFileSync(path, "utf8");
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9_]{2,})\b/g)) {
    if (read.has(m[1]) || /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(m[1])) documented.add(m[1]);
  }
}

if (readabledocs === 0) {
  console.error("env-vars: neither SECURITY.md nor apps/hosted/README.md could be read — nothing to compare against");
  process.exit(2);
}

const undocumented = [...read].filter((name) => !documented.has(name)).sort();
const problems = [];

if (undocumented.length > 0) {
  problems.push(
    `read in code but not named in SECURITY.md or apps/hosted/README.md: ${undocumented.join(", ")}`,
  );
}
// The other direction: a documented variable that no code reads is a claim about a setting that does nothing.
const stale = [...documented].filter((name) => !read.has(name)).sort();
if (stale.length > 0) {
  problems.push(`documented but never read: ${stale.join(", ")} — a setting that does nothing is a wrong claim`);
}

if (problems.length === 0) {
  console.log(`env-vars: ${read.size} variable(s) read, all documented and all live`);
  process.exit(0);
}
console.error("env-vars: the access table and the code disagree:");
for (const p of problems) console.error(`  ${p}`);
process.exit(1);

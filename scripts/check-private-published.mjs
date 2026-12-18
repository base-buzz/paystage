#!/usr/bin/env node
/**
 * A manifest that says `private: true` is a claim that the package is not published.
 *
 * Found 2026-12-14 (#1183): seven packages were already on npm at the versions their manifests
 * declared, yet each manifest still carried `private: true`. `npm publish -w` refuses a private
 * manifest, so those packages could only ever be republished by hand and every future release
 * skipped them. The flag is only correct for a name that is genuinely unpublished (`@paystage/loadgen`).
 *
 * This check queries npm for every manifest that says `private: true` and fails when the name
 * already exists there. A registry error is unverified, not a pass.
 *
 *   node scripts/check-private-published.mjs
 *   node scripts/check-private-published.mjs --json
 *
 * Exit 0 every private manifest's name answers 404 on npm · 1 a private manifest's name is on npm
 * 2 manifests or the registry could not be read (not a pass)
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.PAYSTAGE_ROOT
  ? resolve(process.env.PAYSTAGE_ROOT)
  : resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGES = join(ROOT, "packages");
const REGISTRY = (process.env.NPM_REGISTRY ?? "https://registry.npmjs.org").replace(/\/+$/, "");
const TIMEOUT_MS = 15_000;
const asJson = process.argv.includes("--json");

function fail(code, payload, line) {
  if (asJson) process.stdout.write(`${JSON.stringify(payload)}\n`);
  else console.error(line);
  process.exit(code);
}

let privatePackages;
let manifestCount = 0;
try {
  privatePackages = [];
  for (const dir of readdirSync(PACKAGES, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = join(PACKAGES, dir.name, "package.json");
    if (!existsSync(file)) continue;
    manifestCount += 1;
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    if (pkg.private !== true) continue;
    if (typeof pkg.name !== "string" || pkg.name.trim() === "") {
      throw new Error(`packages/${dir.name}/package.json is private but has no name`);
    }
    privatePackages.push({ dir: dir.name, name: pkg.name, version: pkg.version ?? null });
  }
  privatePackages.sort((a, b) => a.name.localeCompare(b.name));
} catch (error) {
  fail(
    2,
    { error: String(error.message) },
    `check-private-published: UNVERIFIABLE — packages unreadable (${String(error.message).split("\n")[0]})`,
  );
}

if (manifestCount === 0) {
  fail(2, { error: "no package manifests found" }, `check-private-published: UNVERIFIABLE — no package manifests found under ${PACKAGES}`);
}

const problems = [];
const unverified = [];
const checked = [];

for (const pkg of privatePackages) {
  const url = `${REGISTRY}/${encodeURIComponent(pkg.name)}`;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    unverified.push(`${pkg.name}: registry unreachable (${String(error.message ?? error)})`);
    continue;
  }
  if (res.status === 404) {
    checked.push({ ...pkg, status: 404 });
    continue;
  }
  if (res.ok) {
    problems.push(
      `${pkg.name} is private in packages/${pkg.dir}/package.json but its name answers ${res.status} on npm — it is published; drop private or stop publishing it under this name`,
    );
    continue;
  }
  unverified.push(`${pkg.name}: registry answered HTTP ${res.status}`);
}

const payload = { ok: problems.length === 0 && unverified.length === 0, checked, problems, unverified };
if (asJson) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
} else {
  for (const p of problems) console.error(`  FAIL ${p}`);
  for (const u of unverified) console.error(`  UNVERIFIED ${u}`);
  if (problems.length === 0 && unverified.length === 0) {
    const names = checked.map((p) => `${p.name} (404)`).join(", ");
    console.log(
      privatePackages.length === 0
        ? `check-private-published: ${manifestCount} manifest(s), none private`
        : `check-private-published: ${privatePackages.length} private manifest(s), none present on npm — ${names}`,
    );
  }
}

if (problems.length > 0) process.exit(1);
if (unverified.length > 0) process.exit(2);
process.exit(0);

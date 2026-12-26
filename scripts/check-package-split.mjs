#!/usr/bin/env node
/**
 * README's Packages section must account for every workspace package.
 *
 * #2078: the README said "Twenty-one packages" without saying that 24 workspace packages exist and three are
 * private. A reader could not tell a private in-repo package from a missing one, and nothing compared the
 * packages/* count with the published table plus the named private set.
 *
 * The equation this check enforces:
 *
 *   workspace packages under packages/* (dirs with a package.json)
 *     === README published list (<!-- packages:table:... --> rows)
 *       + README named private set (<!-- packages:private:... --> rows, each with a reason)
 *
 * Non-package directories with no package.json (for example the Foundry-only `packages/session-key-contract`)
 * are reported but do not count as workspace packages.
 *
 *   node scripts/check-package-split.mjs
 *   node scripts/check-package-split.mjs --json
 *
 * Exit 0 the split is stated and consistent · 1 it disagrees with packages/* · 2 unreadable input
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.PAYSTAGE_ROOT
  ? resolve(process.env.PAYSTAGE_ROOT)
  : resolve(dirname(fileURLToPath(import.meta.url)), "..");
const README = join(ROOT, "README.md");
const PACKAGES = join(ROOT, "packages");
const asJson = process.argv.includes("--json");

function fail(code, payload, line) {
  if (asJson) process.stdout.write(`${JSON.stringify(payload)}\n`);
  else console.error(line);
  process.exit(code);
}

let manifests;
const nonPackageDirs = [];
try {
  manifests = [];
  for (const dir of readdirSync(PACKAGES, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = join(PACKAGES, dir.name, "package.json");
    if (!existsSync(file)) {
      nonPackageDirs.push(dir.name);
      continue;
    }
    const pkg = JSON.parse(readFileSync(file, "utf8"));
    if (typeof pkg.name !== "string" || pkg.name.trim() === "") {
      throw new Error(`packages/${dir.name}/package.json has no name`);
    }
    manifests.push({ dir: dir.name, name: pkg.name, private: pkg.private === true });
  }
} catch (error) {
  fail(
    2,
    { error: String(error.message) },
    `check-package-split: UNVERIFIABLE — packages unreadable (${String(error.message).split("\n")[0]})`,
  );
}
if (manifests.length === 0) {
  fail(2, { error: "no package manifests found" }, `check-package-split: UNVERIFIABLE — no package manifests found under ${PACKAGES}`);
}

let readme;
try {
  readme = readFileSync(README, "utf8");
} catch (error) {
  fail(
    2,
    { error: String(error.message) },
    `check-package-split: UNVERIFIABLE — README unreadable (${String(error.message).split("\n")[0]})`,
  );
}

const heading = /^## Packages\s*$/m.exec(readme);
if (!heading) {
  fail(2, { error: "README has no ## Packages section" }, "check-package-split: UNVERIFIABLE — README has no ## Packages section");
}
const afterHeading = readme.slice(heading.index + heading[0].length);
const nextHeading = /^##\s+/m.exec(afterHeading);
const section = nextHeading ? afterHeading.slice(0, nextHeading.index) : afterHeading;

const tableBlock = /<!-- packages:table:start -->([\s\S]*?)<!-- packages:table:end -->/.exec(section);
if (!tableBlock) {
  fail(
    2,
    { error: "README Packages section has no packaged table markers" },
    "check-package-split: UNVERIFIABLE — README Packages section has no packages:table markers",
  );
}
const publishedFromReadme = [];
for (const line of tableBlock[1].split("\n")) {
  const match = /^\|\s*`(@paystage\/[a-z0-9-]+)`\s*\|/.exec(line);
  if (match) publishedFromReadme.push(match[1]);
}

const privateBlock = /<!-- packages:private:start -->([\s\S]*?)<!-- packages:private:end -->/.exec(section);
if (!privateBlock) {
  fail(
    2,
    { error: "README Packages section has no packages:private markers" },
    "check-package-split: UNVERIFIABLE — README Packages section has no packages:private markers",
  );
}
const privateFromReadme = [];
for (const line of privateBlock[1].split("\n")) {
  if (!line.trim().startsWith("|")) continue;
  const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
  const match = /^`(@paystage\/[a-z0-9-]+)`$/.exec(cells[0] ?? "");
  if (!match) continue;
  privateFromReadme.push({ name: match[1], reason: cells[1] ?? "" });
}

const problems = [];
const onDiskPublished = manifests.filter((m) => !m.private).map((m) => m.name).sort();
const onDiskPrivate = manifests.filter((m) => m.private).map((m) => m.name).sort();

const split = /(\d+)\s+of\s+(?:the\s+)?(\d+)\s+workspace\s+packages\s+are\s+published\s+to\s+npm/i.exec(section);
if (!split) {
  problems.push(
    `README Packages section does not state "<published> of <total> workspace packages are published to npm"`,
  );
} else {
  const statedPublished = Number(split[1]);
  const statedTotal = Number(split[2]);
  if (statedPublished !== onDiskPublished.length || statedTotal !== manifests.length) {
    problems.push(
      `README states ${statedPublished} of ${statedTotal} workspace packages are published to npm, but packages/* has ${onDiskPublished.length} published of ${manifests.length}`,
    );
  }
}

const publishedSet = new Set(publishedFromReadme);
if (publishedSet.size !== publishedFromReadme.length) {
  problems.push("README's published package table lists a package more than once");
}
const privateNames = privateFromReadme.map((entry) => entry.name);
const privateSet = new Set(privateNames);
if (privateSet.size !== privateNames.length) {
  problems.push("README's named private set lists a package more than once");
}

for (const name of onDiskPublished) {
  if (!publishedSet.has(name)) {
    problems.push(`${name} is published on disk (private is not true) but missing from README's published table`);
  }
}
for (const name of publishedFromReadme) {
  if (!onDiskPublished.includes(name)) {
    problems.push(`README's published table names ${name}, which is not a published workspace package under packages/*`);
  }
}
for (const name of onDiskPrivate) {
  if (!privateSet.has(name)) {
    problems.push(`${name} is private on disk but missing from README's named private set`);
  }
}
for (const entry of privateFromReadme) {
  if (!onDiskPrivate.includes(entry.name)) {
    problems.push(`README's named private set names ${entry.name}, which is not a private workspace package under packages/*`);
  }
  if (entry.reason === "") {
    problems.push(`README's named private set gives no reason for ${entry.name}`);
  }
}

const namedTotal = publishedFromReadme.length + privateFromReadme.length;
if (manifests.length !== namedTotal) {
  problems.push(
    `packages/* has ${manifests.length} workspace package(s), but README's published list (${publishedFromReadme.length}) + named private set (${privateFromReadme.length}) = ${namedTotal}`,
  );
}

const payload = {
  ok: problems.length === 0,
  workspacePackages: manifests.length,
  published: onDiskPublished,
  private: onDiskPrivate,
  readmePublished: publishedFromReadme,
  readmePrivate: privateNames,
  nonPackageDirs,
  problems,
};

if (asJson) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  process.exit(problems.length === 0 ? 0 : 1);
}

for (const problem of problems) console.error(`  FAIL ${problem}`);
if (problems.length === 0) {
  const ignored = nonPackageDirs.length
    ? `; ignored non-package dir(s) with no package.json: ${nonPackageDirs.sort().join(", ")}`
    : "";
  console.log(
    `package-split: ${manifests.length} workspace package(s) = ${onDiskPublished.length} published + ${onDiskPrivate.length} private (${onDiskPrivate.join(", ")})${ignored}`,
  );
  process.exit(0);
}
console.error(
  `package-split: ${problems.length} problem(s) — packages/* does not equal README's published list + named private set`,
);
process.exit(1);

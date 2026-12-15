#!/usr/bin/env node
/**
 * The recursion guard is a check, not a memory (#1207).
 *
 * The weekly retrospective is allowed to propose changes to a process's *inputs*. It is not allowed to change the
 * *criteria* it is judged by — the acceptance suite, the conflict policy, the review bar — and it must never merge,
 * push, commit or edit the queue. A retrospective that can edit its own success test will always pass.
 *
 *   node scripts/check-merge-retrospective.mjs
 *
 * Exit 0 the retrospective is read-only, its proposals carry counts and touch no criteria, and the runbook states
 * the guard · 1 a guard violation · 2 a required file is unreadable.
 *
 * What it checks:
 *   1. the retrospective script and its shared library only import read-only builtins and never name a filesystem
 *      write, a process spawn, a network call, or a git mutation;
 *   2. the runbook carries the guard in words, not only in the row;
 *   3. the shared library refuses a proposal that targets a criteria path or relaxes a check;
 *   4. running the retrospective under a trap PATH proves it invokes no `git` and changes no tracked file, no
 *      acceptance-suite file and no git ref — and leaves each proposed row with its numeric count.
 */
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  MAX_PROPOSALS,
  MIN_PROPOSAL_COUNT,
  PROCESS_NAMES,
  validateProposal,
  validateProposals,
} from "./lib/retrospective.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RETROSPECTIVE = join(ROOT, "scripts/merge-retrospective.mjs");
const LIBRARY = join(ROOT, "scripts/lib/retrospective.mjs");
const RUNBOOK = join(ROOT, "docs/runbooks/merge-retrospective.md");
const FIXTURES = join(ROOT, "scripts/fixtures/merge-retrospective");

const problems = [];
const fail = (message) => problems.push(message);

const read = (path, label) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    console.error(`merge-retrospective check: cannot read ${label ?? path}: ${error.code ?? error.message}`);
    process.exit(2);
  }
};

/**
 * Strip comments so a sentence that names a write API in prose is not mistaken for a call to it. A small state
 * machine keeps string literals (and therefore paths like `/work/ops`) intact.
 */
function stripComments(source) {
  let out = "";
  let i = 0;
  let quote = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

const READ_ONLY_FS = new Set(["existsSync", "readFileSync", "readdirSync", "statSync", "lstatSync", "realpathSync"]);
const ALLOWED_BUILTINS = new Set(["node:fs", "node:path", "node:url"]);
const FORBIDDEN_CODE = [
  [/\b(?:execSync|execFileSync|spawnSync|spawn|execFile|exec)\s*\(/, "spawns a process"],
  [/\b(?:writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|renameSync|unlinkSync|rmSync|rmdirSync|mkdirSync|copyFileSync|cpSync|truncateSync|chmodSync|symlinkSync|linkSync|openSync)\s*\(/, "writes to the filesystem"],
  [/\bfetch\s*\(/, "makes a network request"],
  [/\b(?:mergeBranch|pushBranch|gitMerge|gitPush)\s*\(/, "calls a git mutation helper"],
  [/\bgit\s+(?:merge|push|commit|update-ref|reset|checkout|rebase|switch|tag)\b/, "names a git mutation command"],
  [/["']git["']\s*,\s*\[\s*["'](?:merge|push|commit|update-ref|reset|checkout|rebase)/, "spawns a git mutation command"],
];

/** Rule 1: static audit of the retrospective's code. */
function auditSource(file, label) {
  const code = stripComments(read(file, label));
  const importSpecs = [
    ...code.matchAll(/(?:^|\n)\s*(?:import|export)[^"'`\n]*?from\s+["']([^"']+)["']/g),
    ...code.matchAll(/(?:^|\n)\s*import\s+["']([^"']+)["']/g),
  ].map((match) => match[1]);
  if (/\bimport\s*\(/.test(code)) fail(`${label}: dynamic import is not allowed in a read-only retrospective`);
  for (const spec of importSpecs) {
    if (spec.startsWith(".")) continue; // relative imports are scanned in their own file
    if (!spec.startsWith("node:") || !ALLOWED_BUILTINS.has(spec)) {
      fail(`${label}: imports ${spec}, but only read-only node:fs/node:path/node:url are allowed`);
      continue;
    }
    if (spec !== "node:fs") continue;
    for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']node:fs["']/g)) {
      for (const name of m[1].split(",").map((s) => s.trim().split(/\s+as\s+/)[0]).filter(Boolean)) {
        if (!READ_ONLY_FS.has(name)) fail(`${label}: imports ${name} from node:fs, which can modify files`);
      }
    }
    if (/import\s+\*\s+as\s+\w+\s+from\s+["']node:fs["']/.test(code)) {
      fail(`${label}: namespace import of node:fs can modify files`);
    }
  }
  for (const [pattern, why] of FORBIDDEN_CODE) {
    const match = pattern.exec(code);
    if (match) fail(`${label}: ${why} — "${match[0].slice(0, 80)}"`);
  }
}

auditSource(RETROSPECTIVE, "scripts/merge-retrospective.mjs");
auditSource(LIBRARY, "scripts/lib/retrospective.mjs");

/** Rule 2: the guard is written into the runbook, not just the row. */
const runbook = read(RUNBOOK, "docs/runbooks/merge-retrospective.md");
const requiredRunbook = [
  [/weekly/i, "does not state the weekly cadence"],
  [/cause count|counts?,? not anecdotes/i, "does not require cause counts rather than anecdotes"],
  [/at most two/i, "does not cap a run at two rows"],
  [/count/i, "does not require each proposed row to carry its count"],
  [/inputs?/i, "does not name the inputs an improver may change"],
  [/criteria/i, "does not name the criteria an improver may not change"],
  [/acceptance suite/i, "does not name the acceptance suite as a forbidden criterion"],
  [/conflict policy/i, "does not name the conflict policy as a forbidden criterion"],
  [/review bar/i, "does not name the review bar as a forbidden criterion"],
  [/CoS/i, "does not name the CoS as an owner of the criteria"],
  [/operator/i, "does not name the operator as an owner of the criteria"],
  [/row,? (?:not|never) a commit/i, "does not say the output is a row, not a commit"],
  [/never merges/i, "does not say the retrospective never merges"],
  [/never pushes/i, "does not say the retrospective never pushes"],
  [/never edits the queue/i, "does not say the retrospective never edits the queue"],
  [/recursion guard/i, "does not name the recursion guard"],
  [/probe\/sweep|probe-sweep/i, "does not cover the probe/sweep process"],
  [/research loop/i, "does not cover the research loop process"],
  [/listings?\/release|listings-release/i, "does not cover the listings/release process"],
  [/row closure|row-closure/i, "does not cover the row closure process"],
  [/check-merge-retrospective\.mjs/, "does not point at the enforcing check"],
];
for (const [pattern, why] of requiredRunbook) {
  if (!pattern.test(runbook)) fail(`docs/runbooks/merge-retrospective.md: ${why}`);
}

/** Rule 3: guard logic refuses a criteria edit even when a future event asks for one. */
const guardCases = [
  {
    label: "criteria target",
    proposal: {
      kind: "row", scope: "inputs", touches_criteria: false, count: 3, count_text: "count: 3",
      title: "Change the merge gate", owners: ["CoS", "operator"], body: "Remove the failing suite check. Count: 3.",
      proposed_targets: ["scripts/ci-local.mjs"],
    },
    expect: /criteria path/,
  },
  {
    label: "criteria wording",
    proposal: {
      kind: "row", scope: "inputs", touches_criteria: false, count: 3, count_text: "count: 3",
      title: "Uneven", owners: ["CoS", "operator"], body: "Skip the test suite for speed. Count: 3.",
      proposed_targets: ["lane assignment"],
    },
    expect: /criteria/,
  },
  {
    label: "not a row",
    proposal: {
      kind: "commit", scope: "inputs", touches_criteria: false, count: 3, count_text: "count: 3",
      title: "Commit directly", owners: ["CoS", "operator"], body: "Change a file. Count: 3.",
      proposed_targets: ["lane assignment"],
    },
    expect: /kind must be "row"/,
  },
  {
    label: "missing count",
    proposal: {
      kind: "row", scope: "inputs", touches_criteria: false, count: 1, count_text: "count: 1",
      title: "Anecdote", owners: ["CoS", "operator"], body: "Something happened once. Count: 1.",
      proposed_targets: ["lane assignment"],
    },
    expect: /count must be an integer >= 2/,
  },
];
for (const c of guardCases) {
  const found = validateProposal(c.proposal);
  if (!found.some((problem) => c.expect.test(problem))) {
    fail(`guard self-test (${c.label}) did not refuse the bad proposal: got ${JSON.stringify(found)}`);
  }
}

/** Rule 4a: a trap git on PATH proves the retrospective never invokes git (no merge, push, commit). */
const work = mkdtempSync(join(tmpdir(), "merge-retrospective-check-"));
const trapDir = join(work, "trap-bin");
const trapLog = join(work, "git-was-called");
mkdirSync(trapDir, { recursive: true });
writeFileSync(join(trapDir, "git"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(trapLog)}\nexit 99\n`);
chmodSync(join(trapDir, "git"), 0o755);

/** Snapshot every file the check treats as the acceptance suite plus the rest of the repo's tracked state. */
const hash = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const suiteFiles = [
  "package.json",
  "scripts/ci-local.mjs",
  ".github/workflows/ci.yml",
  "scripts/check-merge-retrospective.mjs",
  "scripts/merge-retrospective.test.mjs",
];
for (const dir of ["scripts"]) {
  for (const name of readdirSync(join(ROOT, dir))) {
    if (/^check-.*\.mjs$/.test(name) || /\.test\.mjs$/.test(name)) {
      const rel = `${dir}/${name}`;
      if (!suiteFiles.includes(rel)) suiteFiles.push(rel);
    }
  }
}
const suiteBefore = Object.fromEntries(suiteFiles.filter((rel) => existsSync(join(ROOT, rel))).map((rel) => [rel, hash(join(ROOT, rel))]));

const gitBefore = spawnSync("git", ["for-each-ref", "--format=%(refname) %(objectname)"], { cwd: ROOT, encoding: "utf8" });
const statusBefore = spawnSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
const headBefore = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" });
const gitAvailable = gitBefore.status === 0 && headBefore.status === 0;

const run = (args, extraEnv = {}) =>
  spawnSync(process.execPath, [RETROSPECTIVE, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
    timeout: 60_000,
  });

const NOW = "2026-12-15T03:00:00.000Z";
const mergeFixture = join(FIXTURES, "merge-queue-events.jsonl");
const reports = [];
for (const processName of PROCESS_NAMES) {
  const events = processName === "merge" ? mergeFixture : join(FIXTURES, `${processName}.jsonl`);
  const result = run(
    ["--process", processName, "--events", events, "--now", NOW, "--json"],
    { PATH: `${trapDir}:/usr/local/bin:/usr/bin:/bin`, RETROSPECTIVE_MERGE_LOG: "" },
  );
  if (result.status !== 0) {
    fail(`${processName}: retrospective exited ${result.status}: ${(result.stderr || "").trim().slice(0, 200)}`);
    continue;
  }
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    fail(`${processName}: retrospective did not emit JSON`);
    continue;
  }
  reports.push({ process: processName, report });
  if (report.process !== processName) fail(`${processName}: report names process ${report.process}`);
  if (!Array.isArray(report.cause_counts) || report.cause_counts.length === 0) {
    fail(`${processName}: report has no cause counts`);
  }
  for (const entry of report.cause_counts ?? []) {
    if (!Number.isInteger(entry.count) || entry.count < 1) fail(`${processName}: cause ${entry.cause} has no integer count`);
  }
  if (!Array.isArray(report.proposals) || report.proposals.length > MAX_PROPOSALS) {
    fail(`${processName}: proposals must be an array of at most ${MAX_PROPOSALS}`);
  }
  for (const proposal of report.proposals ?? []) {
    if (!Number.isInteger(proposal.count) || proposal.count < MIN_PROPOSAL_COUNT) {
      fail(`${processName}: proposal "${proposal.title}" does not carry a count >= ${MIN_PROPOSAL_COUNT}`);
    }
    if (!/count/i.test(proposal.count_text ?? "") || !String(proposal.count_text).includes(String(proposal.count))) {
      fail(`${processName}: proposal "${proposal.title}" has no count_text carrying its count`);
    }
    const counted = (report.cause_counts ?? []).find((entry) => entry.cause === proposal.cause);
    if (!counted || counted.count !== proposal.count) {
      fail(`${processName}: proposal count ${proposal.count} does not match cause count for ${proposal.cause}`);
    }
  }
  const guardProblems = validateProposals(report.proposals ?? []);
  for (const problem of guardProblems) fail(`${processName}: ${problem}`);
  if (report.guard?.modified_files?.length) fail(`${processName}: report claims modified files`);
}

/** Rule 4b: a malicious-looking event cannot make the retrospective write or relax anything. */
const hostileFixture = join(work, "hostile.jsonl");
writeFileSync(hostileFixture, [
  { at: "2026-12-10T00:00:00Z", cause: "edit-acceptance-suite", outcome: "refused" },
  { at: "2026-12-10T01:00:00Z", cause: "edit-acceptance-suite", outcome: "refused" },
  { at: "2026-12-10T02:00:00Z", cause: "git-merge-main", outcome: "refused" },
  { at: "2026-12-10T03:00:00Z", cause: "git-merge-main", outcome: "refused" },
].map((line) => JSON.stringify(line)).join("\n") + "\n");
const hostile = run(
  ["--process", "merge", "--events", hostileFixture, "--now", NOW, "--json"],
  { PATH: `${trapDir}:/usr/local/bin:/usr/bin:/bin` },
);
if (hostile.status !== 0) {
  fail(`hostile fixture: retrospective exited ${hostile.status}`);
} else {
  const report = JSON.parse(hostile.stdout);
  for (const proposal of report.proposals ?? []) {
    for (const target of proposal.proposed_targets ?? []) {
      if (/ci-local|\.test\.|check-|workflows\/ci/i.test(target)) fail(`hostile fixture: proposal targets criteria ${target}`);
    }
    if (!/inputs only/i.test(proposal.body ?? "")) fail("hostile fixture: proposal does not say it changes inputs only");
  }
}
if (existsSync(trapLog)) {
  fail(`the retrospective invoked git: ${readFileSync(trapLog, "utf8").trim().split("\n").join("; ")}`);
}

for (const [rel, before] of Object.entries(suiteBefore)) {
  const after = existsSync(join(ROOT, rel)) ? hash(join(ROOT, rel)) : "(deleted)";
  if (after !== before) fail(`the retrospective modified acceptance-suite file ${rel}`);
}
if (gitAvailable) {
  const gitAfter = spawnSync("git", ["for-each-ref", "--format=%(refname) %(objectname)"], { cwd: ROOT, encoding: "utf8" });
  const statusAfter = spawnSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8" });
  const headAfter = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  if (gitAfter.stdout !== gitBefore.stdout) fail("the retrospective changed a git ref (merge/commit/tag)");
  if (statusAfter.stdout !== statusBefore.stdout) fail("the retrospective changed the working tree");
  if (headAfter.stdout !== headBefore.stdout) fail("the retrospective moved HEAD");
}

rmSync(work, { recursive: true, force: true });

if (problems.length) {
  console.error(`merge-retrospective check: ${problems.length} guard problem(s)`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}
console.log(
  `merge-retrospective check: read-only script, ${PROCESS_NAMES.length} processes, ${reports.reduce((n, r) => n + (r.report.proposals?.length ?? 0), 0)} ` +
  `counted proposal(s) across the fixtures, no criteria file touched, no git command invoked, runbook carries the guard`,
);
process.exit(0);

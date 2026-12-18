#!/usr/bin/env node
/**
 * Generate the admin Machine surface's merge-health snapshot (#1211).
 *
 * The console is a Worker: it cannot run `git merge-tree` over the lane branches, and the lane
 * branches (and the files they conflict on) live in the ops repo on the host. This generator
 * measures them there against **`origin/main`** — never the local `main` ref, which has been
 * hundreds of commits stale and is the reason the merge programme exists — and writes one dated
 * snapshot the console imports.
 *
 *   OPS_REPO_PATH       default /work/ops
 *   MERGE_HEALTH_OUT    default apps/console/src/lib/merge-health.generated.json
 *
 *   node scripts/gen-admin-merge-health.mjs
 *   node scripts/gen-admin-merge-health.mjs --base origin/main
 *
 * A lane conflicted on **more than ten** files is labelled `abandoned` and kept out of
 * `mergeWork`; `few` is 2–10 conflicts. Exit 2 when the base ref or repo cannot be read.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_ABANDONED_ABOVE,
  REQUIRED_BASE_REF,
  buildMergeHealthRecord,
  classifyLane,
  isAllowedBaseRef,
  parseMergeTree,
} from "./lib/merge-health.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = process.env.OPS_REPO_PATH || "/work/ops";
const OUT = process.env.MERGE_HEALTH_OUT || join(ROOT, "apps/console/src/lib/merge-health.generated.json");

function argValue(args, name, fallback) {
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = args.indexOf(`--${name}`);
  if (index > -1 && args[index + 1] && !args[index + 1].startsWith("--")) return args[index + 1];
  return fallback;
}

function git(repo, args, opts = {}) {
  const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 120_000, maxBuffer: 64 * 1024 * 1024, ...opts });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} exited ${result.status}: ${String(result.stderr ?? "").trim().split("\n")[0] ?? ""}`);
  }
  return String(result.stdout ?? "").trim();
}

const args = process.argv.slice(2);
const base = argValue(args, "base", REQUIRED_BASE_REF);
if (!isAllowedBaseRef(base)) {
  console.error(`gen-admin-merge-health: --base must be ${REQUIRED_BASE_REF}; got ${JSON.stringify(base)} (local main is never a base)`);
  process.exit(2);
}
if (!existsSync(REPO)) {
  console.error(`gen-admin-merge-health: the ops repo ${REPO} is absent; set OPS_REPO_PATH to a checkout with refs/heads/lane/* and origin/main`);
  process.exit(2);
}

let baseSha;
let baseCommitted;
let gitCommon;
try {
  baseSha = git(REPO, ["rev-parse", "--verify", `${base}^{commit}`]);
  baseCommitted = git(REPO, ["log", "-1", "--format=%cI", base]);
  gitCommon = git(REPO, ["rev-parse", "--git-common-dir"]);
} catch (error) {
  console.error(`gen-admin-merge-health: cannot read ${base} in ${REPO} — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const commonDir = isAbsolute(gitCommon) ? gitCommon : resolve(REPO, gitCommon);
const objectsDir = join(commonDir, "objects");

const objectDir = mkdtempSync(join(tmpdir(), "paystage-merge-health-"));
let lanes;
try {
  const branches = git(REPO, ["for-each-ref", "--format=%(refname:short)", "refs/heads/lane/"])
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .sort();

  lanes = [];
  for (const lane of branches) {
    let ahead;
    try {
      ahead = Number(git(REPO, ["rev-list", "--count", `${base}..${lane}`]));
    } catch (error) {
      console.error(`gen-admin-merge-health: cannot count ${lane} ahead of ${base} — ${error instanceof Error ? error.message : String(error)}`);
      process.exit(2);
    }
    if (ahead === 0) {
      lanes.push({
        lane,
        ahead: 0,
        conflictCount: 0,
        conflictFiles: [],
        soleBlocker: null,
        classification: classifyLane({ ahead: 0, conflicts: 0, abandonedAbove: DEFAULT_ABANDONED_ABOVE }),
      });
      continue;
    }
    const merged = spawnSync(
      "git",
      ["-C", REPO, "merge-tree", "--write-tree", "--name-only", "--no-messages", base, lane],
      {
        encoding: "utf8",
        timeout: 120_000,
        maxBuffer: 64 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_OBJECT_DIRECTORY: objectDir,
          GIT_ALTERNATE_OBJECT_DIRECTORIES: objectsDir,
        },
      },
    );
    if (merged.error) throw merged.error;
    let parsed;
    try {
      parsed = parseMergeTree(merged.stdout ?? "", merged.status ?? 2);
    } catch (error) {
      console.error(`gen-admin-merge-health: ${lane} could not be measured — ${error instanceof Error ? error.message : String(error)}`);
      process.exit(2);
    }
    const conflictFiles = [...new Set(parsed.files)].sort();
    const soleBlocker = conflictFiles.length === 1 ? conflictFiles[0] : null;
    lanes.push({
      lane,
      ahead,
      conflictCount: conflictFiles.length,
      conflictFiles,
      soleBlocker,
      classification: classifyLane({
        ahead,
        conflicts: conflictFiles.length,
        abandonedAbove: DEFAULT_ABANDONED_ABOVE,
      }),
    });
  }
} finally {
  rmSync(objectDir, { recursive: true, force: true });
}

if (lanes.length === 0) {
  console.error(`gen-admin-merge-health: ${REPO} has no refs/heads/lane/* branches to measure`);
  process.exit(2);
}

const record = buildMergeHealthRecord({
  base: { ref: base, sha: baseSha, committed: baseCommitted },
  lanes,
  abandonedAbove: DEFAULT_ABANDONED_ABOVE,
  measuredAt: new Date().toISOString(),
});

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`, "utf8");
const b = record.buckets;
console.log(
  `gen-admin-merge-health: wrote ${OUT} — ${record.laneCount} lane branches · ${b.populated} populated · ` +
    `${b.empty} empty · ${b.conflicted} conflicted · clean ${b.clean} · one ${b.one} · few ${b.few} · abandoned ${b.abandoned} · ` +
    `base ${record.base.ref}@${record.base.sha.slice(0, 12)}`,
);

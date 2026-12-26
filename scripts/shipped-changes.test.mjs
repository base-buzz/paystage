import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  collectShippedChanges,
  parseConventionalSubject,
  rowIdFromSubject,
  surfaceOfPath,
  surfacesOfPaths,
  parseChangelog,
} from "./lib/shipped-changes.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "scripts", "shipped-changes.mjs");
const CHECK = join(ROOT, "scripts", "check-shipped-changes.mjs");
const AS_OF = "2026-12-24T12:00:00.000Z";
function makeTempRepo() {
  for (const base of ["/tmp", tmpdir(), ROOT]) {
    try {
      return mkdtempSync(join(base, "paystage-shipped-"));
    } catch {
      /* try the next writable temp root */
    }
  }
  throw new Error("no writable temp directory");
}

function git(cwd, args, env = {}) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
      ...env,
    },
  });
}

function commit(cwd, subject, files, date) {
  for (const [path, content] of Object.entries(files)) {
    const full = join(cwd, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
    git(cwd, ["add", path]);
  }
  const env = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  git(cwd, ["commit", "-q", "-m", subject], env);
  return git(cwd, ["rev-parse", "HEAD"]).trim();
}

function makeFixture() {
  const repo = makeTempRepo();
  git(repo, ["init", "-q"]);
  writeFileSync(join(repo, "CHANGELOG.md"), "# Changelog\n\n## 2026-12-23\n- console nav fix (#1234)\n");
  const shas = {};
  // Old commit first so every later commit's committer date is monotonic in history.
  shas.old = commit(repo, "feat(console): old change (#5)", { "apps/console/src/old.ts": "export {};\n" }, "2026-12-10T10:00:00Z");
  // Initial non-user commit establishes history.
  shas.init = commit(repo, "chore: initial", { "README.md": "fixture\n" }, "2026-12-19T10:00:00Z");
  shas.vapi = commit(repo, "fix(vapi): parse the callback body", { "integrations/vapi/index.ts": "export const vapi = true;\n" }, "2026-12-21T10:00:00Z");
  shas.launch = commit(repo, "feat(launch): publish the launch note", { "launch/note.md": "launch\n" }, "2026-12-21T11:00:00Z");
  shas.mcp = commit(repo, "fix(mcp): reject an over-cap challenge (#99)", { "packages/mcp/src/index.ts": "export const fixed = true;\n" }, "2026-12-22T10:00:00Z");
  // Excluded: non-user prefix, non-user path, unprefixed, outside window.
  shas.chore = commit(repo, "chore(console): bump version (#2)", { "apps/console/package.json": "{}\n" }, "2026-12-22T11:00:00Z");
  shas.scripts = commit(repo, "feat(scripts): internal generator", { "scripts/internal.mjs": "export {};\n" }, "2026-12-22T12:00:00Z");
  shas.docs = commit(repo, "fix(docs): only docs", { "docs/backlog.md": "docs\n" }, "2026-12-22T13:00:00Z");
  shas.unprefixed = commit(repo, "tweak console copy", { "apps/console/src/copy.ts": "export {};\n" }, "2026-12-22T14:00:00Z");
  shas.console = commit(repo, "feat(console): add the shipped-changes panel (#1234)", { "apps/console/src/panel.tsx": "export const panel = 1;\n" }, "2026-12-23T10:00:00Z");
  git(repo, ["tag", "v2026.12.23-console-0.1.0", shas.console]);
  return { repo, shas };
}

let fixture;
test.before(() => { fixture = makeFixture(); });
test.after(() => { if (fixture?.repo) rmSync(fixture.repo, { recursive: true, force: true }); });

test("parsers cover conventional prefixes, row ids, surfaces and changelog blocks", () => {
  assert.deepEqual(parseConventionalSubject("feat(mint402): funnel nav (#1259)"), {
    type: "feat",
    scope: "mint402",
    breaking: false,
    description: "funnel nav (#1259)",
  });
  assert.equal(parseConventionalSubject("admin: not a user-visible prefix").type, "admin");
  assert.equal(parseConventionalSubject("not a conventional subject"), null);
  assert.equal(parseConventionalSubject("fix(#1198)!: breaking fix").breaking, true);
  assert.equal(rowIdFromSubject("feat(console): x (#1234)"), 1234);
  assert.equal(rowIdFromSubject("fix(#1198): scope row"), 1198);
  assert.equal(rowIdFromSubject("feat(1097): no hash"), null);
  assert.equal(surfaceOfPath("apps/console/src/a.tsx"), "apps/console");
  assert.equal(surfaceOfPath("packages/mcp/src/index.ts"), "packages/mcp");
  assert.equal(surfaceOfPath("integrations/vapi/index.ts"), "integrations/vapi");
  assert.equal(surfaceOfPath("launch/note.md"), "launch");
  assert.equal(surfaceOfPath("scripts/foo.mjs"), null);
  assert.deepEqual(surfacesOfPaths(["apps/console/a.ts", "packages/mcp/b.ts", "apps/console/c.ts"]), {
    surface: "apps/console",
    surfaces: ["apps/console", "packages/mcp"],
  });
  const blocks = parseChangelog("# Changelog\n\n## 2026-12-23\n- thing (#1234)\n\n## 2026-12-22\n- other\n");
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].date, "2026-12-23");
  assert.match(blocks[0].text, /#1234/);
});

test("query returns last week's user-visible rows with tags and changelog joined", () => {
  const out = execFileSync(process.execPath, [CLI, "--repo", fixture.repo, "--as-of", AS_OF], { encoding: "utf8" });
  const rows = JSON.parse(out);
  assert.deepEqual(rows.map((row) => row.sha), [fixture.shas.console, fixture.shas.mcp, fixture.shas.launch, fixture.shas.vapi]);

  const consoleRow = rows.find((row) => row.sha === fixture.shas.console);
  assert.equal(consoleRow.date, "2026-12-23");
  assert.equal(consoleRow.surface, "apps/console");
  assert.equal(consoleRow.row, 1234);
  assert.equal(consoleRow.row_id, 1234);
  assert.equal(consoleRow.title, consoleRow.subject);
  assert.equal(consoleRow.tag, "v2026.12.23-console-0.1.0");
  assert.deepEqual(consoleRow.tags, ["v2026.12.23-console-0.1.0"]);
  assert.equal(consoleRow.changelog.date, "2026-12-23");
  assert.match(consoleRow.changelog.text, /#1234/);
  assert.equal(consoleRow.type, "feat");
  assert.equal(consoleRow.scope, "console");

  const vapiRow = rows.find((row) => row.sha === fixture.shas.vapi);
  assert.equal(vapiRow.surface, "integrations/vapi");
  assert.equal(vapiRow.row, null);
  assert.equal(vapiRow.row_id, null);
  assert.equal(vapiRow.tag, null);
  assert.equal(vapiRow.changelog, null);

  const launchRow = rows.find((row) => row.sha === fixture.shas.launch);
  assert.equal(launchRow.surface, "launch");

  const excluded = [fixture.shas.chore, fixture.shas.scripts, fixture.shas.docs, fixture.shas.unprefixed, fixture.shas.old];
  for (const sha of excluded) assert.equal(rows.some((row) => row.sha === sha), false, `${sha} should be excluded`);
});

test("library windows exactly the last 7 days and joins tags/changelog", () => {
  const rows = collectShippedChanges({ repo: fixture.repo, asOf: AS_OF });
  assert.equal(rows.length, 4);
  assert.ok(rows.every((row) => row.date >= "2026-12-18" && row.date <= "2026-12-24"));
  const narrow = collectShippedChanges({ repo: fixture.repo, asOf: AS_OF, days: 3 });
  assert.deepEqual(narrow.map((row) => row.sha), [fixture.shas.console, fixture.shas.mcp]);
});

test("the feature-arm test can read the query output: row_id/title lines, newest first", () => {
  // The feature-post arm (test/feature-changes.test.mjs in ops) takes --rows with this output and
  // generates one line per row that carries a row id: `#<row_id> <title>`, newest first.
  const out = execFileSync(process.execPath, [CLI, "--repo", fixture.repo, "--as-of", AS_OF], { encoding: "utf8" });
  const rows = JSON.parse(out);
  const lines = rows
    .filter((row) => row.row_id != null && row.title)
    .map((row) => `#${row.row_id} ${String(row.title).replace(/\s+/g, " ").trim()}`);
  assert.deepEqual(lines, [
    "#1234 feat(console): add the shipped-changes panel (#1234)",
    "#99 fix(mcp): reject an over-cap challenge (#99)",
  ]);
  assert.ok(rows.every((row) => "row_id" in row && "title" in row));
});

test("check passes when every user-surface feat/fix in the last 7 days is recorded", () => {
  const result = spawnSync(process.execPath, [CHECK, "--repo", fixture.repo, "--as-of", AS_OF], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /4 user-visible change\(s\) in the last 7 days, all recorded/);
});

test("check fails on an unrecorded feat/fix on a user surface, naming it", () => {
  const rows = collectShippedChanges({ repo: fixture.repo, asOf: AS_OF })
    .filter((row) => row.sha !== fixture.shas.mcp);
  const rowsFile = join(fixture.repo, "rows-missing.json");
  writeFileSync(rowsFile, JSON.stringify(rows));
  const result = spawnSync(process.execPath, [CHECK, "--repo", fixture.repo, "--as-of", AS_OF, "--rows", rowsFile], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unrecorded fix on a user surface/);
  assert.match(result.stderr, new RegExp(fixture.shas.mcp.slice(0, 7)));
  assert.match(result.stderr, /packages\/mcp/);
});

test("check fails when the window returns no rows for the last 7 days", () => {
  const result = spawnSync(process.execPath, [CHECK, "--repo", fixture.repo, "--as-of", AS_OF, "--days", "1"], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /returns no user-visible changes/);
});

test("check rejects a row outside the last 7 days", () => {
  const rows = collectShippedChanges({ repo: fixture.repo, asOf: AS_OF });
  const old = collectShippedChanges({ repo: fixture.repo, asOf: AS_OF, days: 30 })
    .find((row) => row.sha === fixture.shas.old);
  const rowsFile = join(fixture.repo, "rows-stale.json");
  writeFileSync(rowsFile, JSON.stringify([...rows, old]));
  const result = spawnSync(process.execPath, [CHECK, "--repo", fixture.repo, "--as-of", AS_OF, "--rows", rowsFile], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not a user-surface feat\/fix\/perf commit in the last 7 days/);
});

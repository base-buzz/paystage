#!/usr/bin/env node
/**
 * #1139 — the admin-table guard's own tests.
 *
 * The contract is the exit code, and there is one fixture per §4 rule so a rule that stops firing is a
 * failing test rather than a guide nobody notices drifting:
 *
 *   0  every rule holds (or the site is in the dated ALLOW list)
 *   1  a violation of table-class, page-frame, paging or filter-label
 *
 * A sixth test runs the guard over the committed tree: it must exit 0 and it must still be finding the
 * pre-existing sites in ALLOW, because an allowlist that silently matches nothing is a check that has
 * quietly widened.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";

const GUARD = new URL("./check-admin-tables.mjs", import.meta.url).pathname;

/** A temp root with exactly the files given; the caller removes it. */
function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "admin-tables-"));
  for (const [path, body] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, body);
  }
  return root;
}

function run(root, args = []) {
  const argv = root ? [GUARD, "--root", root, ...args] : [GUARD, ...args];
  const result = spawnSync(process.execPath, argv, { encoding: "utf8" });
  return { status: result.status, stderr: result.stderr, stdout: result.stdout };
}

function checkFixture(files) {
  const root = fixture(files);
  try {
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const PAGE = 'apps/console/src/app/(admin)/widgets/page.tsx';
const TABLE = 'apps/console/src/components/admin/WidgetTable.tsx';

const FRAME = `      <h1 className="admin-title">Widgets</h1>
      <p className="admin-lead">Widgets, not promises.</p>`;

test("a table class outside the allowlist fails with exit 1", () => {
  const { status, stderr } = checkFixture({
    [TABLE]: `export function WidgetTable() {
  return <table className="admin-table admin-legacy-table"><tbody /></table>;
}
`,
  });
  assert.equal(status, 1);
  assert.match(stderr, /table-class/);
  assert.match(stderr, /admin-legacy-table/);
});

test("a table page missing admin-title and admin-lead fails with exit 1", () => {
  const { status, stderr } = checkFixture({
    [PAGE]: `export default function Page() {
  return <main>
      <h1 className="admin-title">Widgets</h1>
      <table className="admin-table"><tbody /></table>
    </main>;
}
`,
  });
  assert.equal(status, 1);
  assert.match(stderr, /page-frame/);
  assert.match(stderr, /admin-lead/);
});

test("page=/pageSize= paging or an infinite-scroll sentinel fails with exit 1", () => {
  const { status, stderr } = checkFixture({
    [TABLE]: `export function WidgetTable() {
  const sp = new URLSearchParams({ page: "1", pageSize: "50" });
  const node = document.body;
  const io = new IntersectionObserver(() => io.observe(node));
  return <table className="admin-table" data-query={sp.toString()} />;
}
`,
  });
  assert.equal(status, 1);
  assert.match(stderr, /paging/);
  assert.match(stderr, /pageSize/);
  assert.match(stderr, /IntersectionObserver/);
});

test("a filter control without an aria-label fails with exit 1", () => {
  const { status, stderr } = checkFixture({
    [PAGE]: `export default function Page() {
  return <main>
${FRAME}
      <form className="admin-toolbar" role="search">
        <input type="search" placeholder="Search widgets" />
      </form>
      <table className="admin-table"><tbody /></table>
    </main>;
}
`,
  });
  assert.equal(status, 1);
  assert.match(stderr, /filter-label/);
  assert.match(stderr, /aria-label/);
});

test("the sanctioned frame, table classes and labelled filter pass with exit 0", () => {
  const { status, stdout, stderr } = checkFixture({
    [PAGE]: `export default function Page() {
  return <main>
${FRAME}
      <form className="admin-toolbar" role="search">
        <input type="search" aria-label="Search widgets" placeholder="Search widgets" />
      </form>
      <div className="admin-table-wrap">
        <table className="admin-table"><tbody><tr><td className="admin-table-cell-num">1</td></tr></tbody></table>
      </div>
    </main>;
}
`,
  });
  assert.equal(status, 0, stderr);
  assert.match(stdout, /none new/);
  assert.doesNotMatch(stderr, /admin-tables:/);
});

test("the committed tree is clean and still finds its dated allowlist", () => {
  const result = run(undefined, ["--json"]);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.fresh.length, 0);
  assert.ok(report.allowlisted.length > 0, "the pre-existing sites must stay visible in ALLOW");
  assert.ok(report.allowlisted.every((hit) => typeof hit.reason === "string" && hit.reason.length > 20));
});

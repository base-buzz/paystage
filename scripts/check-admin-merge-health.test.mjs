#!/usr/bin/env node
/**
 * #1211 — the merge-health guard's own tests, one fixture per failure shape.
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildMergeHealthRecord } from "./lib/merge-health.mjs";

const GUARD = new URL("./check-admin-merge-health.mjs", import.meta.url).pathname;
const ARTEFACT = "apps/console/src/lib/merge-health.generated.json";
const PANEL = "apps/console/src/components/admin/tabs/MergeHealthPanel.tsx";
const MACHINE_TAB = "apps/console/src/components/admin/tabs/MachineTab.tsx";

function validRecord() {
  const lanes = [
    { lane: "lane/empty", ahead: 0, conflictCount: 0, conflictFiles: [], soleBlocker: null, classification: "empty" },
    { lane: "lane/clean", ahead: 1, conflictCount: 0, conflictFiles: [], soleBlocker: null, classification: "clean" },
    {
      lane: "lane/one",
      ahead: 1,
      conflictCount: 1,
      conflictFiles: ["docs/research-backlog.md"],
      soleBlocker: "docs/research-backlog.md",
      classification: "one",
    },
    {
      lane: "lane/few",
      ahead: 1,
      conflictCount: 2,
      conflictFiles: ["bin/a.mjs", "bin/b.mjs"],
      soleBlocker: null,
      classification: "few",
    },
    {
      lane: "lane/abandoned",
      ahead: 1,
      conflictCount: 11,
      conflictFiles: Array.from({ length: 11 }, (_, i) => `docs/f${i}.md`).sort(),
      soleBlocker: null,
      classification: "abandoned",
    },
  ];
  return buildMergeHealthRecord({
    base: {
      ref: "origin/main",
      sha: "a".repeat(40),
      committed: "2026-12-15T01:00:00Z",
    },
    lanes,
    abandonedAbove: 10,
    measuredAt: "2026-12-15T01:05:00.000Z",
  });
}

const VALID_PANEL = `import { Panel } from "@/components/admin/tabs/parts";
export function MeasuredFigure({ baseRef }: { baseRef: string }) {
  assertMergeFigureBaseRef(baseRef);
  return <div data-merge-figure="x" data-base-ref={baseRef} />;
}
export function MergeHealthPanel() {
  const baseRef = "origin/main";
  return <Panel><MeasuredFigure baseRef={baseRef} /></Panel>;
}
`;

function fixture(overrides = {}) {
  const record = overrides.record ?? validRecord();
  const files = {
    [ARTEFACT]: overrides.artefact ?? JSON.stringify(record, null, 2),
    [PANEL]: overrides.panel ?? VALID_PANEL,
    [MACHINE_TAB]: overrides.machineTab ?? "export function MachineTab() { return <MergeHealthPanel />; }\n",
    ...(overrides.extra ?? {}),
  };
  const root = mkdtempSync(join(tmpdir(), "admin-merge-health-"));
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
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function checkFixture(overrides) {
  const root = fixture(overrides);
  try {
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the valid snapshot and panel pass with exit 0", () => {
  const { status, stdout, stderr } = checkFixture();
  assert.equal(status, 0, stderr);
  assert.match(stdout, /admin-merge-health: ok/);
});

test("a base ref of local main fails with exit 1", () => {
  const record = validRecord();
  record.base.ref = "main";
  const { status, stderr } = checkFixture({ record });
  assert.equal(status, 1);
  assert.match(stderr, /\[base-ref\]/);
  assert.match(stderr, /origin\/main/);
});

test("a missing base ref fails with exit 1", () => {
  const record = validRecord();
  delete record.base;
  const { status, stderr } = checkFixture({ record });
  assert.equal(status, 1);
  assert.match(stderr, /\[base-ref\]/);
  assert.match(stderr, /missing/);
});

test("a lane conflicted on more than ten files must be abandoned", () => {
  const record = validRecord();
  const lane = record.lanes.find((row) => row.lane === "lane/abandoned");
  lane.classification = "few";
  const { status, stderr } = checkFixture({ record });
  assert.equal(status, 1);
  assert.match(stderr, /\[abandoned\]/);
  assert.match(stderr, /expected "abandoned"/);
});

test("abandoned lanes counted in mergeWork fail", () => {
  const record = validRecord();
  record.buckets.mergeWork = record.buckets.clean + record.buckets.one + record.buckets.few + record.buckets.abandoned;
  const { status, stderr } = checkFixture({ record });
  assert.equal(status, 1);
  assert.match(stderr, /mergeWork/);
});

test("a panel rendering a raw Figure without its base ref fails", () => {
  const { status, stderr } = checkFixture({
    panel: `export function MergeHealthPanel() {
  assertMergeFigureBaseRef(baseRef);
  const baseRef = "origin/main";
  return <div data-merge-figure="x" data-base-ref={baseRef}><Figure value="9" /></div>;
}
<MeasuredFigure baseRef={baseRef} />`,
  });
  assert.equal(status, 1);
  assert.match(stderr, /\[panel-base-ref\]/);
  assert.match(stderr, /raw <Figure>/);
});

test("a panel without the base-ref guard or attribute fails", () => {
  const noGuard = checkFixture({
    panel: `export function MergeHealthPanel() {
  const baseRef = "origin/main";
  return <div data-merge-figure="x" data-base-ref={baseRef} />;
}
<MeasuredFigure baseRef={baseRef} />`,
  });
  assert.equal(noGuard.status, 1);
  assert.match(noGuard.stderr, /\[panel-base-ref\]/);
  assert.match(noGuard.stderr, /assertMergeFigureBaseRef/);

  const noAttr = checkFixture({
    panel: `export function MergeHealthPanel() {
  assertMergeFigureBaseRef(baseRef);
  const baseRef = "origin/main";
  return <div data-merge-figure="x" />;
}
<MeasuredFigure baseRef={baseRef} />`,
  });
  assert.equal(noAttr.status, 1);
  assert.match(noAttr.stderr, /\[panel-base-ref\]/);
  assert.match(noAttr.stderr, /data-base-ref/);
});

test("the committed tree is clean", () => {
  const result = run(undefined, ["--json"]);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.hits.length, 0);
});

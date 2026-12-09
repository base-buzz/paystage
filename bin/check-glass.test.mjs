#!/usr/bin/env node
/**
 * Fixtures for the three ways glass can land where it must not, plus the clean case and the
 * tier-reachability contract. `node --test bin/check-glass.test.mjs`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CHECKER = resolve(dirname(fileURLToPath(import.meta.url)), "check-glass.mjs");

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "glass-fixture-"));
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents);
  }
  return root;
}

function run(root) {
  return spawnSync(process.execPath, [CHECKER, "--root", root], { encoding: "utf8" });
}

function withFixture(files, fn) {
  const root = fixture(files);
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("fails when a data route imports glass", () => {
  withFixture(
    {
      "apps/demo/src/app/api/price/route.ts": `import { GlassButton } from "@paystage/glass";\nexport function GET() { return Response.json({ ok: true }); }\n`,
    },
    (root) => {
      const result = run(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /data route imports @paystage\/glass/);
      assert.match(result.stderr, /1 violation/);
    },
  );
});

test("fails when a data route imports the package stylesheet", () => {
  withFixture(
    {
      "apps/demo/src/pages/api/list.ts": `import "@paystage/glass/tokens.css";\nexport default function handler() {}\n`,
    },
    (root) => {
      const result = run(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /data route imports @paystage\/glass/);
    },
  );
});

test("fails when a server component imports glass", () => {
  withFixture(
    {
      "apps/demo/src/app/page.tsx": `import { GlassButton } from "@paystage/glass";\nexport default function Page() {\n  return <GlassButton>Act</GlassButton>;\n}\n`,
    },
    (root) => {
      const result = run(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /server component imports @paystage\/glass/);
    },
  );
});

test("fails when glass reaches the402pump.fun", () => {
  withFixture(
    {
      "apps/console/src/app/arena/page.tsx": `"use client";\nimport { GlassButton } from "@paystage/glass";\nexport default function Page() {\n  return <GlassButton>Join</GlassButton>;\n}\n`,
    },
    (root) => {
      const result = run(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /reaches the402pump\.fun/);
    },
  );
});

test("passes a client component outside the plain app and a glass-free data route", () => {
  withFixture(
    {
      "apps/console/src/components/CopyCommand.tsx": `"use client";\nimport { GlassButton } from "@paystage/glass";\nexport function CopyCommand() {\n  return <GlassButton>Copy</GlassButton>;\n}\n`,
      "apps/console/src/app/api/health/route.ts": `export function GET() { return Response.json({ ok: true }); }\n`,
    },
    (root) => {
      const result = run(root);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /glass: 5 verbs, no glass in a data route/);
    },
  );
});

test("fails when a verb does not route its tier through glassAttrs()", () => {
  withFixture(
    {
      "packages/glass/index.ts": `export { GlassButton, GlassSlideToConfirm, GlassDialog, GlassToaster, GlassTabs } from "./components";\n`,
      "packages/glass/components.tsx": [
        `export function GlassButton() { return <button {...glassAttrs()} />; }`,
        `export function GlassSlideToConfirm() { return <div {...glassAttrs()} />; }`,
        `export function GlassDialog() { return <div {...glassAttrs()} />; }`,
        `export function GlassToaster() { return <ol {...glassAttrs()} />; }`,
        `export function GlassTabs() { return <div />; }`,
      ].join("\n"),
    },
    (root) => {
      const result = run(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /GlassTabs does not route its tier through glassAttrs/);
    },
  );
});

test("fails when the export list grows past the five verbs", () => {
  withFixture(
    {
      "packages/glass/index.ts": `export { GlassButton, GlassSlideToConfirm, GlassDialog, GlassToaster, GlassTabs, GlassMenu } from "./components";\n`,
    },
    (root) => {
      const result = run(root);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /exactly five verbs/);
    },
  );
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { lintDesign } from "./check-design.mjs";

function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), "paystage-design-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
  }
  return {
    dir,
    run: () => lintDesign({ root: dir, baseline: false }),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("passes a small clean screen with a titled, metad card", () => {
  const f = fixture({
    "screen.tsx": `
      export function Clean() {
        return (
          <section className="admin-card admin-card-pad">
            <h2 className="admin-section">Prospects</h2>
            <p className="admin-meta">106 sources · read 2026-12-14</p>
            <table>
              <thead><tr><th>Host</th><th>Status</th></tr></thead>
              <tbody><tr><td>example.com</td><td>review</td></tr></tbody>
            </table>
          </section>
        );
      }`,
    "screen.css": `body { font-size: 14px; } .admin-meta { font-size: 11px; }`,
  });
  try {
    const result = f.run();
    assert.equal(result.violations, 0, JSON.stringify(result.findings, null, 2));
  } finally {
    f.cleanup();
  }
});

test("fails a table cell over 40 characters", () => {
  const f = fixture({
    "screen.tsx": `<table><tbody><tr><td>This cell holds a whole sentence and is far longer than forty characters.</td></tr></tbody></table>`,
  });
  try {
    const result = f.run();
    assert.equal(result.violations, 1);
    assert.equal(result.findings[0].rule, "table-cell-length");
  } finally {
    f.cleanup();
  }
});

test("fails an enum column holding free prose", () => {
  const f = fixture({
    "screen.tsx": `<table>
      <thead><tr><th>Host</th><th>Gate</th></tr></thead>
      <tbody><tr><td>example.com</td><td>waiting on the operator because the list is not ready</td></tr></tbody>
    </table>`,
  });
  try {
    const result = f.run();
    assert.ok(result.findings.some((finding) => finding.rule === "enum-column-prose"));
  } finally {
    f.cleanup();
  }
});

test("fails the same absence sentence in more than one panel", () => {
  const f = fixture({
    "screen.tsx": `
      const a = "The loop API is not configured on this deployment.";
      const b = "The loop API is not configured on this deployment.";`,
  });
  try {
    const result = f.run();
    assert.ok(result.findings.some((finding) => finding.rule === "repeated-absence-sentence"));
  } finally {
    f.cleanup();
  }
});

test("fails a reused absence constant in more than one panel", () => {
  const f = fixture({
    "screen.tsx": `
      const ABSENT = "The loop API is not configured on this deployment.";
      const a = () => <p>{ABSENT}</p>;
      const b = () => <p>{ABSENT}</p>;`,
  });
  try {
    const result = f.run();
    assert.ok(result.findings.some((finding) => finding.rule === "repeated-absence-sentence"));
  } finally {
    f.cleanup();
  }
});

test("fails a card with no title and a card with no meta", () => {
  const f = fixture({
    "screen.tsx": `
      <>
        <section className="admin-card"><p className="admin-meta">has meta, no title</p></section>
        <section className="admin-card"><h2>Has title, no meta</h2></section>
      </>`,
  });
  try {
    const result = f.run();
    assert.ok(result.findings.some((finding) => finding.rule === "card-no-title"));
    assert.ok(result.findings.some((finding) => finding.rule === "card-no-meta"));
  } finally {
    f.cleanup();
  }
});

test("fails body text below 12px in CSS and inline JSX", () => {
  const f = fixture({
    "screen.css": `p { font-size: 11px; }`,
    "screen.tsx": `<p style={{ fontSize: 10 }}>tiny body copy</p>`,
  });
  try {
    const result = f.run();
    const small = result.findings.filter((finding) => finding.rule === "body-text-too-small");
    assert.equal(small.length, 2, JSON.stringify(result.findings, null, 2));
  } finally {
    f.cleanup();
  }
});

test("allows a label/meta below 12px and a definition row with prose", () => {
  const f = fixture({
    "screen.css": `.admin-meta { font-size: 11px; } .chip { font-size: 10px; }`,
    "screen.tsx": `<table><tbody><tr><th>Effect</th><td>This definition value is prose and is allowed to wrap across lines.</td></tr></tbody></table>`,
  });
  try {
    const result = f.run();
    assert.equal(result.violations, 0, JSON.stringify(result.findings, null, 2));
  } finally {
    f.cleanup();
  }
});

/**
 * #1060 · the check must fail on a NEW display-string parse and pass on the known ones, and its
 * allowlist must never be able to swallow a new site silently. Fixtures are written into a temp
 * tree with the same layout, then the script is copied in so ROOT resolves there.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = new URL("./check-display-numbers.mjs", import.meta.url).pathname;

function tree(files, { allow = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "display-numbers-"));
  mkdirSync(join(dir, "scripts"), { recursive: true });
  copyFileSync(SCRIPT, join(dir, "scripts/check-display-numbers.mjs"));
  for (const [rel, body] of Object.entries(files)) {
    const p = join(dir, rel);
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, body);
  }
  if (allow.length) {
    const p = join(dir, "scripts/check-display-numbers.mjs");
    let src = readFileSync(p, "utf8");
    for (const [site, why] of allow) src = src.replace(/const ALLOW = new Map\(\[/, `const ALLOW = new Map([\n  ["${site}", "${why}"],`);
    writeFileSync(p, src);
  }
  return dir;
}

const run = (dir, args = []) => {
  try {
    const out = execFileSync("node", [join(dir, "scripts/check-display-numbers.mjs"), ...args], { cwd: dir, encoding: "utf8" });
    return { code: 0, out };
  } catch (e) {
    return { code: e.status, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
};

const SITE = 'apps/console/src/panel.tsx';

test("a new display-string parse fails, naming the file and line", () => {
  const dir = tree({ [SITE]: 'const days = Number(snapshot.window?.match(/\\d+/)?.[0]);\n' });
  const r = run(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /panel\.tsx:1 parses a display string/);
});

test("the split-then-Number shape is caught", () => {
  const dir = tree({ [SITE]: 'const [a, b] = String(latest.headline).split("/");\nconst n = Number(a);\n' });
  const r = run(dir);
  assert.equal(r.code, 1, r.out);
});

test("legitimate numeric parsing is not flagged", () => {
  const dir = tree({ [SITE]: 'const n = Number(row.count);\nconst m = Number(process.env.WINDOW_DAYS ?? 7);\n' });
  const r = run(dir);
  assert.equal(r.code, 0, r.out);
});

test("an allowlisted site passes but is printed by name", () => {
  const site = `${SITE}:1`;
  const dir = tree({ [SITE]: 'const days = Number(snapshot.window?.match(/\\d+/)?.[0]);\n' }, { allow: [[site, "deliberate: fixture"]] });
  const r = run(dir);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /allowed apps\/console\/src\/panel\.tsx:1 — deliberate: fixture/);
});

test("--baseline prints hits without judging them", () => {
  const dir = tree({ [SITE]: 'const days = Number(snapshot.window?.match(/\\d+/)?.[0]);\n' });
  const r = run(dir, ["--baseline"]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /window\?\.match/);
});

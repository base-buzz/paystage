/**
 * #986's guard: the artifact assertion compares the published tarball's `dist/` with a fresh build, like-for-like.
 *
 * The row began as "npm serves a 0.5.1 whose dist differs from main". It did — but the check that reported it compared only the
 * paths both sides happened to share, so a *new* module in the build, or one still on npm but deleted here, was invisible. The
 * negative cases below are the point: an added file and a removed file must both turn the comparison red, and the `.map` files
 * that `files` excludes must not.
 *
 * Offline fixtures only — no npm, no network. Run with `node --test scripts/artifact-dist.test.mjs` (wired into `ci-local` and
 * `ci.yml`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { compareDistTrees, fileEntryMatches, globToRegExp, shippedDistPaths } from "./lib/artifact-dist.mjs";

const GUARD_FILES = ["dist", "!dist/**/*.map"];

/**
 * The tarball `npm view @paystage/x402-guard@0.5.1` fetched on 2026-12-10, hashed per file.
 * Recorded here so the conclusion from the row — real drift, not a false alarm — is pinned by a test rather than a memory.
 */
const PUBLISHED_0_5_1 = {
  "dist/builder-code.d.ts": "0386cdf6500f872a4082b14d33ab6f7e9c46df5c6729c0f84dd310789547c4e5",
  "dist/builder-code.js": "c8c1ecec225d169edb3179d72c59a4435f3f2c0f57ef7f24f1a27b83e741130d",
  "dist/challenge-predicate.d.ts": "9db86b6fddbab1b8b78da2cd39b9abd26431ce3c837320dcf8030876d235303b",
  "dist/challenge-predicate.js": "6a3bc2a975fa22a824f21eb42f4139a51d03eb180377fd8bd4ded288b7790825",
  "dist/client-hook.d.ts": "dd429865d75a9b957c34a635dc500023895b6ccf44df1969e9dc6fd6faf09395",
  "dist/client-hook.js": "234925d06ae4c0285130336bab2d56768e5e18027f84cbb2fcda2e4a24e98789",
  "dist/index.d.ts": "dd32611dd57272603170271558ea5514225b19a67c58dcb0e584bec9ec4cf645",
  "dist/index.js": "bb8c0ef33bd702854d115bd3f3e6739b19c6601c981f39a2ca9d0af50fbd54da",
  "dist/onreview-probe.d.ts": "c4f9d1ed072d6b15d83aa9018f63cf1e0c42ab862004e72b2ee2cc4776e9d370",
  "dist/onreview-probe.js": "6353ff1f67185fe51478a58a923e0bca51aab9aec5dfcf4a831334caf38959c3",
  "dist/signer.d.ts": "12a19fa18bae1ee29d7e7e7f0d0be121faad1217e313c2cf53ceef1d354a220f",
  "dist/signer.js": "ce596afa2d1fa1e141a711b6813569f07fb7fc41de08c9f3a7402cbb13194769",
  "dist/verifier-hook.d.ts": "1e2dfb5934a60f6bee32a546353ff8eba43ec524a842608f9e6dd1992eae809a",
  "dist/verifier-hook.js": "eb4d4dcfa46555286454c1d5a9410989212f97dd5b0571652961d98629efe6a2",
};

/**
 * The same package built fresh from this worktree on 2026-12-10. Four files differ — the telemetry label in `index` and the
 * requirement-relative guard in `client-hook`; the other ten are byte-identical, and the seven `.map` files below are excluded by
 * the package's `files` filter.
 */
const FRESH_MAIN = {
  ...PUBLISHED_0_5_1,
  "dist/client-hook.d.ts": "ed573525cb1c263369793397aecd3dc607d91310e7f13149a6df757a75b361ac",
  "dist/client-hook.js": "333a2c389e069b945c0ff6215db7579321c2b0f731a9536702bb7d5162e7fdeb",
  "dist/index.d.ts": "7639d2a66ba3f1f9b6560c3d9a24c4648772acf3c630f8c11d75388b3195646d",
  "dist/index.js": "d9d95ec17628af132ab5477bdaca0a39009432f9baf56e208745184bda94dd9b",
  "dist/builder-code.d.ts.map": "2f6d0d0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b",
  "dist/challenge-predicate.d.ts.map": "2f6d0d0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b",
  "dist/client-hook.d.ts.map": "2f6d0d0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b",
  "dist/index.d.ts.map": "2f6d0d0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b",
  "dist/onreview-probe.d.ts.map": "2f6d0d0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b",
  "dist/signer.d.ts.map": "2f6d0d0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b",
  "dist/verifier-hook.d.ts.map": "2f6d0d0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b6b0a4a1b6b",
};

const FRESH_SHIPPED = Object.fromEntries(Object.entries(FRESH_MAIN).filter(([path]) => !path.endsWith(".map")));

const compare = (shipped, local, files = GUARD_FILES) =>
  compareDistTrees({ shippedDist: new Map(Object.entries(shipped)), localDist: new Map(Object.entries(local)), files });

test("#986: the published 0.5.1 differs from a fresh build in exactly the four evidenced files", () => {
  const { differing, missing, extra, compared } = compare(PUBLISHED_0_5_1, FRESH_MAIN);
  assert.deepEqual([...differing].sort(), [
    "dist/client-hook.d.ts",
    "dist/client-hook.js",
    "dist/index.d.ts",
    "dist/index.js",
  ]);
  assert.deepEqual(missing, []);
  assert.deepEqual(extra, []);
  assert.equal(compared, 14, ".map files must not inflate the compared count — `files` excludes them");
});

test("#986: a module in the fresh build that the tarball never shipped is a mismatch (the old comparison was blind to it)", () => {
  const local = { ...FRESH_MAIN, "dist/new-guard.d.ts": "a".repeat(64), "dist/new-guard.js": "b".repeat(64) };
  const { differing, missing, extra } = compare(FRESH_SHIPPED, local);
  assert.deepEqual(missing.sort(), ["dist/new-guard.d.ts", "dist/new-guard.js"]);
  assert.deepEqual(differing, []);
  assert.deepEqual(extra, []);
});

test("#986: a module still on npm but deleted from this build is a mismatch too", () => {
  const local = { ...FRESH_MAIN };
  delete local["dist/onreview-probe.js"];
  delete local["dist/onreview-probe.d.ts"];
  const { differing, missing, extra } = compare(FRESH_SHIPPED, local);
  assert.deepEqual(extra.sort(), ["dist/onreview-probe.d.ts", "dist/onreview-probe.js"]);
  assert.deepEqual(missing, []);
  assert.deepEqual(differing, []);
});

test("#986: identical shipped trees pass even when the build carries excluded .map files", () => {
  const { differing, missing, extra, compared } = compare(FRESH_SHIPPED, FRESH_MAIN);
  assert.deepEqual([differing, missing, extra], [[], [], []]);
  assert.equal(compared, 14);
});

test("#986: `files` filtering uses directory entries and `!` exclusions, not a hardcoded .map rule", () => {
  const paths = ["dist/a.js", "dist/a.js.map", "dist/nested/b.js", "dist-server.js"];
  assert.deepEqual(shippedDistPaths(paths, ["dist", "!dist/**/*.map"]), ["dist/a.js", "dist/nested/b.js"]);
  assert.deepEqual(shippedDistPaths(paths, ["dist"]), ["dist/a.js", "dist/a.js.map", "dist/nested/b.js"]);
  assert.deepEqual(shippedDistPaths(paths, ["dist/**/*.js"]), ["dist/a.js", "dist/nested/b.js"]);
  assert.deepEqual(shippedDistPaths(paths, []), paths, "no files entries means nothing is excluded");
  assert.equal(fileEntryMatches("dist/nested/b.js", "dist"), true);
  assert.equal(fileEntryMatches("dist-server.js", "dist"), false, "a directory entry must not match a prefix sibling");
  assert.equal(globToRegExp("dist/**/*.map").test("dist/deep/b.js.map"), true);
  assert.equal(globToRegExp("dist/**/*.map").test("dist/b.js"), false);
});

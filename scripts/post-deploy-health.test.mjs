#!/usr/bin/env node
/**
 * #1229's post-deploy probe: the failure cases are fixtures, and the workflow wiring is asserted in the same suite so a
 * probe that exists but never runs after a deploy fails the check.
 *
 *   node --test scripts/post-deploy-health.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_MARKER, PATHS, buildUrl, candidateBody, candidateSha, candidateTitle, ensureCandidate,
  evaluatePostDeploy, findOpenCandidate,
} from "./post-deploy-health.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts/post-deploy-health.mjs");
const SHA = "a".repeat(40);

function mockFetch({ statuses = {}, rootBody = `<html>${DEFAULT_MARKER}</html>`, build = { sha: SHA, built_at: "2026-12-14T00:00:00Z", source: "ci" } } = {}) {
  return async (url) => {
    const u = new URL(url);
    if (u.pathname === "/api/build") {
      if (build instanceof Error) throw build;
      const body = typeof build.raw === "string" ? build.raw : JSON.stringify({ sha: build.sha, built_at: build.built_at, source: build.source });
      return { status: build.status ?? 200, ok: (build.status ?? 200) === 200, text: async () => body };
    }
    const entry = statuses[u.pathname];
    if (entry instanceof Error) throw entry;
    const status = typeof entry === "number" ? entry : 200;
    return { status, ok: status === 200, text: async () => (u.pathname === "/" ? rootBody : "ok") };
  };
}

test("a healthy deploy checks every path, the marker and the commit", async () => {
  const ev = await evaluatePostDeploy({ expectedSha: SHA, fetchImpl: mockFetch() });
  assert.equal(ev.ok, true);
  assert.equal(ev.markerPresent, true);
  assert.equal(ev.liveSha, SHA);
  assert.equal(ev.shaMatch, true);
  assert.deepEqual(ev.checks.map((c) => c.path), PATHS);
  assert.match(ev.detail, /every path is 200/);
});

test("a non-200 path fails the probe and names the path and status", async () => {
  const ev = await evaluatePostDeploy({ expectedSha: SHA, fetchImpl: mockFetch({ statuses: { "/console": 503 } }) });
  assert.equal(ev.ok, false);
  assert.match(ev.detail, /\/console: HTTP 503/);
  assert.equal(ev.checks.find((c) => c.path === "/console").status, 503);
});

test("a 200 without the marker is unhealthy, because a blank page is not a working console", async () => {
  const ev = await evaluatePostDeploy({ expectedSha: SHA, fetchImpl: mockFetch({ rootBody: "<html>not the console</html>" }) });
  assert.equal(ev.ok, false);
  assert.equal(ev.markerPresent, false);
  assert.match(ev.detail, /marker .* absent/);
});

test("a deploy that served the wrong commit fails the probe", async () => {
  const ev = await evaluatePostDeploy({ expectedSha: SHA, fetchImpl: mockFetch({ build: { sha: "b".repeat(40), built_at: "2026-12-14T00:00:00Z", source: "ci" } }) });
  assert.equal(ev.ok, false);
  assert.equal(ev.shaMatch, false);
  assert.match(ev.detail, /expected a{40}/);
  assert.equal(ev.liveSha, "b".repeat(40));
});

test("an unreachable path or unreadable build stamp is a failure, never a silent pass", async () => {
  const unreachable = await evaluatePostDeploy({ expectedSha: SHA, fetchImpl: mockFetch({ statuses: { "/": new Error("connect ECONNREFUSED") } }) });
  assert.equal(unreachable.ok, false);
  assert.match(unreachable.detail, /unreachable: connect ECONNREFUSED/);
  const noStamp = await evaluatePostDeploy({ expectedSha: SHA, fetchImpl: mockFetch({ build: { raw: "{}" } }) });
  assert.equal(noStamp.ok, false);
  assert.match(noStamp.detail, /carries no commit sha/);
});

test("the candidate carries the evidence and the push identity's one command, and never claims the probe reverted", async () => {
  const ev = await evaluatePostDeploy({ expectedSha: SHA, fetchImpl: mockFetch({ statuses: { "/console": 500 } }), now: () => new Date("2026-12-14T01:02:03Z") });
  const body = candidateBody(ev, { runUrl: "https://github.com/base-buzz/paystage/actions/runs/42" });
  assert.equal(candidateSha(ev), SHA);
  assert.match(candidateTitle(ev), /revert-candidate: console deploy aaaaaaaaaaaa failed/);
  assert.match(body, /candidate, not a revert/);
  assert.match(body, /runs\/42/);
  assert.match(body, /\/console` \| 500 \| \*\*FAIL\*\*/);
  assert.match(body, new RegExp(`revert-merge\\.mjs ${SHA} --row <row>`));
  assert.match(body, /records the row as `reverted` \(never `closed`\)/);
  assert.match(body, /2026-12-14T01:02:03\.000Z/);
});

test("one candidate per open sha: the same failure twice does not open a second issue", () => {
  const ev = { expectedSha: SHA, liveSha: SHA, detail: "x", at: "now", url: "u", marker: DEFAULT_MARKER, markerPresent: true, build: {}, checks: [] };
  let created = 0, labeled = 0;
  const issues = [];
  const deps = {
    list: () => issues,
    create: (title, body) => { created++; issues.push({ number: 7, title, body, url: "https://github.com/base-buzz/paystage/issues/7" }); return "https://github.com/base-buzz/paystage/issues/7\n"; },
    ensureLabel: () => { labeled++; },
  };
  const first = ensureCandidate({ evaluation: ev, ...deps });
  assert.equal(first.created, true);
  assert.equal(labeled, 1);
  const second = ensureCandidate({ evaluation: ev, ...deps });
  assert.equal(second.created, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.number, 7);
  assert.equal(created, 1, "the second run must not open a second issue");
  assert.equal(labeled, 1);
  assert.equal(findOpenCandidate([{ number: 9, title: "other", body: "sha " + "c".repeat(40), url: "u" }], SHA), null);
});

test("the console deploy workflow runs the probe after Deploy Worker and grants issues: write", () => {
  const wf = readFileSync(join(ROOT, ".github/workflows/deploy-console.yml"), "utf8");
  const deployAt = wf.indexOf("- name: Deploy Worker");
  const probeAt = wf.indexOf("- name: Post-deploy health probe");
  assert.ok(deployAt > 0, "deploy-console.yml has no Deploy Worker step");
  assert.ok(probeAt > deployAt, "the post-deploy probe must run after Deploy Worker");
  assert.match(wf, /issues: write/, "the probe cannot open a revert candidate without issues: write");
  assert.match(wf, /node scripts\/post-deploy-health\.mjs/);
  assert.match(wf, /--expected-sha "\$\{?PAYSTAGE_BUILD_SHA\}?"/);
  assert.match(wf, /GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
});

test("the CLI exits 1 and writes the evidence when the live page is broken", async () => {
  const dir = mkdtempSync(join(tmpdir(), "post-deploy-health-test-"));
  const server = createServer((req, res) => {
    if (req.url?.startsWith("/api/build")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ sha: SHA, built_at: "2026-12-14T00:00:00Z", source: "ci" }));
      return;
    }
    if (req.url === "/console") { res.writeHead(500); res.end("broken"); return; }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url === "/" ? `<html>${DEFAULT_MARKER}</html>` : "ok");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const evidence = join(dir, "evidence.json");
  try {
    // Async spawn: the fixture server runs in this process, so a blocking spawnSync would never let it answer.
    const child = spawn(process.execPath, [
      SCRIPT, "--url", `http://127.0.0.1:${port}/`, "--expected-sha", SHA, "--no-issue",
      "--attempts", "1", "--interval-ms", "0", "--timeout-ms", "2000", "--evidence", evidence, "--json",
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });
    const status = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(status, 1, `expected exit 1, got ${status}: ${stderr || stdout}`);
    const ev = JSON.parse(readFileSync(evidence, "utf8"));
    assert.equal(ev.ok, false);
    assert.match(ev.detail, /\/console: HTTP 500/);
    assert.equal(ev.candidate, null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildUrl joins the base path and cache-busts the stamp", () => {
  assert.match(buildUrl("https://paystage.xyz/", 123), /^https:\/\/paystage\.xyz\/api\/build\?v=123$/);
});

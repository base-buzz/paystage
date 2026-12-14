import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  alertLine,
  firstCalls,
  issueBody,
  issueMarker,
  issueTitle,
  pendingAlerts,
} from "./package-first-call-alert.mjs";

/**
 * #1113: the alert fires once per package and records that it fired.
 *
 * A second external call for the same package is the case this file exists for: `pendingAlerts` must
 * find the recorded issue and return nothing, so the scheduled run opens no second issue.
 */

const SCRIPT = fileURLToPath(new URL("./package-first-call-alert.mjs", import.meta.url));

const events = [
  {
    ts: "2026-12-01T10:00:00.000Z",
    client_package: "@paystage/mcp",
    client_version: "0.8.18",
    source: "unknown-agent",
    caller_provenance: "unknown",
  },
  {
    ts: "2026-12-02T10:00:00.000Z",
    client_package: "@paystage/mcp",
    client_version: "0.8.19",
    source: "unknown-agent",
    caller_provenance: "unknown",
  },
  {
    ts: "2026-12-03T10:00:00.000Z",
    client_package: "@paystage/x402-guard",
    client_version: "0.5.1",
    source: "dev-loadgen",
    caller_provenance: "own-loadgen",
  },
  {
    ts: "2026-12-04T10:00:00.000Z",
    client_package: "@paystage/policy",
    client_version: "0.4.1",
    source: "operator-agent",
    caller_provenance: "unknown",
  },
  {
    ts: "2026-12-05T10:00:00.000Z",
    client_package: "@paystage/preflight",
    client_version: "0.6.2",
    source: "unknown-agent",
    caller_provenance: "own-probe",
  },
];

test("only a non-own call carrying a package is a first-call candidate", () => {
  const candidates = firstCalls(events);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].package, "@paystage/mcp");
  assert.equal(candidates[0].calls, 2);
  // The earliest row's version and provenance win, even though a later row has a newer version.
  assert.equal(candidates[0].version, "0.8.18");
  assert.equal(candidates[0].provenance, "unknown-agent");
  assert.equal(candidates[0].firstCallAt, "2026-12-01T10:00:00.000Z");
});

test("the alert names package, version, provenance and the count", () => {
  const candidate = firstCalls(events)[0];
  const line = alertLine(candidate);
  assert.match(line, /@paystage\/mcp/);
  assert.match(line, /0\.8\.18/);
  assert.match(line, /unknown-agent/);
  assert.match(line, /2 call\(s\)/);

  const body = issueBody(candidate);
  assert.match(body, /@paystage\/mcp/);
  assert.match(body, /0\.8\.18/);
  assert.match(body, /unknown-agent/);
  assert.match(body, /External calls seen: 2/);
  assert.ok(body.includes(issueMarker("@paystage/mcp")));
});

test("a recorded issue suppresses a second alert for the same package", () => {
  const candidates = firstCalls(events);
  const recorded = [{ title: issueTitle("@paystage/mcp"), body: issueBody(candidates[0]) }];

  assert.equal(pendingAlerts(candidates, []).length, 1);
  // A second run with the issue the first run opened must produce nothing.
  assert.deepEqual(pendingAlerts(candidates, recorded), []);
  // A closed issue is still a record.
  assert.deepEqual(pendingAlerts(candidates, [{ ...recorded[0], state: "closed" }]), []);
});

test("a different package still fires while the first is recorded", () => {
  const more = [
    ...events,
    {
      ts: "2026-12-06T10:00:00.000Z",
      client_package: "@paystage/receipt-verify",
      client_version: "0.1.1",
      source: "unknown-agent",
      caller_provenance: "unknown",
    },
  ];
  const candidates = firstCalls(more);
  const recorded = [{ title: issueTitle("@paystage/mcp"), body: "" }];
  const pending = pendingAlerts(candidates, recorded);
  assert.deepEqual(
    pending.map((entry) => entry.package),
    ["@paystage/receipt-verify"],
  );
});

test("the CLI prints an alert once, then stays quiet against the issue it would have opened", () => {
  const dir = mkdtempSync(join(tmpdir(), "package-first-call-"));
  const eventFile = join(dir, "events.json");
  writeFileSync(eventFile, JSON.stringify(events), "utf8");

  const first = spawnSync(process.execPath, [SCRIPT, "--fixture", eventFile, "--dry-run"], {
    encoding: "utf8",
    timeout: 30_000,
  });
  assert.equal(first.status, 10, first.stderr);
  assert.match(first.stdout, /@paystage\/mcp/);

  const issuesFile = join(dir, "issues.json");
  writeFileSync(
    issuesFile,
    JSON.stringify([{ title: issueTitle("@paystage/mcp"), body: issueBody(firstCalls(events)[0]) }]),
    "utf8",
  );

  const second = spawnSync(
    process.execPath,
    [SCRIPT, "--fixture", eventFile, "--issues-fixture", issuesFile, "--dry-run"],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /no new package/);
});

function runScript(args, extraEnv) {
  const child = spawn(process.execPath, [SCRIPT, ...args], {
    env: { ...process.env, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  child.stderr.on("data", (chunk) => (stderr += chunk));
  return new Promise((resolve) => child.on("close", (status) => resolve({ status, stdout, stderr })));
}

test("a recorded issue suppresses the next real run, not just a dry run", async () => {
  const dir = mkdtempSync(join(tmpdir(), "package-first-call-live-"));
  const eventFile = join(dir, "events.json");
  writeFileSync(eventFile, JSON.stringify(events), "utf8");

  const issues = [];
  let created = 0;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
    res.setHeader("content-type", "application/json");
    if (req.method === "GET" && url.pathname.endsWith("/issues")) {
      res.statusCode = 200;
      res.end(JSON.stringify(issues));
      return;
    }
    if (req.method === "POST" && url.pathname.endsWith("/labels")) {
      res.statusCode = 201;
      res.end(JSON.stringify({ name: body?.name }));
      return;
    }
    if (req.method === "POST" && url.pathname.endsWith("/issues")) {
      created += 1;
      const issue = { number: created, title: body.title, body: body.body, labels: body.labels, state: "open" };
      issues.push(issue);
      res.statusCode = 201;
      res.end(JSON.stringify(issue));
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const env = {
    GITHUB_API_URL: `http://127.0.0.1:${port}`,
    GITHUB_TOKEN: "fixture-token",
    GITHUB_REPOSITORY: "base-buzz/paystage",
  };

  try {
    const first = await runScript(["--fixture", eventFile], env);
    assert.equal(first.status, 10, first.stderr);
    assert.equal(created, 1);
    assert.match(first.stdout, /first-external-call: @paystage\/mcp — 0\.8\.18 via unknown-agent, 2 call\(s\)/);
    assert.match(issues[0].body, /@paystage\/mcp/);

    const second = await runScript(["--fixture", eventFile], env);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(created, 1);
    assert.match(second.stdout, /no new package/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

#!/usr/bin/env node
/**
 * One-shot alert when a published package gets its first real external call (#1113).
 *
 * The page shows the event; this is what makes it visible without opening the page. It reads
 * `public.events` for calls that carry a `client_package` and whose provenance is not `our-probe`,
 * `dev-loadgen` or `operator-agent` — the definition written in `apps/console/src/lib/packages.ts`.
 *
 * **It fires once per package and records that it fired.** The record is a GitHub issue labelled
 * `first-external-call`, searched by title and by a marker in the body. A second call for the same
 * package finds the issue and stays quiet; a closed issue still counts as fired. That is the one-shot
 * property, and it is what the test proves without a database.
 *
 *   node scripts/package-first-call-alert.mjs                 # query, open one issue per new package
 *   node scripts/package-first-call-alert.mjs --dry-run       # print, open nothing
 *   node scripts/package-first-call-alert.mjs --fixture f.json --issues-fixture issues.json --dry-run
 *
 * Needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY to read telemetry, and GITHUB_TOKEN +
 * GITHUB_REPOSITORY (or `--repo owner/name`) to record. Exit 0 nothing new · 10 new alert(s)
 * printed/created · 2 could not read or could not record.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const ALERT_LABEL = "first-external-call";

/** The labels that mean this project caused the call. Kept beside the page's definition. */
export const OWN_CALL_LABELS = new Set(["dev-loadgen", "our-probe", "operator-agent"]);

const CALLER_TO_SOURCE = {
  "own-ci": "dev-loadgen",
  "own-loadgen": "dev-loadgen",
  "own-probe": "our-probe",
  "operator-agent": "operator-agent",
  unknown: "unknown-agent",
};

const LEGACY_SOURCE_ALIAS = {
  synthetic: "dev-loadgen", // provenance-wording: stored-value
  test: "our-probe",
  real: "unknown-agent",
  "free-tier": "unknown-agent",
};

/** Fold `caller_provenance` / `source` onto the four public labels, matching the console's reader. */
export function eventProvenance(event) {
  const caller = String(event.caller_provenance ?? "").trim().toLowerCase();
  const mapped = CALLER_TO_SOURCE[caller];
  // `unknown` is the absence of a label on new rows, so it must not shadow a real `source` label on an
  // older row. Only a caller label that actually names a cause wins over `source`.
  if (mapped !== undefined && mapped !== "unknown-agent") return mapped;
  const source = String(event.source ?? "").trim().toLowerCase();
  if (["dev-loadgen", "our-probe", "operator-agent", "unknown-agent"].includes(source)) return source;
  return LEGACY_SOURCE_ALIAS[source] ?? "unknown-agent";
}

/** A call carrying a package that this project did not cause. `unknown-agent` counts. */
export function isExternalAttributedCall(event) {
  if (typeof event.client_package !== "string" || event.client_package.trim() === "") return false;
  return !OWN_CALL_LABELS.has(eventProvenance(event));
}

export function issueTitle(pkg) {
  return `First external call: ${pkg}`;
}

export function issueMarker(pkg) {
  return `<!-- package-first-external-call:${pkg} -->`;
}

/**
 * The earliest external call per package, with the first version, provenance and the number of
 * external calls seen in the fetched set.
 */
export function firstCalls(events) {
  const byPackage = new Map();
  for (const event of events) {
    if (!isExternalAttributedCall(event)) continue;
    const ts = Date.parse(event.ts);
    if (!Number.isFinite(ts)) continue;
    const pkg = event.client_package.trim().toLowerCase();
    const current = byPackage.get(pkg);
    if (!current) {
      byPackage.set(pkg, {
        package: pkg,
        firstCallAt: new Date(ts).toISOString(),
        version: String(event.client_version ?? "").trim() || "version not sent",
        provenance: eventProvenance(event),
        calls: 1,
      });
      continue;
    }
    current.calls += 1;
    if (ts < Date.parse(current.firstCallAt)) {
      current.firstCallAt = new Date(ts).toISOString();
      current.version = String(event.client_version ?? "").trim() || "version not sent";
      current.provenance = eventProvenance(event);
    }
  }
  return [...byPackage.values()].sort(
    (a, b) => a.firstCallAt.localeCompare(b.firstCallAt) || a.package.localeCompare(b.package),
  );
}

/** Candidates that do not already have an issue. This is the whole one-shot rule. */
export function pendingAlerts(candidates, existingIssues) {
  const fired = new Set();
  for (const issue of existingIssues ?? []) {
    const title = String(issue.title ?? "");
    const body = String(issue.body ?? "");
    for (const candidate of candidates) {
      if (title === issueTitle(candidate.package) || body.includes(issueMarker(candidate.package))) {
        fired.add(candidate.package);
      }
    }
  }
  return candidates.filter((candidate) => !fired.has(candidate.package));
}

export function issueBody(candidate) {
  return [
    "A package has its first attributable external call.",
    "",
    `- Package: \`${candidate.package}\``,
    `- First call: ${candidate.firstCallAt}`,
    `- Version: \`${candidate.version}\``,
    `- Provenance: \`${candidate.provenance}\``,
    `- External calls seen: ${candidate.calls}`,
    "",
    "`unknown-agent` is the absence of a label, not a claim that the caller is external. This issue is the one-shot record: a second call for this package will not open another.",
    "",
    issueMarker(candidate.package),
  ].join("\n");
}

export function alertLine(candidate, issueNumber = null) {
  const suffix = issueNumber === null ? "" : ` (issue #${issueNumber})`;
  return `first-external-call: ${candidate.package} — ${candidate.version} via ${candidate.provenance}, ${candidate.calls} call(s), first ${candidate.firstCallAt}${suffix}`;
}

const LIMIT = 20_000;
const EVENT_SELECT = "ts,client_package,client_version,source,caller_provenance";

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : null;
}

function readJson(path, what) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(resolve(path), "utf8"));
  } catch (error) {
    throw new Error(`could not read ${what} ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return Array.isArray(parsed) ? parsed : (parsed.rows ?? parsed.events ?? parsed.issues ?? []);
}

async function readEventsFromSupabase() {
  // The Worker names the project SUPABASE_URL; the console names the same project NEXT_PUBLIC_SUPABASE_URL.
  // Accept either so the alert can run from the environment that already holds the key.
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set");
  }
  const query =
    `events?select=${EVENT_SELECT}&client_package=not.is.null` +
    `&order=ts.asc&limit=${LIMIT}`;
  const res = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/${query}`, {
    headers: { apikey: key, authorization: `Bearer ${key}`, accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`events read failed: HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error("events read returned a non-array body");
  return rows;
}

function githubContext() {
  const token = process.env.GITHUB_TOKEN;
  const repo = argValue("--repo") ?? process.env.GITHUB_REPOSITORY;
  return { token, repo };
}

async function githubFetch(path, init = {}) {
  const { token } = githubContext();
  // GitHub Actions already exports GITHUB_API_URL; honouring it also lets the test point the CLI at a
  // local HTTP server so "records that it fired" is proved on both sides of the wire, not just in memory.
  const base = (process.env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/+$/, "");
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "user-agent": "paystage-package-first-call-alert",
      "x-github-api-version": "2022-11-28",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  return res;
}

async function listAlertIssues(repo) {
  const res = await githubFetch(`/repos/${repo}/issues?state=all&labels=${ALERT_LABEL}&per_page=100`);
  if (!res.ok) throw new Error(`could not list issues: HTTP ${res.status}`);
  const issues = await res.json();
  if (!Array.isArray(issues)) throw new Error("issue list was not an array");
  return issues.filter((issue) => !issue.pull_request);
}

async function ensureLabel(repo) {
  const res = await githubFetch(`/repos/${repo}/labels`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: ALERT_LABEL,
      color: "0E8A16",
      description: "A package's first attributable external call was seen (#1113)",
    }),
  });
  // 422 is "already exists"; everything else that is not 201 is a real failure and is reported below.
  if (res.status !== 201 && res.status !== 422) {
    throw new Error(`could not ensure the ${ALERT_LABEL} label: HTTP ${res.status}`);
  }
}

async function createIssue(repo, candidate) {
  const res = await githubFetch(`/repos/${repo}/issues`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: issueTitle(candidate.package),
      body: issueBody(candidate),
      labels: [ALERT_LABEL],
    }),
  });
  if (!res.ok) throw new Error(`could not open an issue for ${candidate.package}: HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const fixture = argValue("--fixture");
  const issuesFixture = argValue("--issues-fixture");

  let events;
  try {
    events = fixture ? readJson(fixture, "event fixture") : await readEventsFromSupabase();
  } catch (error) {
    console.error(`package-first-call: could not read events — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }

  const candidates = firstCalls(events);
  if (candidates.length === 0) {
    console.log("package-first-call: no package has an attributable external call");
    process.exit(0);
  }

  const { token, repo } = githubContext();
  let existing = [];
  try {
    if (issuesFixture) existing = readJson(issuesFixture, "issues fixture");
    else if (token && repo) existing = await listAlertIssues(repo);
  } catch (error) {
    console.error(`package-first-call: could not read existing alerts — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }

  const pending = pendingAlerts(candidates, existing);

  if (dryRun) {
    if (pending.length === 0) {
      console.log(`package-first-call: no new package (${candidates.length} already recorded)`);
      process.exit(0);
    }
    for (const candidate of pending) console.log(alertLine(candidate));
    process.exit(10);
  }

  if (pending.length === 0) {
    console.log(`package-first-call: no new package (${candidates.length} already recorded)`);
    process.exit(0);
  }

  if (!token || !repo) {
    // Fail loudly rather than printing an alert nobody records, which would fire again on the next run.
    console.error("package-first-call: GITHUB_TOKEN and GITHUB_REPOSITORY (or --repo) are required to record an alert");
    process.exit(2);
  }

  try {
    await ensureLabel(repo);
    for (const candidate of pending) {
      const issue = await createIssue(repo, candidate);
      console.log(alertLine(candidate, issue.number));
    }
  } catch (error) {
    console.error(`package-first-call: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }

  process.exit(10);
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) await main();

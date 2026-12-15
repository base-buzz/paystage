#!/usr/bin/env node
/**
 * The post-deploy health probe for the console (#1229).
 *
 * CI passing and the page being healthy are different facts: on 2026-11-19 a green deploy served an old commit for
 * hours, and a 200 with a blank page is not a working console. This runs after each console deploy, checks the
 * public paths, the page marker and the commit `/api/build` says is live — and on a failure opens **one** revert
 * candidate issue, labelled `revert-candidate`, carrying the evidence it saw.
 *
 * **It proposes; it never reverts.** The inverse of a merge is owned by the push identity (rule 14) and is run with
 * `bin/revert-merge.mjs` in paystage-ops. A probe that reverted would be a second pusher, unreviewed, with the evidence
 * gone. The issue is the candidate; the push identity makes the decision.
 *
 *   node scripts/post-deploy-health.mjs --expected-sha <sha> --repo base-buzz/paystage \
 *        --run-url <url> [--url https://paystage.xyz/] [--marker "…"] [--no-issue] [--json]
 *
 * Exit 0 healthy (or the candidate issue already open? no — exit 1, the deploy is still unhealthy) · 1 unhealthy ·
 * 2 the probe itself could not run. A repeated unhealthy sha does not open a second issue.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const DEFAULT_URL = "https://paystage.xyz/";
export const DEFAULT_MARKER = "Safety tools for AI agent payments";
export const CANDIDATE_LABEL = "revert-candidate";
/** The same paths the deploy workflow's smoke test used to curl; the probe replaces it and adds the marker and sha. */
export const PATHS = ["/", "/console", "/llms.txt", "/llms-full.txt", "/.well-known/paystage.json"];
const SHA_RE = /^[0-9a-f]{7,40}$/i;

const flag = (argv, name) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
const has = (argv, name) => argv.includes(`--${name}`);

export function buildUrl(url = DEFAULT_URL, cacheBust = Date.now()) {
  try {
    const u = new URL("/api/build", url);
    u.searchParams.set("v", String(cacheBust));
    return u.toString();
  } catch {
    return null;
  }
}

async function fetchPath(url, path, fetchImpl, timeoutMs) {
  const target = path.startsWith("http") ? path : new URL(path, url).toString();
  const started = Date.now();
  try {
    const res = await fetchImpl(target, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "paystage-post-deploy-health/1" },
    });
    const body = await res.text();
    return { path, url: target, status: res.status, ok: res.status === 200, ms: Date.now() - started, bytes: body.length, body };
  } catch (e) {
    return {
      path, url: target, status: null, ok: false, ms: Date.now() - started, bytes: 0, body: "",
      error: `unreachable: ${String(e?.name === "TimeoutError" ? `no answer within ${timeoutMs}ms` : e?.message ?? e).split("\n")[0]}`,
    };
  }
}

async function fetchBuild(url, fetchImpl, timeoutMs, cacheBust) {
  const target = buildUrl(url, cacheBust);
  if (!target) return { ok: false, status: null, sha: null, built_at: null, source: null, error: "invalid base url" };
  try {
    const res = await fetchImpl(target, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": "paystage-post-deploy-health/1" },
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* handled below */ }
    const sha = typeof json?.sha === "string" && SHA_RE.test(json.sha) ? json.sha.toLowerCase() : null;
    if (res.status !== 200) return { ok: false, status: res.status, sha, built_at: json?.built_at ?? null, source: json?.source ?? null, error: `HTTP ${res.status} from /api/build` };
    if (!sha) return { ok: false, status: res.status, sha: null, built_at: json?.built_at ?? null, source: json?.source ?? null, error: "the build stamp carries no commit sha" };
    return { ok: true, status: res.status, sha, built_at: json?.built_at ?? null, source: json?.source ?? null, error: null };
  } catch (e) {
    return {
      ok: false, status: null, sha: null, built_at: null, source: null,
      error: `unreachable: ${String(e?.name === "TimeoutError" ? `no answer within ${timeoutMs}ms` : e?.message ?? e).split("\n")[0]}`,
    };
  }
}

/**
 * One health evaluation, with every fetch injectable so the failure cases are tests and not a claim. A deploy is healthy
 * only when every public path answers 200, the root page carries the marker, `/api/build` names a commit, and (when the
 * workflow passes the commit it deployed) that commit is the one live.
 */
export async function evaluatePostDeploy({
  url = DEFAULT_URL,
  marker = DEFAULT_MARKER,
  expectedSha = null,
  paths = PATHS,
  fetchImpl = fetch,
  timeoutMs = 15_000,
  now = () => new Date(),
} = {}) {
  const started = Date.now();
  const pages = [];
  for (const path of paths) pages.push(await fetchPath(url, path, fetchImpl, timeoutMs));
  const root = pages.find((p) => p.path === "/") ?? null;
  const markerPresent = Boolean(root && root.status === 200 && root.body.includes(marker));
  const build = await fetchBuild(url, fetchImpl, timeoutMs, started);
  const expected = expectedSha ? String(expectedSha).toLowerCase() : null;
  const shaMatch = expected ? build.sha === expected : Boolean(build.sha);

  const problems = [];
  for (const p of pages) {
    if (!p.ok) problems.push(p.status === null ? `${p.path}: ${p.error ?? "unreachable"}` : `${p.path}: HTTP ${p.status}`);
  }
  if (root && root.status === 200 && !markerPresent) problems.push(`the marker "${marker}" is absent from ${url}`);
  if (!build.ok) problems.push(`/api/build: ${build.error}`);
  else if (expected && build.sha !== expected) problems.push(`/api/build reports ${build.sha}, expected ${expected}`);

  const ok = problems.length === 0;
  const detail = ok
    ? `every path is 200, the marker is present and /api/build reports ${build.sha}${build.built_at ? ` (built ${build.built_at})` : ""} in ${Date.now() - started}ms`
    : problems.join("; ");

  return {
    at: now().toISOString(),
    url,
    marker,
    expectedSha: expected,
    ok,
    detail,
    markerPresent,
    liveSha: build.sha,
    shaMatch,
    build: { status: build.status, sha: build.sha, built_at: build.built_at, source: build.source, error: build.error },
    checks: pages.map(({ body, ...rest }) => rest),
    ms: Date.now() - started,
  };
}

/** The sha the candidate names: the commit this deploy carried and that should be live. */
export function candidateSha(evaluation) {
  return evaluation.expectedSha ?? evaluation.liveSha ?? "unknown";
}

export function candidateTitle(evaluation) {
  const sha = candidateSha(evaluation);
  return `revert-candidate: console deploy ${sha === "unknown" ? sha : sha.slice(0, 12)} failed post-deploy health`;
}

const fence = (text) => String(text ?? "").replace(/`/g, "'");

/** The issue body: every fact the push identity needs to decide, plus the one command that does the revert. */
export function candidateBody(evaluation, { runUrl = null, workflow = "deploy-console" } = {}) {
  const sha = candidateSha(evaluation);
  const reason = fence(evaluation.detail).replace(/"/g, "'");
  const rows = evaluation.checks.map((c) => `| \`${c.path}\` | ${c.status ?? "-"} | ${c.ok ? "ok" : "**FAIL**"} | ${c.ms} ms | ${c.bytes} B${c.error ? ` — ${fence(c.error)}` : ""} |`);
  return [
    `## Revert candidate — console deploy \`${sha}\` failed post-deploy health`,
    "",
    `Opened automatically by \`scripts/post-deploy-health.mjs\` after the \`${workflow}\` workflow deployed. **This is a candidate, not a revert: the probe never reverts.** The decision and the command belong to the push identity (rule 14).`,
    "",
    "### Evidence",
    "",
    `- Checked at: ${evaluation.at}`,
    `- Deployed by: ${runUrl ?? "unknown run"}`,
    `- Failed: ${fence(evaluation.detail)}`,
    `- URL: ${evaluation.url}`,
    `- Expected sha: ${evaluation.expectedSha ?? "unknown"}`,
    `- Live sha (\`/api/build\`): ${evaluation.liveSha ?? "unreadable"}`,
    `- Build stamp: ${evaluation.build.built_at ?? "unknown"}${evaluation.build.source ? ` (${evaluation.build.source})` : ""}`,
    `- Page marker present: ${evaluation.markerPresent ? "yes" : "no"}`,
    "",
    "| path | status | result | time | bytes |",
    "|---|---|---|---|---|",
    ...rows,
    "",
    "### The revert, when the push identity decides to undo it",
    "",
    "```",
    `node /work/ops/bin/revert-merge.mjs ${sha} --row <row> --reason "post-deploy health failed: ${reason}"`,
    "```",
    "",
    "Dry-run is the default; `--push` publishes the revert and records the row as `reverted` (never `closed`). `node /work/ops/bin/deploy-health.mjs` opens the same evidence candidate in the loop's own record and finds the row for the sha.",
    "",
  ].join("\n");
}

/** An open issue for this sha, if one exists. One candidate per sha while open — a repeated failure is not a new incident. */
export function findOpenCandidate(issues, sha) {
  if (!sha || !SHA_RE.test(sha)) return null;
  for (const issue of issues ?? []) {
    const hay = `${issue.title ?? ""}\n${issue.body ?? ""}\n${issue.url ?? ""}`.toLowerCase();
    if (hay.includes(sha.toLowerCase())) return issue;
  }
  return null;
}

const gh = (args, timeout = 60_000) =>
  execFileSync("gh", args, { encoding: "utf8", timeout, stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * Open the candidate issue, idempotent per sha. `list`, `create` and `ensureLabel` are injected so the decision is
 * testable without GitHub; the CLI passes the real `gh` calls.
 */
export function ensureCandidate({
  evaluation,
  repo = "base-buzz/paystage",
  runUrl = null,
  list = (label) => JSON.parse(gh(["issue", "list", "--repo", repo, "--label", label, "--state", "open", "--json", "number,title,body,url", "--limit", "200"]) || "[]"),
  create = (title, body) => gh(["issue", "create", "--repo", repo, "--label", CANDIDATE_LABEL, "--title", title, "--body", body]),
  ensureLabel = () => gh(["label", "create", CANDIDATE_LABEL, "--repo", repo, "--color", "B60205", "--description", "A deploy health failure proposed for revert by the push identity", "--force"]),
} = {}) {
  const sha = candidateSha(evaluation);
  if (!SHA_RE.test(sha)) throw new Error(`a revert candidate needs a deployed sha, got ${sha}`);
  const existing = findOpenCandidate(list(CANDIDATE_LABEL), sha);
  if (existing) return { created: false, duplicate: true, number: existing.number ?? null, url: existing.url ?? null };
  ensureLabel();
  const title = candidateTitle(evaluation);
  const body = candidateBody(evaluation, { runUrl });
  const out = create(title, body);
  const url = (out.match(/https?:\/\/\S+/) ?? [null])[0];
  return { created: true, duplicate: false, title, url, body };
}

function summaryMd(evaluation, candidate) {
  return [
    "## Post-deploy health",
    "",
    `- Result: ${evaluation.ok ? "healthy" : "**UNHEALTHY — revert candidate opened**"}`,
    `- Detail: ${evaluation.detail}`,
    `- Expected sha: ${evaluation.expectedSha ?? "unknown"}`,
    `- Live sha: ${evaluation.liveSha ?? "unreadable"}`,
    candidate ? `- Candidate: ${candidate.duplicate ? `already open (${candidate.url ?? `#${candidate.number ?? "?"}`})` : candidate.url ?? "opened"}` : "- Candidate: none",
    "",
  ].join("\n");
}

async function main() {
  const argv = process.argv.slice(2);
  if (has(argv, "help")) {
    console.log("usage: post-deploy-health.mjs --expected-sha <sha> [--url …] [--marker …] [--repo …] [--run-url …] [--attempts N] [--interval-ms N] [--timeout-ms N] [--evidence file] [--summary file] [--no-issue] [--json]");
    process.exit(0);
  }
  const url = flag(argv, "url") ?? DEFAULT_URL;
  const marker = flag(argv, "marker") ?? DEFAULT_MARKER;
  const expectedSha = flag(argv, "expected-sha");
  const repo = flag(argv, "repo") ?? "base-buzz/paystage";
  const runUrl = flag(argv, "run-url");
  const attempts = Math.max(1, Number(flag(argv, "attempts") ?? 12));
  const intervalMs = Math.max(0, Number(flag(argv, "interval-ms") ?? 10_000));
  const timeoutMs = Math.max(500, Number(flag(argv, "timeout-ms") ?? 15_000));
  const evidenceFile = flag(argv, "evidence");
  const summaryFile = flag(argv, "summary");
  const noIssue = has(argv, "no-issue");
  const json = has(argv, "json");

  if (expectedSha && !SHA_RE.test(expectedSha)) {
    console.error(`post-deploy-health: --expected-sha must be a hex sha (7-40 chars), got ${expectedSha}`);
    process.exit(2);
  }

  let evaluation = null;
  for (let i = 1; i <= attempts; i++) {
    evaluation = await evaluatePostDeploy({ url, marker, expectedSha, timeoutMs });
    if (evaluation.ok) break;
    if (i < attempts && intervalMs > 0) await new Promise((r) => setTimeout(r, intervalMs));
  }

  if (evaluation.ok) {
    if (evidenceFile) writeFileSync(evidenceFile, `${JSON.stringify(evaluation, null, 1)}\n`);
    if (json) console.log(JSON.stringify(evaluation, null, 1));
    else console.log(`post-deploy-health: healthy — ${evaluation.detail}`);
    process.exit(0);
  }

  let candidate = null;
  let issueError = null;
  if (!noIssue) {
    try { candidate = ensureCandidate({ evaluation, repo, runUrl }); }
    catch (e) { issueError = String(e?.message ?? e).split("\n")[0]; }
  }
  if (evidenceFile) writeFileSync(evidenceFile, `${JSON.stringify({ ...evaluation, candidate, issueError }, null, 1)}\n`);
  if (summaryFile) appendFileSync(summaryFile, summaryMd(evaluation, candidate));

  if (json) console.log(JSON.stringify({ ...evaluation, candidate, issueError }, null, 1));
  else {
    console.error(`post-deploy-health: UNHEALTHY — ${evaluation.detail}`);
    if (noIssue) console.error("post-deploy-health: --no-issue — no revert candidate was opened");
    else if (issueError) console.error(`post-deploy-health: the revert candidate could NOT be opened — ${issueError}`);
    else if (candidate.duplicate) console.error(`post-deploy-health: candidate already open for ${candidateSha(evaluation)} (${candidate.url ?? `#${candidate.number}`}) — not opening a second`);
    else console.error(`post-deploy-health: opened revert candidate ${candidate.url ?? ""}`.trim());
    console.error("post-deploy-health: the probe does not revert. The decision is the push identity's: bin/revert-merge.mjs <sha> --row <id> --reason \"…\"");
  }
  process.exit(issueError ? 2 : 1);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((e) => {
    console.error(`post-deploy-health: ${String(e?.message ?? e).split("\n")[0]}`);
    process.exit(2);
  });
}

#!/usr/bin/env node
/**
 * Probe a host's manifest-advertised free/sample paths before the nine conventional ones (#1766 / R679).
 *
 * The nine conventional paths are a guess about a seller's naming, and R679 measured how good it is:
 * of the 928 hosts (in a 4,671-host 402 population) whose manifest advertises a sample path, **506
 * answer on the manifest path while none of the nine answers at all**. This script reads the
 * manifest first, probes what it names (at most 4 paths per host), falls back to the nine, and
 * classifies the handler.
 *
 *   node scripts/probe-manifest-sample-paths.mjs --hosts api.example.com,other.host --out artefacts/probe.json
 *   node scripts/probe-manifest-sample-paths.mjs --input data/host-liveness/2026-12-16.json --limit 50
 *   node scripts/probe-manifest-sample-paths.mjs --check   # offline: validate a committed record
 *
 * GET only, redirects followed, one attempt, a bounded timeout. No payment is made and nothing costs
 * money. Exit 0 wrote/valid · 1 a check failed · 2 bad input.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONVENTIONAL_PATHS,
  MANIFEST_FILES,
  MAX_CANDIDATES,
  candidatesFromManifest,
  classifyHandler,
  orderProbes,
  summarizeHandlerRows,
} from "./lib/manifest-sample-paths.mjs";

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const USER_AGENT = "paystage-research/1.0 (handler probe; one GET per path; contact project team)";
const TIMEOUT_MS = Number(flag("--timeout-ms") ?? 4000);
const DELAY_MS = Number(flag("--delay-ms") ?? 60);

const fail = (code, message) => {
  console.error(`probe-manifest-sample-paths: ${message}`);
  process.exit(code);
};

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The GET the probe uses; `options.fetchImpl` lets a test drive it without a socket. */
async function get(url, { fetchImpl = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "follow",
      headers: { accept: "application/json, text/plain, */*", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    const body = await response.text().catch(() => "");
    return { status: response.status, body, error: null };
  } catch (error) {
    return { status: 0, body: "", error: String(error?.message ?? error).slice(0, 120) };
  }
}

function hostOf(value) {
  const text = String(value ?? "").trim();
  if (text === "") return "";
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`).host.toLowerCase();
  } catch {
    return text.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
  }
}

/** A host and, when the input record knows it, the paid route the census measured. */
function hostsFrom(input) {
  const out = new Map();
  const add = (host, paidPath) => {
    const clean = hostOf(host);
    if (clean === "" || out.has(clean)) return;
    out.set(clean, typeof paidPath === "string" && paidPath.trim() !== "" ? paidPath.trim() : null);
  };
  if (Array.isArray(input)) {
    for (const item of input) add(typeof item === "string" ? item : item?.host, item?.paidPath ?? item?.path);
  } else if (input && typeof input === "object") {
    for (const field of ["hosts", "rows", "results", "discovery"]) {
      if (!Array.isArray(input[field])) continue;
      for (const item of input[field]) {
        if (typeof item === "string") add(item, null);
        else if (item && typeof item === "object") {
          const host = item.host ?? item.origin ?? item.name;
          const paid = item.paidPath ?? item.path ?? item.resources?.find?.((r) => r?.status === 402)?.url;
          add(host, paid);
        }
      }
    }
  }
  return [...out.entries()].map(([host, paidPath]) => ({ host, paidPath }));
}

/** Probe one host: manifests, manifest-first sample paths, the nine fallback, control, paid route, root. */
async function probeHost({ host, paidPath }, options = {}) {
  const origin = `https://${host}`;
  const row = { host, paidPath: paidPath ?? null, manifests: {}, candidates: [], probes: [], control: null, paid: null, root: null };
  for (const file of MANIFEST_FILES) {
    await sleep(DELAY_MS);
    const result = await get(`${origin}${file.path}`, options);
    row.manifests[file.id] = { status: result.status, error: result.error };
    if (result.status !== 200) continue;
    for (const path of candidatesFromManifest(file.id, result.body)) {
      if (!row.candidates.includes(path)) row.candidates.push(path);
    }
  }
  const plan = orderProbes({ candidates: row.candidates, conventional: CONVENTIONAL_PATHS, maxCandidates: MAX_CANDIDATES });
  for (const path of plan.all) {
    await sleep(DELAY_MS);
    const result = await get(`${origin}${path}`, options);
    row.probes.push({
      path,
      source: plan.manifest.includes(path) ? "manifest" : "conventional",
      status: result.status,
      error: result.error,
    });
  }
  await sleep(DELAY_MS);
  const controlPath = `/paystage-control-${createHash("sha256").update(`1766:${host}`).digest("hex").slice(0, 8)}`;
  row.control = { path: controlPath, status: (await get(`${origin}${controlPath}`, options)).status };
  await sleep(DELAY_MS);
  const root = await get(`${origin}/`, options);
  row.root = { status: root.status };
  // The paid route is the census path when the input names one, else the root (many x402 hosts
  // answer 402 at `/`). The root was already fetched, so it is not requested twice.
  const paidRoute = row.paidPath ?? "/";
  const paidStatus = paidRoute === "/" ? root.status : (await get(`${origin}${paidRoute}`, options)).status;
  row.paid = { path: paidRoute, status: paidStatus, source: row.paidPath ? "census" : "root" };
  const handler = classifyHandler({
    host,
    paid: paidStatus,
    probes: row.probes,
    control: row.control?.status ?? null,
    root: root.status,
  });
  return { ...row, handler };
}

/** Every problem in a committed record, or an empty list. Pure over the parsed record. */
export function validateRecord(record) {
  const problems = [];
  if (!record || record.schema !== "paystage-manifest-sample-probe/v1") problems.push("not a manifest-sample-probe record");
  if (!Array.isArray(record?.rows)) problems.push("rows must be an array");
  else {
    for (const row of record.rows) {
      if (!row.host) problems.push("a row has no host");
      if (!row.handler || typeof row.handler.state !== "string") problems.push(`${row.host}: no handler state`);
      if (Array.isArray(row.probes) && row.probes.filter((probe) => probe.source === "manifest").length > MAX_CANDIDATES) {
        problems.push(`${row.host}: more than ${MAX_CANDIDATES} manifest probes`);
      }
    }
    const summary = summarizeHandlerRows(record.rows.map((row) => row.handler));
    if (JSON.stringify(summary) !== JSON.stringify(record.summary)) problems.push("the summary does not re-derive from the rows");
  }
  return problems;
}

async function main() {
  if (args.includes("--check")) {
    // A record is whatever the last run wrote (`--out`), so it is named here rather than guessed: the
    // committed evidence is the reduced per-host record the guard reads, not this one.
    const inputFlag = flag("--input");
    if (!inputFlag) fail(2, "--check needs --input <record> (the file a run wrote with --out)");
    const input = resolve(inputFlag);
    if (!existsSync(input)) fail(2, `no record at ${input}`);
    let record;
    try {
      record = JSON.parse(readFileSync(input, "utf8"));
    } catch (error) {
      fail(2, `${input} is not readable JSON (${error instanceof Error ? error.message : String(error)})`);
    }
    const problems = validateRecord(record);
    if (problems.length > 0) {
      for (const problem of problems.slice(0, 20)) console.error(`  - ${problem}`);
      fail(1, `${problems.length} problem(s) in ${input}`);
    }
    console.log(`probe-manifest-sample-paths --check: ${record.rows.length} rows, summary re-derives`);
    return;
  }

  const hostsFlag = flag("--hosts");
  const inputFlag = flag("--input");
  let rows = [];
  if (hostsFlag) rows = hostsFrom(hostsFlag.split(",").map((host) => host.trim()).filter(Boolean));
  else if (inputFlag) {
    const input = resolve(inputFlag);
    if (!existsSync(input)) fail(2, `no input at ${inputFlag}`);
    rows = hostsFrom(JSON.parse(readFileSync(input, "utf8")));
  } else {
    fail(2, "usage: --hosts a,b | --input file [--out file] | --check");
  }
  rows.sort((a, b) => a.host.localeCompare(b.host));
  const limit = Number(flag("--limit") ?? rows.length);
  const sample = rows.slice(0, Number.isFinite(limit) ? Math.max(0, limit) : rows.length);
  if (sample.length === 0) fail(1, "no hosts to probe");

  const probed = [];
  for (const entry of sample) {
    const row = await probeHost(entry);
    probed.push(row);
    process.stderr.write(
      `${row.host}: ${row.handler.state}${row.handler.handlerBroken ? " HANDLER-BROKEN" : ""} · manifest ${row.handler.manifestAnswered} · nine ${row.handler.nineAnswered}\n`,
    );
  }
  const record = {
    schema: "paystage-manifest-sample-probe/v1",
    at: new Date().toISOString(),
    method:
      `GET; ${MANIFEST_FILES.map((file) => file.path).join(", ")} read first; every sample-segment path they advertise probed (max ${MAX_CANDIDATES}), then the nine conventional paths; ` +
      `a control path, the census paid route (or the root when none is known) and the root; ${TIMEOUT_MS} ms timeout; one attempt; no payment.`,
    conventionalPaths: [...CONVENTIONAL_PATHS],
    maxCandidates: MAX_CANDIDATES,
    summary: summarizeHandlerRows(probed.map((row) => row.handler)),
    rows: probed,
  };
  const out = flag("--out");
  if (out) {
    writeFileSync(resolve(out), `${JSON.stringify(record, null, 2)}\n`);
    console.error(`probe-manifest-sample-paths: wrote ${out}`);
  }
  console.log(JSON.stringify(record.summary, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => fail(1, error instanceof Error ? error.message : String(error)));
}

export { hostsFrom, probeHost };

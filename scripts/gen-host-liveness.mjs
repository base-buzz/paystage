#!/usr/bin/env node
/**
 * Generate the 402board host-liveness view from the committed host-liveness probe snapshot (#1379).
 *
 *   node scripts/gen-host-liveness.mjs            # read the newest data/host-liveness/<date>.json and write the view
 *   node scripts/gen-host-liveness.mjs --check    # offline: fail when the committed view disagrees with the snapshot
 *
 * The classifier lives in scripts/lib/host-state.mjs; this script reads the snapshot, reads the recorded
 * census handler probe (#1720, docs/state/r657-handler-live-2026-12-19.json), the 12-20 manifest
 * sample (#1767) and the 12-24 manifestless alternates record (#1967), classifies every host,
 * annotates the handler sub-state on live rows, sorts the rows and writes
 * apps/console/src/lib/host-liveness.generated.json.
 * Exit 0 written/in step · 1 drift · 2 an input is unreadable.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildHostLiveness } from "./lib/host-state.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(ROOT, "data/host-liveness");
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const CHECK = args.includes("--check");

function newestSnapshot() {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .sort();
  return files.length > 0 ? join(dir, files[files.length - 1]) : null;
}

const SNAPSHOT = resolve(flag("--snapshot") ?? newestSnapshot() ?? join(dir, "2026-12-16.json"));
const HANDLER_PROBE = resolve(
  flag("--handler-probe") ?? join(ROOT, "docs/state/r657-handler-live-2026-12-19.json"),
);
const MANIFEST_SAMPLE = resolve(
  flag("--manifest-sample") ?? join(ROOT, "data/host-liveness/manifest-sample-2026-12-20.json"),
);
const MANIFESTLESS_ALTERNATES = resolve(
  flag("--manifestless-alternates") ?? join(ROOT, "data/host-liveness/manifestless-alternates-2026-12-24.json"),
);
const OUT = resolve(flag("--out") ?? join(ROOT, "apps/console/src/lib/host-liveness.generated.json"));

const fail = (code, message) => {
  console.error(`host-liveness: ${message}`);
  process.exit(code);
};

if (!existsSync(SNAPSHOT)) fail(2, `no host-liveness snapshot at ${SNAPSHOT}`);
let snapshot;
try {
  snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
} catch (error) {
  fail(2, `cannot parse ${SNAPSHOT}: ${error instanceof Error ? error.message : String(error)}`);
}
if (!existsSync(HANDLER_PROBE)) fail(2, `no recorded handler probe at ${HANDLER_PROBE}`);
let handlerProbe;
try {
  handlerProbe = JSON.parse(readFileSync(HANDLER_PROBE, "utf8"));
} catch (error) {
  fail(2, `cannot parse ${HANDLER_PROBE}: ${error instanceof Error ? error.message : String(error)}`);
}
if (!existsSync(MANIFEST_SAMPLE)) fail(2, `no manifest sample at ${MANIFEST_SAMPLE}`);
let manifestSample;
try {
  manifestSample = JSON.parse(readFileSync(MANIFEST_SAMPLE, "utf8"));
} catch (error) {
  fail(2, `cannot parse ${MANIFEST_SAMPLE}: ${error instanceof Error ? error.message : String(error)}`);
}
if (!existsSync(MANIFESTLESS_ALTERNATES)) fail(2, `no manifestless alternates record at ${MANIFESTLESS_ALTERNATES}`);
let manifestlessAlternates;
try {
  manifestlessAlternates = JSON.parse(readFileSync(MANIFESTLESS_ALTERNATES, "utf8"));
} catch (error) {
  fail(2, `cannot parse ${MANIFESTLESS_ALTERNATES}: ${error instanceof Error ? error.message : String(error)}`);
}
let view;
try {
  view = buildHostLiveness(snapshot, handlerProbe, manifestSample, manifestlessAlternates);
} catch (error) {
  fail(2, error instanceof Error ? error.message : String(error));
}

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `${OUT} is missing — run node scripts/gen-host-liveness.mjs`);
  let committed;
  try {
    committed = JSON.parse(readFileSync(OUT, "utf8"));
  } catch (error) {
    fail(1, `cannot parse ${OUT}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (JSON.stringify(committed) !== JSON.stringify(view)) {
    fail(1, `${OUT} disagrees with ${SNAPSHOT} — run node scripts/gen-host-liveness.mjs`);
  }
  const s = view.summary;
  console.log(
    `host-liveness: in step — ${s.hosts} root-404 hosts: ${s.counts.live} live, ${s.counts["discovery-only"]} discovery-only, ` +
      `${s.counts["discovery-unprobed"]} discovery-unprobed, ${s.counts["alternate-discovery"]} alternate-discovery, ` +
      `${s.counts.dead} no documented paid path, ${s.counts.unknown} unknown; ` +
      `${s.resources402} of ${s.resourcesProbed} sampled resources answered 402 across ${s.sampleHosts} hosts`,
  );
  process.exit(0);
}

writeFileSync(OUT, `${JSON.stringify(view, null, 2)}\n`);
const s = view.summary;
console.log(
  `host-liveness: wrote ${OUT} — ${s.hosts} root-404 hosts: ${s.counts.live} live, ${s.counts["discovery-only"]} discovery-only, ` +
    `${s.counts["discovery-unprobed"]} discovery-unprobed, ${s.counts["alternate-discovery"]} alternate-discovery, ` +
    `${s.counts.dead} no documented paid path, ${s.counts.unknown} unknown`,
);

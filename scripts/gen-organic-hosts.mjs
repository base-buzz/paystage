#!/usr/bin/env node
/**
 * Generate the organic-bar host list with reachability and contact channel (#1883).
 *
 *   node scripts/gen-organic-hosts.mjs            # read the committed bar input and root probe, write the view
 *   node scripts/gen-organic-hosts.mjs --check    # offline: fail when the committed view disagrees with its inputs
 *
 * Inputs, both committed:
 *   data/organic-hosts/bar-2026-12-20.json   the 124 hosts clearing the organic bar on the 2026-12-20 snapshot
 *   data/organic-hosts/probe-<date>.json     the root-page probe of exactly those hosts (scripts/probe-organic-hosts.mjs)
 *   apps/console/src/lib/payee-sweep.generated.json   a host's single payTo, for same-operator grouping
 *
 * The generator types no figure the page could re-derive: it joins the two by host, records the
 * payee where the sweep has exactly one, counts the summary and writes
 * apps/console/src/lib/organic-hosts.generated.json.
 * Exit 0 written/in step · 1 drift · 2 an input is unreadable.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const BAR = resolve(flag("--bar") ?? join(ROOT, "data/organic-hosts/bar-2026-12-20.json"));
const probeDir = join(ROOT, "data/organic-hosts");
const PROBE = resolve(
  flag("--probe") ??
    join(
      probeDir,
      readdirSync(probeDir)
        .filter((name) => /^probe-\d{4}-\d{2}-\d{2}\.json$/.test(name))
        .sort()
        .pop() ?? "probe-missing.json",
    ),
);
const PAYEES = join(ROOT, "apps/console/src/lib/payee-sweep.generated.json");
const OUT = resolve(flag("--out") ?? join(ROOT, "apps/console/src/lib/organic-hosts.generated.json"));

const fail = (code, message) => {
  console.error(`organic-hosts: ${message}`);
  process.exit(code);
};
const readJson = (path, what) => {
  if (!existsSync(path)) fail(2, `no ${what} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `cannot parse ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
};

const bar = readJson(BAR, "bar input");
const probe = readJson(PROBE, "root probe");
const sweep = readJson(PAYEES, "payee sweep");

const barHosts = new Set(bar.hosts.map((row) => row.host));
if (probe.rows.length !== bar.hosts.length) fail(2, `probe has ${probe.rows.length} rows, the bar has ${bar.hosts.length}`);
for (const row of probe.rows) if (!barHosts.has(row.host)) fail(2, `probe row ${row.host} is not a bar host`);

/** A host's one payTo, or null when the sweep has none or more than one. */
const payeeByHost = new Map();
for (const row of sweep.rows) {
  if (!row.payTo) continue;
  const address = row.payTo.toLowerCase();
  const set = payeeByHost.get(row.host) ?? new Set();
  set.add(address);
  payeeByHost.set(row.host, set);
}
const payeeOf = (host) => {
  const set = payeeByHost.get(host);
  return set && set.size === 1 ? [...set][0] : null;
};

const barRow = new Map(bar.hosts.map((row) => [row.host, row]));
const rows = probe.rows
  .map((probeRow) => {
    const host = barRow.get(probeRow.host);
    const signals = [...new Set(probeRow.signals.map((signal) => signal.type))].sort();
    return {
      host: probeRow.host,
      income7dUsd: host.income7dUsd,
      payers7d: host.payers7d,
      transfers7d: host.transfers7d,
      status: probeRow.status,
      serves: probeRow.serves,
      error: probeRow.error ?? null,
      rootUrl: probeRow.rootUrl,
      finalUrl: probeRow.finalUrl ?? null,
      signals: probeRow.signals,
      channels: signals,
      payee: payeeOf(probeRow.host),
    };
  })
  .sort((a, b) => b.income7dUsd - a.income7dUsd || a.host.localeCompare(b.host));

const noRoot = rows.filter((row) => !row.serves);
const statusOf = (row) => (row.status !== null ? String(row.status) : (row.error ?? "unknown"));
const noRootCounts = {};
for (const row of noRoot) noRootCounts[statusOf(row)] = (noRootCounts[statusOf(row)] ?? 0) + 1;

const summary = {
  hosts: rows.length,
  serves: rows.filter((row) => row.serves).length,
  anySignal: rows.filter((row) => row.channels.length > 0).length,
  mailto: rows.filter((row) => row.channels.includes("mailto")).length,
  x: rows.filter((row) => row.channels.includes("x")).length,
  contactPage: rows.filter((row) => row.channels.includes("contact-page")).length,
  discord: rows.filter((row) => row.channels.includes("discord")).length,
  servesNoSignal: rows.filter((row) => row.serves && row.channels.length === 0).length,
  noRoot: noRoot.length,
  noRootCounts,
  withPayee: rows.filter((row) => row.payee !== null).length,
};

const view = {
  schema: "paystage-organic-hosts/v1",
  at: bar.snapshot.date,
  probeAt: probe.at,
  bar: bar.bar,
  snapshot: bar.snapshot,
  probe: { file: PROBE.slice(ROOT.length + 1), at: probe.at, method: probe.method },
  summary,
  rows,
};

const text = JSON.stringify(view, null, 2) + "\n";
if (CHECK) {
  const current = existsSync(OUT) ? readFileSync(OUT, "utf8") : "";
  if (current !== text) fail(1, `${OUT} is out of date with ${BAR} and ${PROBE}`);
  console.log(`organic-hosts: in step (${rows.length} hosts)`);
  process.exit(0);
}
writeFileSync(OUT, text);
console.log(
  `organic-hosts: ${rows.length} hosts · serves ${summary.serves} · signal ${summary.anySignal} · none ${summary.servesNoSignal} · no root ${summary.noRoot} → ${OUT.slice(ROOT.length + 1)}`,
);

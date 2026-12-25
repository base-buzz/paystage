#!/usr/bin/env node
/**
 * Refetch Orthogonal's OpenAPI and count what it offers, then read the live 402 (#1530).
 *
 * The member page says three numbers about Orthogonal and each one has a population:
 *
 *   - the OpenAPI's path count (1,773 on 2026-12-25) is paths in `paths`;
 *   - the `x-payment-info` count (1,616) is operations carrying that extension;
 *   - the 72 / 71 / 59 shape is provider prefixes with an `x402`/Base offer (72), how many of
 *     those answer HTTP 402 (71), and the distinct gateway `payTo` addresses those 402s name (59).
 *
 * The spec carries price and offers but no `payTo`; the payee is in the live 402's base64
 * `payment-required` header (`accepts[0].payTo`). This script is the reader's way to check that
 * rather than trust it: it counts the spec's `payTo`/`pay_to`/`payee` strings as 0 and, with
 * `--probe`, decodes the header for one representative offer per prefix.
 *
 *   node scripts/orthogonal-supply.mjs           # fetch and count, print (no write)
 *   node scripts/orthogonal-supply.mjs --probe   # also probe one offer per prefix
 *   node scripts/orthogonal-supply.mjs --write   # write the committed snapshot (implies --probe)
 *   node scripts/orthogonal-supply.mjs --check   # validate the committed snapshot offline
 *
 * Exit 0 ok · 1 the snapshot disagrees with itself · 2 no network/spec.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/orthogonal-supply.json");
const SPEC_URL = "https://api.orthogonal.com/openapi.json";

const argv = new Set(process.argv.slice(2));
const CHECK = argv.has("--check");
const WRITE = argv.has("--write");
const PROBE = argv.has("--probe") || argv.has("--write");

const now = new Date();
const iso = now.toISOString();
const day = iso.slice(0, 10);

function fail(code, message) {
  console.error(message);
  process.exit(code);
}

if (CHECK) {
  if (!existsSync(OUT)) fail(2, `orthogonal-supply: no committed snapshot at ${OUT}`);
  const snapshot = JSON.parse(readFileSync(OUT, "utf8"));
  const problems = checkSnapshot(snapshot);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`orthogonal-supply: ${problem}`);
    fail(1, `orthogonal-supply: ${problems.length} problem(s) in the committed snapshot`);
  }
  console.log(
    `orthogonal-supply: snapshot ${snapshot.spec.readOn} valid — ${snapshot.spec.paths} paths · ` +
      `${snapshot.spec.paymentInfoOperations} x-payment-info ops · ${snapshot.prefixProbe.prefixes} prefixes · ` +
      `${snapshot.prefixProbe.answered402} answered 402 · ${snapshot.prefixProbe.distinctPayees} payees · ` +
      `${snapshot.spec.payToStrings.payTo} payTo in the spec`,
  );
  process.exit(0);
}

let res;
try {
  res = await fetch(SPEC_URL, { redirect: "follow", signal: AbortSignal.timeout(120000) });
} catch (error) {
  fail(2, `orthogonal-supply: cannot fetch ${SPEC_URL} — ${String(error?.message ?? error)}`);
}
if (!res.ok) fail(2, `orthogonal-supply: ${SPEC_URL} answered HTTP ${res.status}`);
const bytes = Buffer.from(await res.arrayBuffer());
const spec = JSON.parse(bytes.toString("utf8"));

const paths = spec.paths ?? {};
const offers = { x402Base: 0, x402Monad: 0, mpp: 0, np: 0 };
let paymentInfoOperations = 0;
const paymentInfoPaths = new Set();
/** One representative x402/Base offer per provider prefix, chosen by sorted path. */
const byPrefix = new Map();
for (const path of Object.keys(paths).sort()) {
  const prefix = path.replace(/^\//, "").split("/")[0];
  for (const [method, op] of Object.entries(paths[path] ?? {})) {
    if (!op || typeof op !== "object" || !op["x-payment-info"]) continue;
    paymentInfoOperations += 1;
    paymentInfoPaths.add(path);
    for (const offer of op["x-payment-info"].offers ?? []) {
      if (offer.method === "x402" && offer.rail === "base") offers.x402Base += 1;
      if (offer.method === "x402" && offer.rail === "monad") offers.x402Monad += 1;
      if (offer.method === "mpp") offers.mpp += 1;
      if (offer.method === "np") offers.np += 1;
    }
    const x402Base = (op["x-payment-info"].offers ?? []).find((o) => o.method === "x402" && o.rail === "base");
    if (x402Base) {
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
      byPrefix.get(prefix).push({
        prefix,
        method: method.toUpperCase(),
        path,
        offerUrl: x402Base.url,
        priceUsd: op["x-payment-info"].price ?? null,
      });
    }
  }
}

const text = bytes.toString("utf8");
const payToStrings = {
  payTo: (text.match(/payTo/g) ?? []).length,
  pay_to: (text.match(/pay_to/g) ?? []).length,
  payee: (text.match(/payee/gi) ?? []).length,
};

const snapshot = {
  schema: "orthogonal-supply/1",
  spec: {
    url: SPEC_URL,
    readAt: iso,
    readOn: day,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    openapi: spec.openapi ?? null,
    title: spec.info?.title ?? null,
    version: spec.info?.version ?? null,
    paths: Object.keys(paths).length,
    paymentInfoOperations,
    paymentInfoPaths: paymentInfoPaths.size,
    providerPrefixes: byPrefix.size,
    offers,
    payToStrings,
  },
  challenge: {
    transport: "header",
    header: "payment-required",
    encoding: "base64 x402 v2 JSON",
    payToLocation: "accepts[0].payTo",
    note:
      "The OpenAPI carries price and offers but no payTo; the live 402 carries the payee in the base64 payment-required header. " +
      "The payee is Orthogonal's gateway address, not the upstream provider's.",
  },
  prefixProbe: null,
};

if (PROBE) {
  const rows = [];
  let done = 0;
  for (const candidates of [...byPrefix.values()].sort((a, b) => a[0].prefix.localeCompare(b[0].prefix))) {
    done += 1;
    /**
     * A prefix's first x402/Base offer can land on an operation that answers HTTP 400 `UNPRICED_REQUEST`
     * (a dynamic-price route with no amount in the request), which is a fact about that operation, not
     * about the prefix. Retry the next offer in the same prefix up to three times and record every attempt
     * so a prefix is never reported non-paying because one representative was unpriced.
     */
    const attempts = [];
    let row = null;
    for (const entry of candidates.slice(0, 3)) {
      const init = { method: entry.method, headers: { "content-type": "application/json" }, redirect: "manual", signal: AbortSignal.timeout(30000) };
      if (!["GET", "HEAD"].includes(entry.method)) init.body = "{}";
      let status = 0;
      let payTo = null;
      let amount = null;
      let network = null;
      let header = null;
      let error = null;
      try {
        const response = await fetch(entry.offerUrl, init);
        status = response.status;
        const raw = response.headers.get("payment-required");
        if (raw) {
          header = "payment-required";
          const json = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
          const accept = json.accepts?.[0] ?? null;
          payTo = accept?.payTo ?? null;
          amount = accept?.amount ?? null;
          network = accept?.network ?? null;
        }
      } catch (err) {
        error = String(err?.message ?? err);
      }
      attempts.push({ method: entry.method, path: entry.path, status, payTo: payTo ? "named" : null });
      row = { ...entry, status, header, payTo, amount, network, error };
      if (status !== 400) break;
    }
    rows.push({ ...row, attempts });
    if (done % 10 === 0) process.stderr.write(`${done}/${byPrefix.size}\n`);
  }
  const answered = rows.filter((row) => row.status === 402);
  const payees = new Map();
  for (const row of rows) {
    if (!row.payTo) continue;
    if (!payees.has(row.payTo)) payees.set(row.payTo, []);
    payees.get(row.payTo).push(row.prefix);
  }
  const statuses = rows.reduce((acc, row) => ((acc[row.status] = (acc[row.status] ?? 0) + 1), acc), {});
  const example = rows.find((row) => row.prefix === "sixtyfour") ?? answered[0] ?? null;
  snapshot.prefixProbe = {
    probedAt: new Date().toISOString(),
    probedOn: new Date().toISOString().slice(0, 10),
    prefixes: rows.length,
    statuses,
    answered402: answered.length,
    distinctPayees: payees.size,
    sharedPayeeGroups: [...payees.values()].filter((group) => group.length > 1),
    challengeHeaders: answered.reduce((acc, row) => {
      const key = row.header ?? "none";
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {}),
    example: example
      ? { prefix: example.prefix, priceUsd: example.priceUsd, amount: example.amount, network: example.network, payTo: example.payTo }
      : null,
    rows,
  };
}

const problems = checkSnapshot(snapshot);
if (problems.length > 0) {
  for (const problem of problems) console.error(`orthogonal-supply: ${problem}`);
  fail(1, "orthogonal-supply: the fresh read disagrees with itself");
}

if (WRITE) {
  writeFileSync(OUT, `${JSON.stringify(snapshot, null, 1)}\n`);
  console.log(`orthogonal-supply: wrote ${OUT}`);
}

console.log(
  `orthogonal-supply: ${snapshot.spec.readOn} · ${snapshot.spec.paths} paths · ${snapshot.spec.paymentInfoOperations} x-payment-info ops · ` +
    `${snapshot.spec.providerPrefixes} prefixes · payTo/pay_to/payee in spec ${payToStrings.payTo}/${payToStrings.pay_to}/${payToStrings.payee}` +
    (snapshot.prefixProbe
      ? ` · probe ${snapshot.prefixProbe.prefixes} → ${snapshot.prefixProbe.answered402} × 402 · ${snapshot.prefixProbe.distinctPayees} payees`
      : ""),
);

/** The invariants the page relies on. Kept offline so `--check` runs in CI. */
function checkSnapshot(snapshot) {
  const problems = [];
  const spec = snapshot?.spec;
  const probe = snapshot?.prefixProbe;
  if (!spec) return ["no spec block"];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spec.readOn ?? "")) problems.push(`spec.readOn is not a date: ${spec.readOn}`);
  if (!(spec.paths > 0)) problems.push("spec.paths is not positive");
  if (!(spec.paymentInfoOperations > 0)) problems.push("spec.paymentInfoOperations is not positive");
  if (spec.paymentInfoOperations > spec.paths * 4) problems.push("more payment operations than a path could hold");
  if (spec.payToStrings?.payTo !== 0 || spec.payToStrings?.pay_to !== 0) {
    problems.push("the spec now carries a payTo/pay_to string — the page's 'not the OpenAPI' sentence is no longer true");
  }
  if (!probe) return problems;
  if (probe.prefixes !== spec.providerPrefixes) {
    problems.push(`probe covers ${probe.prefixes} prefixes but the spec has ${spec.providerPrefixes} with an x402/Base offer`);
  }
  const statusTotal = Object.values(probe.statuses ?? {}).reduce((sum, n) => sum + n, 0);
  if (statusTotal !== probe.prefixes) problems.push(`statuses sum to ${statusTotal}, not ${probe.prefixes}`);
  if (probe.answered402 !== (probe.statuses?.["402"] ?? 0)) problems.push("answered402 disagrees with the 402 status count");
  if (probe.rows?.length !== probe.prefixes) problems.push("probe rows do not match the prefix count");
  const rowsWithPayee = probe.rows?.filter((row) => row.payTo).length ?? 0;
  if (rowsWithPayee !== probe.answered402) problems.push(`${rowsWithPayee} probe rows carry a payTo, but ${probe.answered402} answered 402`);
  if (probe.challengeHeaders?.["payment-required"] !== probe.answered402) {
    problems.push("not every 402 carried the payment-required header");
  }
  const distinct = new Set((probe.rows ?? []).map((row) => row.payTo).filter(Boolean)).size;
  if (distinct !== probe.distinctPayees) problems.push(`rows hold ${distinct} distinct payees, snapshot says ${probe.distinctPayees}`);
  /**
   * 72 prefixes − 59 payees = 13: twelve from the six shared groups (18 prefixes over 6 addresses) and one
   * prefix that answered without a payee (the 502). The identity is spelled out so a new shared group or a
   * new non-402 row cannot pass unexamined.
   */
  const groups = probe.sharedPayeeGroups ?? [];
  const grouped = groups.reduce((sum, group) => sum + group.length, 0);
  const expectedExcess = grouped - groups.length + (probe.prefixes - rowsWithPayee);
  if (probe.prefixes - probe.distinctPayees !== expectedExcess) {
    problems.push(
      `${probe.prefixes} prefixes − ${probe.distinctPayees} payees should equal ${expectedExcess} (shared groups ${grouped} over ${groups.length}, ${probe.prefixes - rowsWithPayee} without a payee)`,
    );
  }
  return problems;
}

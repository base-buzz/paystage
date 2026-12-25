/**
 * #1830 / R788 — the payee set per host, from both sources.
 *
 * A host's payee set is not one list. The 402 challenge names a `payTo` per network on the
 * path that answered; the observatory provider report's `payoutAddresses` is the union of the
 * host's per-route payees and any payee set it shares with another host. For 7 of the 10 top
 * sellers measured on 2026-12-21 they agree; for `next.moonbeam.network` the report names 6
 * (address, network) entries its sweep path does not (the bitrefill shared set plus one
 * per-route ICP payee), and for `api.vapinetwork.ai` 2 (one a different route's payee, one on
 * no probed route). `api.surplusintelligence.ai` answered 400, so its one report address is
 * unconfirmed rather than different.
 *
 * A payee is a treasury, not an x402-only wallet (R57/R262), and x402 is 9.0% of Base USDC
 * transfers by count and 0.02% by value (R777) — so a wider payee set is a wider set of
 * addresses money reaches, never a wider x402 revenue.
 *
 * This module derives every published field from the committed research artefact
 * (`docs/research/r788-payee-source-sets-2026-12-21.json`) and holds the guard: a panel that
 * drops either source, the difference, the treasury label or the x402-share caveat is not
 * publishable.
 */
import { createHash } from "node:crypto";

export const SCHEMA = "paystage-market-payee-source-sets/v1";

export const RESEARCH_FILE = "docs/research/r788-payee-source-sets-2026-12-21.json";

/** The three payee classifications a report-only entry can carry. */
export const CLASSES = ["shared", "per-route", "unconfirmed"];

/** EVM addresses compare case-insensitively; every other network's address compares exactly. */
export function normalizeAddress(address) {
  const text = String(address ?? "").trim();
  return /^0x[0-9a-fA-F]{40}$/.test(text) ? text.toLowerCase() : text;
}

export function normalizeNetwork(network, aliases = {}) {
  const text = String(network ?? "").trim();
  return aliases[text] ?? text;
}

/** One (address, network) entry, keyed the way the two sources are compared. */
export function entryKey(entry, aliases = {}) {
  return `${normalizeAddress(entry?.address)}\u0000${normalizeNetwork(entry?.network, aliases)}`;
}

function collapse(entries, aliases) {
  const seen = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const key = entryKey(entry, aliases);
    if (!seen.has(key)) {
      seen.set(key, {
        address: normalizeAddress(entry.address),
        network: normalizeNetwork(entry.network, aliases),
        raw: { address: entry.address, network: entry.network },
        accepts: 0,
      });
    }
    seen.get(key).accepts += 1;
  }
  return [...seen.values()].sort((a, b) => a.address.localeCompare(b.address) || a.network.localeCompare(b.network));
}

/**
 * Derive the published record from the committed research artefact.
 *
 * Each host carries both raw sets collapsed to (address, network), the report-only and
 * challenge-only differences, and the report-only entries classified as the shared set, a
 * per-route payee, or unconfirmed. Nothing is typed here that the artefact does not carry.
 */
export function derivePayeeSourceSets(research) {
  if (!research || typeof research !== "object") throw new Error("payee-source-sets: the research artefact is missing");
  if (research.schema !== "paystage-r788-payee-source-sets/v1") {
    throw new Error(`payee-source-sets: unexpected research schema ${String(research.schema)}`);
  }
  const aliases = research.networkAliases ?? {};
  const shared = new Set((research.sharedSet?.addresses ?? []).map(normalizeAddress));
  const hosts = (Array.isArray(research.hosts) ? research.hosts : []).map((row) => {
    const host = String(row.host ?? "");
    if (!host) throw new Error("payee-source-sets: a host row has no host");
    const challenge = collapse(row.challenge?.entries, aliases);
    const report = collapse(row.report?.entries, aliases);
    const challengeKeys = new Set(challenge.map((entry) => entryKey(entry, aliases)));
    const reportKeys = new Set(report.map((entry) => entryKey(entry, aliases)));
    const classification = row.classification ?? {};
    const reportOnly = report
      .filter((entry) => !challengeKeys.has(entryKey(entry, aliases)))
      .map((entry) => {
        const basis = classification[entry.address] ?? classification[String(entry.raw.address ?? "")] ?? null;
        const kind = basis?.class ?? (shared.has(entry.address) ? "shared" : "unconfirmed");
        return { ...entry, class: kind, basis: basis?.basis ?? null };
      });
    const challengeOnly = challenge.filter((entry) => !reportKeys.has(entryKey(entry, aliases)));
    const challengeRead = Number.isInteger(row.challenge?.status) && row.challenge.status !== 400 && challenge.length > 0;
    const byClass = Object.fromEntries(
      CLASSES.map((kind) => {
        const rows = reportOnly.filter((entry) => entry.class === kind);
        return [kind, { entries: rows.length, addresses: new Set(rows.map((entry) => entry.address)).size, rows }];
      }),
    );
    return {
      host,
      challengeStatus: row.challenge?.status ?? null,
      challengeRead,
      challengeUnreadReason:
        challengeRead || row.challenge?.status === 400
          ? row.challenge?.status === 400
            ? `the challenge probe returned 400 on its path`
            : null
          : row.challenge?.basis ?? "no challenge was read",
      challengeBasis: row.challenge?.basis ?? null,
      reportBasis: row.report?.reportBasis ?? null,
      challenge,
      report,
      challengeCount: challenge.length,
      reportCount: report.length,
      reportOnly,
      challengeOnly,
      reportOnlyCount: reportOnly.length,
      challengeOnlyCount: challengeOnly.length,
      byClass,
      agrees: challengeRead && reportOnly.length === 0 && challengeOnly.length === 0,
      wider: challengeRead && (reportOnly.length > 0 || challengeOnly.length > 0),
      notes: row.notes ?? null,
    };
  });
  const totals = {
    hosts: hosts.length,
    hostsAgree: hosts.filter((row) => row.agrees).length,
    hostsReportWider: hosts.filter((row) => row.wider && row.reportOnlyCount > 0).length,
    hostsChallengeUnread: hosts.filter((row) => !row.challengeRead).length,
    reportOnlyEntries: hosts.reduce((sum, row) => sum + row.reportOnlyCount, 0),
    challengeOnlyEntries: hosts.reduce((sum, row) => sum + row.challengeOnlyCount, 0),
  };
  return {
    schema: SCHEMA,
    at: research.at ?? null,
    sources: {
      challenge: { ...(research.sources?.challenge ?? {}) },
      report: { ...(research.sources?.report ?? {}) },
    },
    networkAliases: aliases,
    sharedSet: { label: research.sharedSet?.label ?? null, addresses: research.sharedSet?.addresses ?? [], basis: research.sharedSet?.basis ?? null },
    caveats: {
      treasury: research.caveats?.treasury
        ? {
            text: research.caveats.treasury.text,
            basis: research.caveats.treasury.basis ?? [],
            evidence: research.caveats.treasury.evidence ?? null,
          }
        : null,
      x402Share: research.caveats?.x402Share
        ? {
            text: research.caveats.x402Share.text,
            basis: research.caveats.x402Share.basis ?? [],
            countSharePct: research.caveats.x402Share.countSharePct ?? null,
            valueSharePct: research.caveats.x402Share.valueSharePct ?? null,
            evidence: research.caveats.x402Share.evidence ?? null,
          }
        : null,
    },
    hosts,
    totals,
  };
}

/** The sha256 of the artefact's bytes, so the generator can refuse a drifted input. */
export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Problems with a published record; empty means it is valid and publishable.
 *
 * The checks are the row's done-when, one per clause: both sources present per host, the
 * difference computed (never assumed), the three named differences at their measured sizes,
 * the treasury label, and the x402-share caveat.
 */
export function sourceSetProblems(record) {
  const problems = [];
  if (!record || typeof record !== "object") return ["the payee-source-sets record is missing or not an object"];
  if (record.schema !== SCHEMA) problems.push(`schema is ${JSON.stringify(record.schema)}, expected ${SCHEMA}`);
  const hosts = Array.isArray(record.hosts) ? record.hosts : [];
  if (hosts.length === 0) problems.push("the record has no hosts");
  for (const row of hosts) {
    if (!row.host) problems.push("a host row has no host");
    if (!Array.isArray(row.challenge) || !Array.isArray(row.report)) {
      problems.push(`${row.host}: one of the two payee sources is missing`);
      continue;
    }
    if (row.challengeRead) {
      if (row.reportOnlyCount !== row.report.length - row.report.filter((e) => row.challenge.some((c) => c.address === e.address && c.network === e.network)).length) {
        problems.push(`${row.host}: reportOnlyCount does not re-derive from the two sets`);
      }
      if (row.challengeOnlyCount !== row.challenge.length - row.challenge.filter((e) => row.report.some((r) => r.address === e.address && r.network === e.network)).length) {
        problems.push(`${row.host}: challengeOnlyCount does not re-derive from the two sets`);
      }
    }
    for (const entry of row.reportOnly ?? []) {
      if (!CLASSES.includes(entry.class)) problems.push(`${row.host}: report-only ${entry.address} is not classified`);
    }
    const classified = Object.values(row.byClass ?? {}).reduce((sum, block) => sum + (block.entries ?? 0), 0);
    if (classified !== row.reportOnlyCount) problems.push(`${row.host}: ${row.reportOnlyCount} report-only entries but ${classified} classified`);
  }
  const caveats = record.caveats ?? {};
  if (!caveats.treasury?.text) problems.push("the treasury label is missing");
  else {
    if (!/treasury/i.test(caveats.treasury.text)) problems.push("the treasury label does not say treasury");
    if (!/non-x402/i.test(caveats.treasury.text)) problems.push("the treasury label does not say it may take non-x402 flows");
    for (const prior of ["R57", "R262"]) if (!(caveats.treasury.basis ?? []).includes(prior)) problems.push(`the treasury label does not cite ${prior}`);
  }
  if (!caveats.x402Share?.text) problems.push("the x402-share caveat is missing");
  else {
    if (!(caveats.x402Share.basis ?? []).includes("R777")) problems.push("the x402-share caveat does not cite R777");
    if (caveats.x402Share.countSharePct !== 9 || caveats.x402Share.valueSharePct !== 0.02) {
      problems.push("the x402-share caveat does not carry 9.0% by count and 0.02% by value (R777)");
    }
  }
  return problems;
}


/**
 * The row's pinned measurements, checked against the published record only.
 *
 * They are separate from `sourceSetProblems` so a fixture record (a superset example) passes the
 * generic guard without having to impersonate the real hosts, while the published artefact must
 * carry the three measured differences at their measured sizes.
 */
export function publishedPayeeSetProblems(record) {
  const problems = [];
  const hosts = Array.isArray(record?.hosts) ? record.hosts : [];
  const byHost = (host) => hosts.find((row) => row.host === host) ?? null;

  const moonbeam = byHost("next.moonbeam.network");
  if (!moonbeam) problems.push("next.moonbeam.network is missing");
  else {
    if (moonbeam.reportOnlyCount !== 6) problems.push(`next.moonbeam.network has ${moonbeam.reportOnlyCount} report-only entries, expected 6`);
    if (moonbeam.byClass.shared.entries !== 5) problems.push(`next.moonbeam.network has ${moonbeam.byClass.shared.entries} shared-set report-only entries, expected 5`);
    if (moonbeam.byClass["per-route"].entries !== 1) problems.push(`next.moonbeam.network has ${moonbeam.byClass["per-route"].entries} per-route report-only entries, expected 1 (the ICP c5r7d payee)`);
  }

  const vapi = byHost("api.vapinetwork.ai");
  if (!vapi) problems.push("api.vapinetwork.ai is missing");
  else {
    if (vapi.reportOnlyCount !== 2) problems.push(`api.vapinetwork.ai has ${vapi.reportOnlyCount} report-only entries, expected 2`);
    if (vapi.byClass["per-route"].entries !== 1) problems.push("api.vapinetwork.ai should classify one report-only entry as a per-route payee");
    if (vapi.byClass.unconfirmed.entries !== 1) problems.push("api.vapinetwork.ai should classify one report-only entry as unconfirmed");
  }

  const surplus = byHost("api.surplusintelligence.ai");
  if (!surplus) problems.push("api.surplusintelligence.ai is missing");
  else {
    if (surplus.challengeRead) problems.push("api.surplusintelligence.ai must not be marked as a readable challenge (the probe returned 400)");
    if (surplus.byClass.unconfirmed.entries !== 1) problems.push("api.surplusintelligence.ai's one report address must be unconfirmed, not absent");
  }

  return problems;
}

/** The markers a rendered panel must carry: both sets, the difference, the labels, the caveat. */
export const REQUIRED_SURFACE_MARKERS = [
  { name: "panel marker", pattern: /data-payee-source-sets(?![-a-z])/ },
  { name: "challenge set", pattern: /data-payee-source-challenge/ },
  { name: "report set", pattern: /data-payee-source-report(?!-)/ },
  { name: "difference", pattern: /data-payee-source-report-only/ },
  { name: "treasury label", pattern: /treasuryCaveatSentence\(/ },
  { name: "x402-share caveat", pattern: /x402ShareCaveatSentence\(|x402-share-caveat/ },
];

const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

/** Problems with a rendered surface; empty means both sets, the difference and both caveats are wired in. */
export function sourceSetSurfaceProblems(text, label = "surface") {
  const source = stripComments(String(text ?? ""));
  const problems = [];
  for (const marker of REQUIRED_SURFACE_MARKERS) {
    if (!marker.pattern.test(source)) problems.push(`${label}: missing ${marker.name} (${marker.pattern})`);
  }
  return problems;
}

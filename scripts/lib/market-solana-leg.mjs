/**
 * #1951 / R808 — label the Solana leg of the shared bitrefill/moonbeam payee set.
 *
 * The observatory capture has no per-chain income and the #782 measured sample is EVM-only, so the
 * Solana leg was missing from the chain-split view. R808 read the complete 7-day scan in
 * `docs/research/1797-bitrefill-moonbeam-chains-2026-12-22.json` and pinned one shared Solana wallet:
 * `5yASLjtN…` took $448,638.39 in 3,274 USDC transfers from 1,059 senders (2026-12-15T10:25Z to
 * 2026-12-22T10:25Z). The bounded 2,000-signature read (>= $384,685.82) understated it by 16.6% and is
 * a lower bound, not an estimate. The same wallet is named by both `api.bitrefill.com` and
 * `next.moonbeam.network` — one wallet's inflow sits in two host records, and the two hosts disagree on
 * `payoutAddressShared` (bitrefill false, moonbeam true).
 *
 * Every published figure re-derives from the committed R808 artefact (`docs/research/r808-solana-leg-
 * 2026-12-24.json`). The guard also fails an "EVM-only" market claim that omits this wallet: a claim
 * may not present the EVM three-chain total as the whole story while leaving Solana out.
 */
import { createHash } from "node:crypto";

export const SCHEMA = "paystage-market-solana-leg/v1";
export const RESEARCH_FILE = "docs/research/r808-solana-leg-2026-12-24.json";

/** The exact 7-day window the R808 artefact names. */
export const WINDOW_LABEL = "7 days";

/** The short display form used in public copy. */
export const WALLET_SHORT = "5yASLjtN…";

const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function parseWindow(research) {
  const source = String(research?.source ?? "");
  const match = /window\s+([0-9T:\-Z]+)\.\.([0-9T:\-Z]+)/.exec(source);
  if (!match) throw new Error("market-solana-leg: the R808 source does not name its 7-day window");
  return { label: WINDOW_LABEL, fromIso: match[1], toIso: match[2] };
}

function parseObservatoryFlags(research) {
  const flags = research?.shared_set?.observatory_flags ?? null;
  if (!flags || typeof flags !== "object") throw new Error("market-solana-leg: R808 has no observatory payoutAddressShared flags");
  const records = Object.entries(flags).map(([host, raw]) => {
    const match = /payoutAddressShared\s+(true|false)/i.exec(String(raw ?? ""));
    if (!match) throw new Error(`market-solana-leg: ${host} has no payoutAddressShared flag`);
    return {
      host,
      payoutAddressShared: match[1].toLowerCase() === "true",
      payoutAddressSharedRaw: String(raw),
      namesWallet: true,
    };
  });
  records.sort((a, b) => a.host.localeCompare(b.host));
  return records;
}

/** Derive every published field from the committed R808 artefact. Nothing is typed here. */
export function deriveSolanaLeg(research) {
  if (!research || typeof research !== "object") throw new Error("market-solana-leg: the R808 research artefact is missing");
  const shared = research.solana_shared;
  const own = research.moonbeam_own_solana;
  if (!shared || !own) throw new Error("market-solana-leg: R808 has no solana_shared/moonbeam_own_solana block");

  const address = String(shared.address ?? "").trim();
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) throw new Error(`market-solana-leg: malformed Solana wallet address ${JSON.stringify(shared.address)}`);
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(own.address ?? "").trim())) {
    throw new Error("market-solana-leg: moonbeam's own Solana payee is malformed");
  }

  const transfers = Number(shared.transfers);
  const usdcExact = Number(shared.usdc);
  const senders = Number(shared.senders);
  if (!Number.isInteger(transfers) || transfers <= 0) throw new Error("market-solana-leg: shared transfers is not a positive integer");
  if (!Number.isFinite(usdcExact) || usdcExact <= 0) throw new Error("market-solana-leg: shared usdc is not positive");
  if (!Number.isInteger(senders) || senders <= 0) throw new Error("market-solana-leg: shared senders is not a positive integer");

  const usdc = round(usdcExact, 2);
  const boundedReadUsdc = Number(research.bounded_read_usdc);
  const overBoundUsdc = Number(research.over_bound_usdc);
  const evmThreeChainTotalUsd = Number(research.evm_three_chain_quoted);
  const evmSharedThreeChainsUsd = Number(research.evm_shared_three_chains_usdc);
  const sharedSetTotalUsd = Number(research.shared_set_total_usdc);
  if (![boundedReadUsdc, overBoundUsdc, evmThreeChainTotalUsd, evmSharedThreeChainsUsd, sharedSetTotalUsd].every((v) => Number.isFinite(v) && v > 0)) {
    throw new Error("market-solana-leg: R808 is missing a required positive figure");
  }

  const derivedSharePct = round((usdcExact / sharedSetTotalUsd) * 100, 1);
  const derivedRatio = round(usdcExact / evmThreeChainTotalUsd, 2);
  const derivedOverBoundUsdc = round(usdcExact - boundedReadUsdc, 2);
  const derivedOverBoundPct = round(((usdcExact - boundedReadUsdc) / boundedReadUsdc) * 100, 1);

  const hostRecords = parseObservatoryFlags(research);
  const namedByBothHosts = hostRecords.length === 2 && hostRecords.every((row) => row.namesWallet);
  const flagsDisagree = hostRecords.length === 2 && hostRecords[0].payoutAddressShared !== hostRecords[1].payoutAddressShared;

  return {
    schema: SCHEMA,
    source: {
      research: RESEARCH_FILE,
      at: research.at ?? null,
      window: parseWindow(research),
      question: research.question ?? null,
      answer: research.answer ?? null,
    },
    wallet: {
      address,
      short: WALLET_SHORT,
      chain: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
      chainName: "Solana",
      asset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      label: "shared bitrefill/moonbeam Solana wallet",
    },
    sevenDay: {
      windowLabel: WINDOW_LABEL,
      transfers7d: transfers,
      usdc,
      usdcExact: round(usdcExact, 6),
      senders,
      avgUsdc: round(usdcExact / transfers, 2),
    },
    boundedRead: {
      signatures: 2000,
      isLowerBound: true,
      usdc: round(boundedReadUsdc, 2),
      overBoundUsdc: derivedOverBoundUsdc,
      overBoundPct: derivedOverBoundPct,
      note: "a 2,000-signature read is a lower bound on the 7-day inflow, never an estimate",
    },
    comparison: {
      evmThreeChainTotalUsd: round(evmThreeChainTotalUsd, 2),
      solanaVsEvmRatio: derivedRatio,
      evmSharedThreeChainsUsd: round(evmSharedThreeChainsUsd, 2),
      sharedSetTotalUsd: round(sharedSetTotalUsd, 2),
      solanaShareOfSharedSetPct: derivedSharePct,
    },
    sharedSet: {
      namedByBothHosts,
      sharedAsTwoHostRecords: namedByBothHosts && hostRecords.length === 2,
      payoutAddressSharedDisagrees: flagsDisagree,
      addresses: Array.isArray(research.shared_set?.addresses) ? research.shared_set.addresses : [],
      hostRecords,
    },
    moonbeamOwn: {
      address: String(own.address),
      transfers7d: Number(own.transfers),
      usdc: Number(own.usdc),
      senders: Number(own.senders),
    },
  };
}

/** The claim sentence every market surface must be able to name. Kept structured here, formatted in TS. */
export function solanaLegClaimDocument(record) {
  return {
    wallet: record.wallet.address,
    walletShort: record.wallet.short,
    usdc: record.sevenDay.usdc,
    transfers7d: record.sevenDay.transfers7d,
    senders: record.sevenDay.senders,
    boundedReadUsdc: record.boundedRead.usdc,
    overBoundPct: record.boundedRead.overBoundPct,
    overBoundUsdc: record.boundedRead.overBoundUsdc,
    namedByBothHosts: record.sharedSet.namedByBothHosts,
    hosts: record.sharedSet.hostRecords.map((row) => row.host),
    payoutAddressSharedDisagrees: record.sharedSet.payoutAddressSharedDisagrees,
  };
}

/** Problems with a published record; empty means it is valid and publishable. */
export function solanaLegProblems(record) {
  const problems = [];
  if (!record || typeof record !== "object") return ["the Solana leg record is missing or not an object"];
  if (record.schema !== SCHEMA) problems.push(`schema is ${JSON.stringify(record.schema)}, expected ${SCHEMA}`);
  if (record.source?.research !== RESEARCH_FILE) problems.push(`source.research is not ${RESEARCH_FILE}`);
  if (!record.source?.window?.fromIso || !record.source?.window?.toIso) problems.push("the 7-day window is not named");
  if (record.wallet?.address !== "5yASLjtNssGXDv6bR9e71WXKxRymDiUzbgkGPqkQNgRn") problems.push("the Solana shared wallet address is missing or changed");
  if (record.wallet?.chain !== "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp") problems.push("the chain is not Solana mainnet");
  if (record.sevenDay?.transfers7d !== 3274) problems.push(`sevenDay.transfers7d is ${String(record.sevenDay?.transfers7d)}, expected 3274`);
  if (Math.abs(Number(record.sevenDay?.usdc) - 448638.39) > 0.006) problems.push(`sevenDay.usdc is ${String(record.sevenDay?.usdc)}, expected 448638.39`);
  if (record.sevenDay?.senders !== 1059) problems.push(`sevenDay.senders is ${String(record.sevenDay?.senders)}, expected 1059`);
  if (record.boundedRead?.isLowerBound !== true) problems.push("the bounded read is not labelled a lower bound");
  if (Math.abs(Number(record.boundedRead?.usdc) - 384685.82) > 0.006) problems.push(`boundedRead.usdc is ${String(record.boundedRead?.usdc)}, expected 384685.82`);
  if (Math.abs(Number(record.boundedRead?.overBoundPct) - 16.6) > 0.06) problems.push(`boundedRead.overBoundPct is ${String(record.boundedRead?.overBoundPct)}, expected 16.6`);
  if (Math.abs(Number(record.comparison?.evmThreeChainTotalUsd) - 401153.84) > 0.006) problems.push("the quoted EVM three-chain total is missing or changed");
  if (Math.abs(Number(record.comparison?.solanaVsEvmRatio) - 1.12) > 0.006) problems.push("the Solana/EVM ratio does not re-derive to 1.12x");
  if (Math.abs(Number(record.comparison?.sharedSetTotalUsd) - 806483.66) > 0.006) problems.push("the shared-set total is missing or changed");
  if (Math.abs(Number(record.comparison?.solanaShareOfSharedSetPct) - 55.6) > 0.06) problems.push("Solana's share of the shared set does not re-derive to 55.6%");
  if (record.sharedSet?.namedByBothHosts !== true) problems.push("the wallet is not marked as named by both bitrefill and moonbeam");
  if (record.sharedSet?.sharedAsTwoHostRecords !== true) problems.push("the wallet is not marked as two host records");
  if (record.sharedSet?.payoutAddressSharedDisagrees !== true) problems.push("the payoutAddressShared disagreement is not recorded");

  const expectedShare = round((Number(record.sevenDay?.usdcExact) / Number(record.comparison?.sharedSetTotalUsd)) * 100, 1);
  if (Math.abs(expectedShare - Number(record.comparison?.solanaShareOfSharedSetPct)) > 0.06) {
    problems.push("solanaShareOfSharedSetPct does not re-derive from the record's own figures");
  }
  const hosts = Array.isArray(record.sharedSet?.hostRecords) ? record.sharedSet.hostRecords : [];
  if (hosts.length !== 2) problems.push(`expected two host records, got ${hosts.length}`);
  for (const host of hosts) {
    if (host.namesWallet !== true) problems.push(`${host.host}: host record is not marked as naming the wallet`);
  }
  const flags = new Set(hosts.map((row) => row.payoutAddressShared));
  if (flags.size < 2) problems.push("the two hosts' payoutAddressShared flags do not disagree");
  return problems;
}

/**
 * "EVM-only" market claims that present the EVM chains as the whole picture must name the Solana
 * shared wallet in the same paragraph. The check is generic so a new page cannot reintroduce the
 * omission, and the test owns the negative fixture.
 */
export const EVM_ONLY_CLAIM_PATTERNS = [
  /\bEVM[- ]only\b/i,
  /\bEVM's 3[- ]chain\b/i,
  /\bEVM 3[- ]chain(?: total)?\b/i,
  /\bEVM three[- ]chain(?: total)?\b/i,
  /\bthree[- ]chain EVM\b/i,
  /\bBase\s*,\s*Polygon\s*,?\s*(?:and\s+)?Arbitrum\b[^.\n]*(?:total|inflow|value|revenue|volume)/i,
];

export function marketClaimProblems(text, label = "market claim") {
  const problems = [];
  const cleaned = String(text ?? "")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");
  const paragraphs = cleaned.split(/\n\s*\n|<\/p>|<\/li>|<\/h[1-6]>/i);
  const explicitEvmOnly = /\bEVM[- ]only\b/i;
  for (const paragraph of paragraphs) {
    const matched = EVM_ONLY_CLAIM_PATTERNS.find((pattern) => pattern.test(paragraph));
    if (!matched) continue;
    const needsWallet = explicitEvmOnly.test(paragraph);
    const ok = needsWallet
      ? /5yASLjtN|Solana shared wallet/i.test(paragraph)
      : /5yASLjtN|Solana shared wallet|\bSolana\b/i.test(paragraph);
    if (!ok) problems.push(`${label}: an EVM-only claim omits the Solana shared wallet 5yASLjtN…`);
  }
  return problems;
}

/** Markers a rendered surface must carry to show the Solana leg, its bound and both host records. */
export const REQUIRED_SURFACE_MARKERS = [
  { name: "Solana leg panel", pattern: /data-solana-shared-leg(?![-a-z])/ },
  { name: "shared wallet address", pattern: /data-solana-shared-leg-wallet|5yASLjtN/ },
  { name: "7-day figure", pattern: /data-solana-shared-leg-usdc/ },
  { name: "bounded read lower bound", pattern: /data-solana-shared-leg-bound|lower bound/i },
  { name: "both host records", pattern: /data-solana-shared-leg-host/ },
];

const stripComments = (text) => String(text ?? "").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, "$1 ");

export function solanaLegSurfaceProblems(text, label = "surface") {
  const source = stripComments(text);
  const problems = [];
  for (const marker of REQUIRED_SURFACE_MARKERS) {
    if (!marker.pattern.test(source)) problems.push(`${label}: missing ${marker.name} (${marker.pattern})`);
  }
  problems.push(...marketClaimProblems(source, label));
  return problems;
}

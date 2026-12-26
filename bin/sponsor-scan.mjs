#!/usr/bin/env node
/**
 * Publish each advertised Solana fee sponsor's own recent transaction history (#1056).
 *
 *   node bin/sponsor-scan.mjs                    # scan the two advertised sponsors, last 40 signatures each
 *   node bin/sponsor-scan.mjs --limit 80         # wider sample
 *   node bin/sponsor-scan.mjs --fixture f.json   # offline fixture (no network)
 *   node bin/sponsor-scan.mjs --out path.json    # write somewhere else
 *
 * For each sponsor named by the sampled Solana hosts in R266 (#1055), the scanner calls
 * `getSignaturesForAddress`, then `getTransaction` on each signature, and reads:
 *
 *   - the transaction count in the sample;
 *   - the total SOL the sponsor paid as the network fee (lamports / 1e9), only when it is the fee payer;
 *   - the distinct USDC payees whose balance rose in a transaction the sponsor paid the fee for;
 *   - the window over the decoded transactions (earliest and latest block time).
 *
 * **What it refuses**: an RPC failure or unreadable transaction exits 2 and writes nothing — a partial
 * sample is not the sample the panel names. A sponsor with no signatures is written as
 * `observed: false`, with null counts (never 0), so the panel can print "not observed".
 *
 * The output is `docs/state/sponsor-scan.json`. The panel renders the same JSON, so the board cannot
 * print a count or gas total the file does not hold.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SPONSOR_SCAN_SCHEMA = "paystage-sponsor-scan/v1";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/**
 * The fee sponsors advertised by the sampled Solana hosts, quoted from R266 (2026-12-12):
 * 5 of 15 active Solana hosts advertise `extra.feePayer`, and these two are the fee payer in
 * 6 of 6 decoded transactions each. A later sponsor belongs here with its own citation.
 */
export const ADVERTISED_SPONSORS = [
  {
    address: "BENrLoUbndxoNMUS5JXApGMtNykLjFXXixMtpDwDR9SP",
    label: "BENrLo",
    hosts: ["mcp.blocksize.info", "x402.ochinimus.app", "api.cookin.fun"],
    source: "R266, 2026-12-12 — advertised by sampled Solana hosts",
  },
  {
    address: "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww",
    label: "CjNFTj",
    hosts: ["api.wurk.fun", "www.wattcoin.org"],
    source: "R266, 2026-12-12 — advertised by sampled Solana hosts",
  },
];

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = resolve(ROOT, "docs/state/sponsor-scan.json");
const DEFAULT_RPC = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** A positive atomic delta; a negative or zero balance change is not a payment received. */
export function positiveDelta(pre, post) {
  const a = pre === null || pre === undefined ? 0n : BigInt(String(pre));
  const b = post === null || post === undefined ? 0n : BigInt(String(post));
  const delta = b - a;
  return delta > 0n ? delta : 0n;
}

/**
 * Every owner whose USDC balance rose in a decoded transaction, with its atomic amount.
 * Uses balance deltas rather than instruction parsing so a CPI or wrapped transfer still shows up.
 * A failed transaction, a non-USDC transaction and a fee-only transaction return [].
 */
export function extractUsdcDestinations(transaction) {
  if (!transaction || typeof transaction !== "object") return [];
  const meta = transaction.meta;
  if (!meta || (meta.err !== null && meta.err !== undefined)) return [];
  const before = new Map();
  for (const balance of meta.preTokenBalances ?? []) {
    if (!balance || balance.mint !== USDC_MINT || typeof balance.owner !== "string") continue;
    before.set(balance.accountIndex, {
      owner: balance.owner.trim(),
      amount: balance.uiTokenAmount?.amount ?? "0",
    });
  }
  const destinations = [];
  for (const balance of meta.postTokenBalances ?? []) {
    if (!balance || balance.mint !== USDC_MINT || typeof balance.owner !== "string") continue;
    const owner = balance.owner.trim();
    if (!owner) continue;
    const previous = before.get(balance.accountIndex);
    const delta = positiveDelta(previous?.amount, balance.uiTokenAmount?.amount ?? "0");
    if (delta > 0n) destinations.push({ owner, atomic: delta });
  }
  return destinations;
}

/** The first account key is the fee payer on Solana. `jsonParsed` can give strings or {pubkey}. */
export function feePayerOf(transaction) {
  const keys = transaction?.transaction?.message?.accountKeys ?? [];
  const first = keys[0];
  return typeof first === "string" ? first : first?.pubkey ?? null;
}

/** True when this sponsor paid the fee for the transaction. */
export function isSponsorFeePayer(transaction, sponsor) {
  return feePayerOf(transaction) === sponsor;
}

/** The transaction's own fee in lamports, only when the sponsor is the fee payer. */
export function sponsorFeeLamports(transaction, sponsor) {
  if (!isSponsorFeePayer(transaction, sponsor)) return 0;
  const fee = Number(transaction?.meta?.fee);
  return Number.isFinite(fee) && fee > 0 ? fee : 0;
}

/** Round a SOL amount to lamport precision (9 decimals) as a JSON number. */
export function lamportsToSol(lamports) {
  return Math.round((Number(lamports) / 1e9) * 1e9) / 1e9;
}

function signatureOf(transaction) {
  return transaction?.transaction?.signatures?.[0] ?? null;
}

/**
 * One sponsor's decoded transactions -> the sponsor row the scan writes.
 *
 * `txs` is the number of signatures read when a signature list is present (otherwise the number of
 * transactions in a fixture). With zero signatures the sponsor is `not observed` and every numeric
 * count is null, never 0.
 */
export function summarizeSponsor({
  sponsor,
  label = null,
  advertisedBy = [],
  source = null,
  signatures = [],
  transactions = [],
  unreadableTxs = 0,
}) {
  const signatureTimes = new Map();
  for (const entry of signatures) {
    if (entry && typeof entry.signature === "string" && Number.isFinite(entry.blockTime)) {
      signatureTimes.set(entry.signature, entry.blockTime);
    }
  }
  const payees = new Map();
  const blockTimes = [];
  let feeLamports = 0;
  let feePayerTxs = 0;
  let usdcTxs = 0;
  let decoded = 0;

  for (const transaction of transactions) {
    if (!transaction) continue;
    const signature = signatureOf(transaction);
    if (!signature) continue;
    decoded += 1;

    const paidFee = isSponsorFeePayer(transaction, sponsor);
    if (paidFee) {
      feePayerTxs += 1;
      feeLamports += sponsorFeeLamports(transaction, sponsor);
      const destinations = extractUsdcDestinations(transaction);
      if (destinations.length > 0) usdcTxs += 1;
      for (const destination of destinations) {
        const row = payees.get(destination.owner) ?? { address: destination.owner, txCount: 0 };
        row.txCount += 1;
        payees.set(destination.owner, row);
      }
    }

    const blockTime = Number.isFinite(transaction.blockTime)
      ? transaction.blockTime
      : signatureTimes.get(signature);
    if (Number.isFinite(blockTime)) blockTimes.push(blockTime);
  }

  const txs = signatures.length > 0 ? signatures.length : transactions.length;
  const observed = txs > 0;
  const payeeRows = [...payees.values()].sort(
    (a, b) => b.txCount - a.txCount || a.address.localeCompare(b.address),
  );
  const from = blockTimes.length ? new Date(Math.min(...blockTimes) * 1000).toISOString() : null;
  const to = blockTimes.length ? new Date(Math.max(...blockTimes) * 1000).toISOString() : null;

  if (!observed) {
    return {
      sponsor,
      label,
      advertisedBy,
      source,
      status: "not observed",
      observed: false,
      txCount: null,
      txs: null,
      decodedTxCount: null,
      feePayerTxs: null,
      usdcTxs: null,
      feeLamports: null,
      feeSol: null,
      distinctPayees: null,
      payees: [],
      payeeAddresses: [],
      unreadableTxs,
      window: { from: null, to: null, signatures: 0, decoded: 0 },
    };
  }

  return {
    sponsor,
    label,
    advertisedBy,
    source,
    status: "observed",
    observed: true,
    txCount: txs,
    txs,
    decodedTxCount: decoded,
    feePayerTxs,
    usdcTxs,
    feeLamports,
    feeSol: lamportsToSol(feeLamports),
    distinctPayees: payeeRows.length,
    payees: payeeRows,
    payeeAddresses: payeeRows.map((payee) => payee.address),
    unreadableTxs,
    window: { from, to, signatures: txs, decoded },
  };
}

/** The scan-wide window across every observed sponsor. */
export function scanWindow(sponsors) {
  const from = sponsors.map((sponsor) => sponsor.window?.from).filter(Boolean).sort()[0] ?? null;
  const to = sponsors.map((sponsor) => sponsor.window?.to).filter(Boolean).sort().pop() ?? null;
  return {
    from,
    to,
    signatures: sponsors.reduce((sum, sponsor) => sum + (sponsor.txCount ?? 0), 0),
    sponsorsObserved: sponsors.filter((sponsor) => sponsor.observed).length,
  };
}

/** Invariants the committed scan must satisfy; a malformed record fails rather than rendering. */
export function sponsorScanProblems(scan) {
  const problems = [];
  if (!scan || typeof scan !== "object") return ["the sponsor scan is not an object"];
  if (scan.schema !== SPONSOR_SCAN_SCHEMA) {
    problems.push(`schema is ${JSON.stringify(scan.schema)}, not ${SPONSOR_SCAN_SCHEMA}`);
  }
  if (typeof scan.scannedAt !== "string" || Number.isNaN(Date.parse(scan.scannedAt))) {
    problems.push("scannedAt is missing or unreadable");
  }
  if (!scan.window || typeof scan.window !== "object") problems.push("the scan has no window");
  if (!Array.isArray(scan.sponsors) || scan.sponsors.length === 0) {
    problems.push("sponsors[] is missing or empty");
    return problems;
  }
  for (const [index, sponsor] of scan.sponsors.entries()) {
    const at = `sponsor[${index}] ${sponsor?.label ?? sponsor?.sponsor ?? "unnamed"}`;
    if (!sponsor || typeof sponsor.sponsor !== "string" || sponsor.sponsor === "") {
      problems.push(`${at} has no address`);
      continue;
    }
    if (typeof sponsor.observed !== "boolean") problems.push(`${at} has no boolean observed`);
    if (!sponsor.window || typeof sponsor.window !== "object") {
      problems.push(`${at} has no window`);
    }
    if (sponsor.observed) {
      if (!Number.isInteger(sponsor.txCount) || sponsor.txCount <= 0) {
        problems.push(`${at} is observed without a positive txCount`);
      }
      if (!Number.isFinite(sponsor.feeSol) || sponsor.feeSol < 0) {
        problems.push(`${at} is observed without a readable feeSol`);
      }
      if (!Number.isInteger(sponsor.distinctPayees) || sponsor.distinctPayees < 0) {
        problems.push(`${at} is observed without a readable distinctPayees`);
      }
      if (!Array.isArray(sponsor.payees) || sponsor.payees.length !== sponsor.distinctPayees) {
        problems.push(`${at} distinctPayees does not equal payees.length`);
      }
      if (!sponsor.window?.from || !sponsor.window?.to) {
        problems.push(`${at} is observed without a from/to window`);
      }
    } else {
      if (sponsor.status !== "not observed") problems.push(`${at} has no txs but status is not "not observed"`);
      for (const field of ["txCount", "txs", "feeLamports", "feeSol", "distinctPayees"]) {
        if (sponsor[field] !== null) problems.push(`${at} has no txs but ${field} is ${JSON.stringify(sponsor[field])}, not null`);
      }
      if (Array.isArray(sponsor.payees) && sponsor.payees.length > 0) {
        problems.push(`${at} has no txs but carries payees`);
      }
    }
  }
  return problems;
}

/** One JSON-RPC call with bounded retry for 429/5xx and transport errors. */
export async function rpcCall({ rpcUrl = DEFAULT_RPC, method, params, tries = 5, timeoutMs = 30_000 }) {
  let lastError = null;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      const response = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: `${method}-${attempt}`, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status === 429 || response.status >= 500) {
        lastError = new Error(`${method}: HTTP ${response.status}`);
        await sleep(400 * attempt * attempt);
        continue;
      }
      if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
      const body = await response.json();
      if (body?.error) throw new Error(`${method}: ${body.error.message ?? JSON.stringify(body.error)}`);
      if (!body || !("result" in body)) throw new Error(`${method}: response has no result`);
      return body.result;
    } catch (error) {
      lastError = error;
      if (attempt < tries) await sleep(300 * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`${method}: no result`);
}

/** Read one advertised sponsor from the live Solana RPC. Throws on any failed read (no partial sample). */
export async function scanSponsorLive(sponsor, { rpcUrl = DEFAULT_RPC, limit = 40, intervalMs = 100 } = {}) {
  const signatures = await rpcCall({
    rpcUrl,
    method: "getSignaturesForAddress",
    params: [sponsor.address, { limit, commitment: "finalized" }],
  });
  if (!Array.isArray(signatures)) throw new Error(`getSignaturesForAddress: result for ${sponsor.address} is not an array`);
  const transactions = [];
  let unreadableTxs = 0;
  for (const entry of signatures) {
    if (!entry?.signature) continue;
    const transaction = await rpcCall({
      rpcUrl,
      method: "getTransaction",
      params: [
        entry.signature,
        { encoding: "jsonParsed", maxSupportedTransactionVersion: 0, commitment: "finalized" },
      ],
    });
    if (!transaction) {
      unreadableTxs += 1;
      throw new Error(`getTransaction: ${entry.signature} for ${sponsor.label ?? sponsor.address} returned null`);
    }
    if (!Number.isFinite(transaction.blockTime) && Number.isFinite(entry.blockTime)) {
      transaction.blockTime = entry.blockTime;
    }
    transactions.push(transaction);
    if (intervalMs > 0) await sleep(intervalMs);
  }
  return {
    sponsor: sponsor.address,
    label: sponsor.label,
    advertisedBy: sponsor.hosts ?? [],
    source: sponsor.source,
    signatures,
    transactions,
    unreadableTxs,
  };
}

/** Turn a parsed fixture into sponsor records; missing advertised sponsors become not observed. */
export function sponsorRecordsFromFixture(fixture) {
  const list = Array.isArray(fixture?.sponsors) ? fixture.sponsors : [];
  return ADVERTISED_SPONSORS.map((advertised) => {
    const record = list.find(
      (candidate) => candidate?.address === advertised.address || candidate?.sponsor === advertised.address,
    );
    if (!record) {
      return {
        sponsor: advertised.address,
        label: advertised.label,
        advertisedBy: advertised.hosts ?? [],
        source: advertised.source,
        signatures: [],
        transactions: [],
        unreadableTxs: 0,
      };
    }
    return {
      sponsor: advertised.address,
      label: record.label ?? advertised.label,
      advertisedBy: advertised.hosts ?? [],
      source: record.source ?? advertised.source,
      signatures: record.signatures ?? [],
      transactions: record.transactions ?? [],
      unreadableTxs: record.unreadableTxs ?? 0,
    };
  });
}

export function buildSponsorScan({
  records,
  scannedAt = new Date().toISOString(),
  rpcUrl = DEFAULT_RPC,
  signatureLimit = null,
  fixture = false,
}) {
  const sponsors = records.map((record) => summarizeSponsor(record));
  return {
    schema: SPONSOR_SCAN_SCHEMA,
    scannedAt,
    source: {
      file: "docs/state/sponsor-scan.json",
      rpc: fixture ? "offline fixture" : rpcUrl,
      usdcMint: USDC_MINT,
      method: "getSignaturesForAddress then getTransaction (jsonParsed) per advertised sponsor; fee from meta.fee, payees from positive USDC token-balance deltas",
      signatureLimit: fixture ? null : signatureLimit,
      sponsorSet: "the two fee sponsors advertised by the sampled Solana hosts in R266",
      staticConcentration: "R106, 2026-12-07 (4 sponsors / 54 sellers / one covers 45, 83%)",
    },
    window: scanWindow(sponsors),
    sponsors,
  };
}

function argValue(argv, name, fallback = null) {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : fallback;
}

export async function main(argv = process.argv.slice(2)) {
  const fixturePath = argValue(argv, "fixture");
  const out = resolve(argValue(argv, "out", DEFAULT_OUT));
  const rpcUrl = argValue(argv, "rpc", DEFAULT_RPC);
  const limit = Number(argValue(argv, "limit", 40));
  const intervalMs = Number(argValue(argv, "interval-ms", 100));
  const dryRun = argv.includes("--dry-run");
  const jsonOnly = argv.includes("--json");
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    console.error("sponsor-scan: --limit must be an integer between 1 and 1000");
    return 2;
  }

  let records;
  let fixture = false;
  if (fixturePath) {
    if (!existsSync(fixturePath)) {
      console.error(`sponsor-scan: fixture not found at ${fixturePath}`);
      return 2;
    }
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(fixturePath, "utf8"));
    } catch (error) {
      console.error(`sponsor-scan: fixture is not readable JSON — ${error.message}`);
      return 2;
    }
    records = sponsorRecordsFromFixture(parsed);
    fixture = true;
  } else {
    records = [];
    for (const sponsor of ADVERTISED_SPONSORS) {
      try {
        records.push(await scanSponsorLive(sponsor, { rpcUrl, limit, intervalMs }));
      } catch (error) {
        console.error(
          `sponsor-scan: ${sponsor.label} (${sponsor.address}) failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        console.error("sponsor-scan: refusing to write a partial scan — nothing written");
        return 2;
      }
    }
  }

  const scan = buildSponsorScan({ records, rpcUrl, signatureLimit: fixture ? null : limit, fixture });
  const problems = sponsorScanProblems(scan);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`sponsor-scan: ${problem}`);
    console.error("sponsor-scan: refusing to write an invalid scan — nothing written");
    return 2;
  }

  if (!dryRun) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(scan, null, 2)}\n`);
  }
  if (jsonOnly) {
    console.log(JSON.stringify(scan, null, 2));
  } else {
    for (const sponsor of scan.sponsors) {
      const name = sponsor.label ?? sponsor.sponsor;
      console.log(
        sponsor.observed
          ? `${name}: observed · ${sponsor.txCount} txs · ${sponsor.feeSol} SOL fee · ${sponsor.distinctPayees} distinct payees · ` +
              `${sponsor.window.from} to ${sponsor.window.to}`
          : `${name}: not observed`,
      );
    }
    console.log(`sponsor-scan: ${dryRun ? "dry run, not written" : `wrote ${out}`}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const code = await main();
  process.exit(code);
}

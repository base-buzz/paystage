#!/usr/bin/env node
/**
 * Collect payee observations for the non-EVM payees (#1734): Solana through the keyless public JSON-RPC,
 * Stellar through the keyless public Horizon.
 *
 *   node bin/payee-collect-non-evm.mjs --address 13TR2nE8… --out artefacts/solana.json
 *   node bin/payee-collect-non-evm.mjs --address GC5J… --out artefacts/stellar.json
 *   node bin/payee-collect-non-evm.mjs --addresses docs/state/payee-collection.json --limit 5 --dry-run
 *   node bin/payee-collect-non-evm.mjs --addresses docs/state/payee-collection.json --ingest
 *
 * This is the non-EVM sibling of `bin/payee-collect.mjs`. It reads the same payee set
 * (`docs/state/payee-collection.json`), writes the same `payee_observations` rows, and uses the
 * classifier's own field names, so `GET /wallets/<address>` serves its rows exactly as it serves the
 * Base-EVM ones. What differs is the chain readers and their source names:
 *
 *   solana-rpc getAccountInfo            → `code`       (kind: system-program | spl-token | program | account)
 *   solana-rpc getTokenAccountsByOwner   → `holds_asset` (USDC ATA + balance; the ATA is checked, not inferred)
 *   solana-rpc getSignaturesForAddress   → `tx_count`   (signature count) and `first_seen` (earliest signature)
 *   stellar-horizon /accounts/<id>      → `code` and `holds_asset` (USDC balance)
 *   stellar-horizon /transactions       → `tx_count` and `first_seen`
 *
 * **Three rules this script is built around:**
 *
 *  1. **No answer is not a negative answer.** Every read goes through `collectSource()` from
 *     `@paystage/policy`, which on a failure emits *zero* observations and a report with
 *     `status: "unknown"`. A 429 from the public RPC never becomes `code: false`.
 *  2. **An address with no account but a USDC ATA is not "not found".** `getAccountInfo` and
 *     `getTokenAccountsByOwner` are separate reads; the account read reports `code: false` with the
 *     kind `missing`, and the token read still reports the ATA and its balance. The pair is the
 *     fixture the row requires: `holds_asset: true` and `code: false`.
 *  3. **Pacing is part of the read, not an afterthought.** The public Solana RPC 429s under load
 *     (measured 2026-12-20), so requests are serialised with a minimum interval between calls
 *     (`--interval-ms`, default 1000) and a 429 is retried with exponential backoff before the
 *     source is allowed to become `unknown`. `--rpc` / `--horizon` point the script at a paid or
 *     self-hosted endpoint; the source names stay `solana-rpc` / `stellar-horizon` because what was
 *     read is the same chain data, and the endpoint is recorded in the run report.
 *
 * The row's third branch lives in `apps/hosted/src/routes/wallets.ts`: a Solana or Stellar address reads
 * this store instead of answering `unsupported_chain` (that shape check is #1710's).
 *
 * Exit codes: 0 rows produced (written if --out, ingested if --ingest) · 1 control check failed, no row
 * survived, or ingest was rejected · 2 storage_not_configured or bad usage · 64 usage.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { collectSource } from "@paystage/policy";
import {
  SOLANA_USDC_MINT,
  STELLAR_USDC_ASSET,
  classifySolanaAccount,
  classifyStellarAccount,
  nonEvmChainOf,
} from "@paystage/policy";

/** One USDC token account an owner controls, as `getTokenAccountsByOwner` reports it. */
/** @typedef {{ ata: string, amount: string, decimals: number }} SolanaTokenAccount */
export const SOLANA_RPC = "https://api.mainnet-beta.solana.com";
export const STELLAR_HORIZON = "https://horizon.stellar.org";
export const SOLANA_SOURCE = "solana-rpc";
export const STELLAR_SOURCE = "stellar-horizon";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function parseArgs(argv = process.argv.slice(2)) {
  const argValue = (name, fallback = null) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
  };
  const numberArg = (name, fallback, { min = 0 } = {}) => {
    const raw = argValue(name);
    if (raw === null) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be an integer >= ${min}, got ${raw}`);
    return n;
  };
  const addresses = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--address" && argv[i + 1]) {
      addresses.push(argv[i + 1].trim());
      i += 1;
    }
  }
  return {
    help: argv.includes("--help") || argv.includes("-h"),
    addresses,
    addressesFile: argValue("--addresses", "docs/state/payee-collection.json"),
    out: argValue("--out"),
    ingest: argv.includes("--ingest"),
    quiet: argv.includes("--quiet"),
    dryRun: argv.includes("--dry-run"),
    json: argv.includes("--json"),
    rpc: argValue("--rpc", SOLANA_RPC),
    horizon: argValue("--horizon", STELLAR_HORIZON),
    intervalMs: numberArg("--interval-ms", 1_000, { min: 0 }),
    maxRetries: numberArg("--max-retries", 4, { min: 0 }),
    signaturePages: numberArg("--signature-pages", 20, { min: 1 }),
    limit: numberArg("--limit", null, { min: 1 }),
    offset: numberArg("--offset", 0, { min: 0 }),
    timeoutMs: numberArg("--timeout-ms", 30_000, { min: 1 }),
    periodMs: numberArg("--period-ms", 0, { min: 0 }),
  };
}

/** A tiny serialising pacer: one request at a time, at least `intervalMs` apart. */
export function createPacer(intervalMs) {
  let last = 0;
  let chain = Promise.resolve();
  return {
    async run(task) {
      const started = chain.then(async () => {
        const wait = intervalMs - (Date.now() - last);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        try {
          return await task();
        } finally {
          last = Date.now();
        }
      });
      chain = started.catch(() => {});
      return started;
    },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch JSON with retries on 429/5xx. `what` names the call in the error so a failure report says
 * which read did not answer. A 429 is expected on the public RPC and is retried with backoff; a
 * definitive 4xx (404 for an unknown account, 400 for a malformed key) is **not** retried, because
 * asking again cannot change the answer. After the last retry the error is thrown, and the caller's
 * `collectSource()` turns it into `unknown`.
 */
export function createHttp({ fetchImpl = fetch, pacer, maxRetries = 4, timeoutMs = 30_000, retryBaseMs = 1_000, onRetry } = {}) {
  return async function json(url, init, what) {
    let lastError;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const read = async () => {
          const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
          if (res.status === 429 || res.status >= 500) {
            const retryAfter = Number(res.headers.get("retry-after"));
            const error = new Error(`${what}: HTTP ${res.status}`);
            error.retryable = true;
            if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfterMs = retryAfter * 1000;
            throw error;
          }
          if (!res.ok) {
            const error = new Error(`${what}: HTTP ${res.status}`);
            error.retryable = false;
            throw error;
          }
          return res.json();
        };
        return pacer ? await pacer.run(read) : await read();
      } catch (error) {
        lastError = error;
        // A transport failure has no status and is worth retrying; a definitive 4xx is not.
        const retryable = error?.retryable !== false;
        if (!retryable || attempt === maxRetries) break;
        const backoff = error?.retryAfterMs ?? retryBaseMs * 2 ** attempt;
        if (onRetry) onRetry({ what, attempt: attempt + 1, backoff, error });
        await sleep(Math.min(backoff, 60_000));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  };
}

/** One Solana JSON-RPC call. A JSON-RPC error in a 200 body is a failure, not a result. */
export function createSolanaRpc({ http, rpcUrl = SOLANA_RPC } = {}) {
  let id = 0;
  return async function call(method, params) {
    id += 1;
    const body = await http(
      rpcUrl,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      },
      `${method}`,
    );
    if (body?.error) throw new Error(`${method}: ${body.error.message ?? "JSON-RPC error"} (${body.error.code ?? "?"})`);
    if (!body || !("result" in body)) throw new Error(`${method}: response has no result`);
    return body.result;
  };
}

/** Read a Solana payee: account kind, USDC token accounts, signature count and the first signature. */
export async function readSolana({ address, rpc, signaturePages = 20, log = () => {} }) {
  const accountInfo = await rpc("getAccountInfo", [address, { encoding: "base64" }]);
  const account = accountInfo?.value
    ? {
        owner: typeof accountInfo.value.owner === "string" ? accountInfo.value.owner : null,
        executable: accountInfo.value.executable === true,
        lamports: Number(accountInfo.value.lamports ?? 0),
      }
    : null;

  const tokenResult = await rpc("getTokenAccountsByOwner", [
    address,
    { mint: SOLANA_USDC_MINT },
    { encoding: "jsonParsed" },
  ]);
  /** @type {SolanaTokenAccount[]} */
  const tokenAccounts = [];
  for (const entry of tokenResult?.value ?? []) {
    const info = entry?.account?.data?.parsed?.info;
    const amount = info?.tokenAmount?.amount;
    const decimals = info?.tokenAmount?.decimals;
    if (typeof entry?.pubkey !== "string" || typeof amount !== "string" || !Number.isInteger(decimals)) {
      throw new Error(`getTokenAccountsByOwner: malformed token account ${JSON.stringify(entry?.pubkey ?? null)}`);
    }
    tokenAccounts.push({ ata: entry.pubkey, amount, decimals });
  }

  let before;
  let signatureCount = 0;
  let pages = 0;
  let lastSignatureAt = null;
  let firstSignatureAt = null;
  let capped = false;
  for (;;) {
    const page = await rpc("getSignaturesForAddress", [address, before ? { limit: 1000, before } : { limit: 1000 }]);
    if (!Array.isArray(page)) throw new Error("getSignaturesForAddress: result is not an array");
    pages += 1;
    signatureCount += page.length;
    if (page.length === 0) break;
    const oldest = page[page.length - 1];
    if (lastSignatureAt === null && typeof page[0]?.blockTime === "number") {
      lastSignatureAt = new Date(page[0].blockTime * 1000).toISOString();
    }
    if (typeof oldest?.blockTime === "number") firstSignatureAt = new Date(oldest.blockTime * 1000).toISOString();
    if (page.length < 1000) break;
    if (pages >= signaturePages) {
      capped = true;
      break;
    }
    before = oldest?.signature;
    if (typeof before !== "string") throw new Error("getSignaturesForAddress: a full page has no last signature");
  }
  if (capped) log(`${address}: signature pages capped at ${signaturePages}; tx_count is a floor, first_seen is the oldest page read`);

  return {
    address,
    account,
    tokenAccounts,
    signatureCount,
    firstSignatureAt,
    lastSignatureAt,
    signatureCountCapped: capped,
  };
}

/** Read a Stellar payee: account existence, USDC balance, transaction count and the first transaction. */
export async function readStellar({ address, http, horizonUrl = STELLAR_HORIZON, log = () => {} }) {
  let account = null;
  try {
    account = await http(`${horizonUrl}/accounts/${address}`, { headers: { accept: "application/json" } }, "horizon account");
  } catch (error) {
    // Horizon's 404 is a real answer: the account is not funded. Anything else is a failed read and
    // must stay unknown, so only a 404 is swallowed here.
    if (!/HTTP 404/.test(String(error?.message))) throw error;
  }
  const balances = Array.isArray(account?.balances) ? account.balances : [];
  const [usdcCode, usdcIssuer] = STELLAR_USDC_ASSET.split(":");
  const usdc = balances.filter(
    (balance) =>
      balance?.asset_type !== "native" && balance?.asset_code === usdcCode && balance?.asset_issuer === usdcIssuer,
  );
  const usdcBalance = usdc.reduce((sum, balance) => sum + Number(balance.balance ?? 0), 0);

  const pageOf = async (order) => {
    const body = await http(
      `${horizonUrl}/accounts/${address}/transactions?order=${order}&limit=200`,
      { headers: { accept: "application/json" } },
      `horizon transactions ${order}`,
    );
    const records = body?._embedded?.records;
    if (!Array.isArray(records)) throw new Error("horizon transactions: body has no _embedded.records");
    return records;
  };
  let firstTransactionAt = null;
  let lastTransactionAt = null;
  let transactionCount = 0;
  if (account !== null) {
    const newest = await pageOf("desc");
    if (newest.length > 0) lastTransactionAt = newest[0]?.created_at ?? null;
    const oldest = await pageOf("asc");
    if (oldest.length > 0) firstTransactionAt = oldest[0]?.created_at ?? null;
    // The account's transaction feed is paged; the count is the number of records read across both
    // ends, which is exact when the history fits one page and a floor otherwise.
    transactionCount = newest.length;
    if (newest.length === 200) {
      log(`${address}: transaction page is full; tx_count ${transactionCount} is a floor`);
    }
  }

  return {
    address,
    exists: account !== null,
    sequence: typeof account?.sequence === "string" ? account.sequence : null,
    usdcBalance,
    usdcTrustline: usdc.length > 0,
    transactionCount,
    firstTransactionAt,
    lastTransactionAt,
    transactionCountCapped: transactionCount === 200,
  };
}

/** The observations one Solana read produces. Exported so the mapping is tested without a socket. */
export function solanaObservations(read, observedAt) {
  const classified = classifySolanaAccount(read);
  const observations = [
    { source: SOLANA_SOURCE, observed_at: observedAt, field: "code", value: classified.code },
    {
      source: SOLANA_SOURCE,
      observed_at: observedAt,
      field: "holds_asset",
      value: { asset: `solana:${SOLANA_USDC_MINT}`, holds: classified.holdsUsdc },
    },
    { source: SOLANA_SOURCE, observed_at: observedAt, field: "tx_count", value: read.signatureCount },
  ];
  if (read.firstSignatureAt !== null) {
    observations.push({ source: SOLANA_SOURCE, observed_at: observedAt, field: "first_seen", value: read.firstSignatureAt });
  }
  return { classified, observations };
}

/** The observations one Stellar read produces. */
export function stellarObservations(read, observedAt) {
  const classified = classifyStellarAccount(read);
  const observations = [
    { source: STELLAR_SOURCE, observed_at: observedAt, field: "code", value: classified.code },
    {
      source: STELLAR_SOURCE,
      observed_at: observedAt,
      field: "holds_asset",
      value: { asset: `stellar:${STELLAR_USDC_ASSET}`, holds: classified.holdsUsdc },
    },
    { source: STELLAR_SOURCE, observed_at: observedAt, field: "tx_count", value: read.transactionCount },
  ];
  if (read.firstTransactionAt !== null) {
    observations.push({ source: STELLAR_SOURCE, observed_at: observedAt, field: "first_seen", value: read.firstTransactionAt });
  }
  return { classified, observations };
}

/** Read one payee of either chain, returning the same shape `collectSource` reports. */
export async function collectPayee({ address, rpc, http, chain, signaturePages, horizonUrl, log }) {
  const observedAt = new Date().toISOString();
  if (chain === "solana") {
    return collectSource({
      source: SOLANA_SOURCE,
      observed_at: observedAt,
      fields: ["code", "holds_asset", "tx_count", "first_seen"],
      read: () => readSolana({ address, rpc, signaturePages, log }),
      toObservations: (read) => solanaObservations(read, observedAt).observations,
      describe: (read) => {
        const { kind, usdcAmount, tokenAccountCount } = classifySolanaAccount(read);
        return `kind ${kind}; ${tokenAccountCount} USDC token account(s), ${usdcAmount.toFixed(6)} USDC; ${read.signatureCount} signature(s)${read.signatureCountCapped ? " (capped)" : ""}`;
      },
    });
  }
  return collectSource({
    source: STELLAR_SOURCE,
    observed_at: observedAt,
    fields: ["code", "holds_asset", "tx_count", "first_seen"],
    read: () => readStellar({ address, http, horizonUrl, log }),
    toObservations: (read) => stellarObservations(read, observedAt).observations,
    describe: (read) =>
      read.exists
        ? `funded account; ${read.usdcBalance.toFixed(6)} USDC${read.usdcTrustline ? "" : " (no USDC trustline)"}; ${read.transactionCount} transaction(s)`
        : "not funded: Horizon has no account for this address",
  });
}

/**
 * Read the committed payee set and split it into the two non-EVM chains.
 *
 * A payee that matches neither shape (Nano, or a key from some other chain) is **not** an error:
 * the committed set legitimately carries other chains' payees, and refusing the whole file because
 * one of them is not ours would mean the collector never runs over the real set. They are returned
 * as `unreadable` and reported per address as `unknown` with no observations — no answer is not a
 * negative answer, and nothing is silently dropped.
 */
export function readNonEvmPayees(text, source = "address set") {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`${source} is not valid JSON: ${error instanceof Error ? error.message : error}`);
  }
  const list = Array.isArray(data) ? data : (data?.payees ?? data?.addresses);
  if (!Array.isArray(list)) throw new Error(`${source} must carry a payees[] array`);
  const solana = [];
  const stellar = [];
  const unreadable = [];
  for (const raw of list) {
    const address = String(raw ?? "").trim();
    if (!address) continue;
    const chain = nonEvmChainOf(address);
    if (chain === "stellar") stellar.push(address);
    else if (chain === "solana") solana.push(address);
    else if (!/^0x[0-9a-fA-F]{40}$/.test(address)) unreadable.push(address);
  }
  return {
    solana: [...new Set(solana)],
    stellar: [...new Set(stellar)],
    unreadable: [...new Set(unreadable)],
  };
}

async function ingest(rows, { url, key }) {
  if (!url || !key) {
    return {
      ok: false,
      code: 2,
      detail:
        "storage_not_configured: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set, so no rows were written",
    };
  }
  let res;
  try {
    res = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/payee_observations`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "content-type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(rows),
    });
  } catch (error) {
    return { ok: false, code: 2, detail: `storage_not_configured: could not reach the store (${error instanceof Error ? error.message : error})` };
  }
  if (!res.ok) {
    const text = (await res.text()).slice(0, 300);
    if (res.status === 404 || text.includes("PGRST205") || text.includes("does not exist")) {
      return {
        ok: false,
        code: 2,
        detail: `storage_not_configured: payee_observations is not present in this project (the payee-observations migration has not been applied): ${text}`,
      };
    }
    return { ok: false, code: 1, detail: `ingest rejected with HTTP ${res.status}: ${text}` };
  }
  return { ok: true, code: 0, detail: `ingested ${rows.length} observation row(s)` };
}

export async function run(options, deps = {}) {
  const log = deps.log ?? ((line) => { if (!options.quiet) console.log(line); });
  const warn = deps.warn ?? console.error;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const pacer = createPacer(options.intervalMs);
  const http = deps.http ?? createHttp({ fetchImpl, pacer, maxRetries: options.maxRetries, timeoutMs: options.timeoutMs });
  const rpc = deps.rpc ?? createSolanaRpc({ http, rpcUrl: options.rpc });

  let addresses = options.addresses;
  let universe = null;
  if (addresses.length === 0) {
    const path = isAbsolute(options.addressesFile) ? options.addressesFile : resolve(REPO_ROOT, options.addressesFile);
    if (!existsSync(path)) throw new Error(`address set not found: ${path}`);
    const set = readNonEvmPayees(readFileSync(path, "utf8"), path);
    universe = { solana: set.solana.length, stellar: set.stellar.length, unreadable: set.unreadable.length };
    addresses = [...set.solana, ...set.stellar, ...set.unreadable];
  }
  if (addresses.length === 0) throw new Error("no non-EVM address selected");
  addresses = addresses.slice(options.offset, options.limit == null ? undefined : options.offset + options.limit);
  if (addresses.length === 0) throw new Error(`offset/limit selects no address (set has ${universe ? universe.solana + universe.stellar + universe.unreadable : "?"})`);

  const startedAt = new Date().toISOString();
  const results = [];
  for (const address of addresses) {
    const chain = nonEvmChainOf(address);
    if (chain === null) {
      results.push({ address, chain: null, report: { source: "shape", status: "unknown", fields: [], detail: "address matches neither Solana base58 nor Stellar G… shape" }, observations: [] });
      continue;
    }
    const result = await collectPayee({
      address,
      chain,
      rpc,
      http,
      horizonUrl: options.horizon,
      signaturePages: options.signaturePages,
      log,
    });
    results.push({ address, chain, ...result });
    if (!options.quiet) {
      console.log(`${address} (${chain}) | ${result.report.status} | ${result.report.detail}`);
      for (const row of result.observations) console.log(`  ${row.field} = ${JSON.stringify(row.value)}`);
    }
    if (options.periodMs > 0) await sleep(options.periodMs);
  }

  const observations = results.flatMap((result) => result.observations);
  const unknowns = results
    .filter((result) => result.report.status === "unknown")
    .map((result) => ({ address: result.address, source: result.report.source, reason: result.report.detail }));
  const byChain = {
    solana: results.filter((r) => r.chain === "solana").length,
    stellar: results.filter((r) => r.chain === "stellar").length,
  };
  const report = {
    schema: "paystage.non-evm-payee-observations.v1",
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    endpoints: { solana_rpc: options.rpc, stellar_horizon: options.horizon },
    pacing: { interval_ms: options.intervalMs, serialised: true, max_retries: options.maxRetries },
    universe,
    selected: addresses.length,
    by_chain: byChain,
    observed: results.length - unknowns.length,
    unknown: unknowns.length,
    row_count: observations.length,
    unknowns,
    payees: results.map((result) => ({
      address: result.address,
      chain: result.chain,
      status: result.report.status,
      detail: result.report.detail,
      observation_count: result.observations.length,
    })),
    observations,
  };

  if (options.out) {
    const outPath = isAbsolute(options.out) ? options.out : resolve(REPO_ROOT, options.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
    log(`wrote ${outPath}`);
  }

  if (observations.length === 0) {
    warn("payee-collect-non-evm: no observation survived; refusing to report a clean-looking empty result");
    return { exitCode: 1, report };
  }

  if (options.ingest && !options.dryRun) {
    const rows = results.flatMap((result) =>
      result.observations.map((row) => ({ address: result.address, ...row })),
    );
    const outcome = await ingest(rows, {
      url: process.env.SUPABASE_URL,
      key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    });
    if (!outcome.ok) {
      warn(`payee-collect-non-evm: ${outcome.detail}`);
      return { exitCode: outcome.code, report };
    }
    log(`payee-collect-non-evm: ${outcome.detail}`);
  }

  return { exitCode: 0, report };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let options;
  try {
    options = parseArgs();
  } catch (error) {
    console.error(`payee-collect-non-evm: ${error instanceof Error ? error.message : error}`);
    process.exit(64);
  }
  if (options.help) {
    console.log(
      "usage: payee-collect-non-evm.mjs (--address <solana|stellar> ... | --addresses <file>) [options]\n" +
        "  --out <file>          write the run report (observations included) as JSON\n" +
        "  --ingest              POST the observations to payee_observations (needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)\n" +
        "  --dry-run             read and report, never write to the store\n" +
        "  --rpc <url>           Solana JSON-RPC endpoint (default https://api.mainnet-beta.solana.com)\n" +
        "  --horizon <url>       Stellar Horizon endpoint (default https://horizon.stellar.org)\n" +
        "  --interval-ms <n>     minimum gap between requests (default 1000)\n" +
        "  --max-retries <n>     retries per request on 429/5xx (default 4)\n" +
        "  --signature-pages <n> max 1,000-signature pages per Solana address (default 20)\n" +
        "  --limit <n> --offset <n>  sample the address set\n" +
        "  --period-ms <n>       extra pause between addresses\n" +
        "  --quiet --json        less human output\n" +
        "  Solana public keys are base58; the Stellar payee is a G… key. EVM addresses are skipped.",
    );
    process.exit(0);
  }
  try {
    const { exitCode, report } = await run(options);
    if (options.json) console.log(JSON.stringify(report, null, 2));
    process.exit(exitCode);
  } catch (error) {
    console.error(`payee-collect-non-evm: ${error instanceof Error ? error.message : error}`);
    process.exit(2);
  }
}

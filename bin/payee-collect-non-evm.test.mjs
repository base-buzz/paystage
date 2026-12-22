import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SOLANA_SOURCE,
  STELLAR_SOURCE,
  collectPayee,
  createHttp,
  createPacer,
  createSolanaRpc,
  parseArgs,
  readNonEvmPayees,
  run,
  solanaObservations,
  stellarObservations,
} from "./payee-collect-non-evm.mjs";
import { SOLANA_USDC_MINT, nonEvmChainOf } from "@paystage/policy";

const SOLANA = "13TR2nE8wUB5QEV5p4fdpa5UNatwyATfzoKJeZ3FSyM6";
const STELLAR = "GC5JZJYTRWUK2SJP46O54U7FQJXVOY5SRNCZFSCNDLZWZNANGKXTGDMY";
const USDC_ATA = "Fm1rhmzcm1svcX5zksbYdFn4g79PuAzpSQQpx55hm5AR";
const READ_AT = "2026-12-20T00:00:00.000Z";

/** A fetch stand-in: `routes` maps a URL substring to a function returning {status, body}. */
function fakeFetch(routes, calls = []) {
  return async (url, init) => {
    calls.push({ url: String(url), body: init?.body });
    const match = Object.keys(routes).find((key) => String(url).includes(key));
    if (!match) return { status: 404, ok: false, json: async () => ({}), headers: new Headers() };
    const { status = 200, body, headers = {} } = await routes[match](init);
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: new Headers(headers),
      json: async () => body,
    };
  };
}

function rpcFetch(handlers, calls = []) {
  return fakeFetch(
    {
      "api.mainnet-beta.solana.com": async (init) => {
        const request = JSON.parse(init.body);
        const handler = handlers[request.method];
        if (!handler) return { body: { jsonrpc: "2.0", id: request.id, error: { code: -32601, message: "method not found" } } };
        return { body: { jsonrpc: "2.0", id: request.id, result: await handler(request.params) } };
      },
    },
    calls,
  );
}

const accountInfo = (owner, executable = false) => ({
  context: { slot: 1 },
  value: { owner, executable, lamports: 1_000, data: ["", "base64"], space: 0, rentEpoch: 0 },
});
const tokenAccount = (ata, amount, decimals = 6) => ({
  pubkey: ata,
  account: {
    data: { parsed: { info: { tokenAmount: { amount: String(amount), decimals, uiAmountString: String(Number(amount) / 10 ** decimals) } } } },
  },
});
const signatures = (n) =>
  Array.from({ length: n }, (_, i) => ({
    signature: `sig${i}`,
    slot: 100 - i,
    blockTime: 1_790_000_000 - i * 60,
  }));

test("parses repeated --address and numeric options, refusing a negative interval", () => {
  const options = parseArgs(["--address", SOLANA, "--address", STELLAR, "--interval-ms", "5", "--ingest"]);
  assert.deepEqual(options.addresses, [SOLANA, STELLAR]);
  assert.equal(options.intervalMs, 5);
  assert.equal(options.ingest, true);
  assert.throws(() => parseArgs(["--interval-ms", "-1"]), /--interval-ms must be an integer >= 0/);
});

test("splits the committed set into Solana and Stellar and skips EVM", () => {
  const set = readNonEvmPayees(
    JSON.stringify({ payees: [SOLANA, STELLAR, "0x209693Bc6afc0C5328bA36FaF03C514EF312287C"] }),
  );
  assert.deepEqual(set, { solana: [SOLANA], stellar: [STELLAR], unreadable: [] });
});

test("a payee of another chain is returned as unreadable, not a reason to refuse the set", () => {
  const nano = "nano_19zs7s5cwnccx7nqyhukxhuxnjqk14xzicbhue1o9kn6n3bescfc8rbpwmdg";
  const set = readNonEvmPayees(JSON.stringify({ payees: [SOLANA, STELLAR, nano, "0x209693Bc6afc0C5328bA36FaF03C514EF312287C"] }));
  assert.deepEqual(set, { solana: [SOLANA], stellar: [STELLAR], unreadable: [nano] });
  assert.deepEqual(readNonEvmPayees(JSON.stringify({ payees: ["not-an-address"] })).unreadable, ["not-an-address"]);
});

test("the committed payee set is readable: every non-EVM payee is either collected or reported unknown", () => {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  const set = readNonEvmPayees(readFileSync(join(repoRoot, "docs/state/payee-collection.json"), "utf8"));
  assert.ok(set.solana.length >= 100, `solana ${set.solana.length}`);
  assert.ok(set.stellar.length >= 1, `stellar ${set.stellar.length}`);
  for (const address of [...set.solana, ...set.stellar]) assert.notEqual(nonEvmChainOf(address), null);
  for (const address of set.unreadable) assert.equal(nonEvmChainOf(address), null);
});

test("the row's fixture: an address with no account but a USDC ATA reads holds_asset true and code false", async () => {
  const rpc = createSolanaRpc({
    http: createHttp({
      fetchImpl: rpcFetch({
        getAccountInfo: () => accountInfo("11111111111111111111111111111111"),
        getTokenAccountsByOwner: () => ({ context: { slot: 1 }, value: [tokenAccount(USDC_ATA, 142_259_700)] }),
        getSignaturesForAddress: () => signatures(3),
      }),
    }),
    rpcUrl: "https://api.mainnet-beta.solana.com",
  });
  // The account read says the address itself does not exist on chain...
  const rpcMissing = createSolanaRpc({
    http: createHttp({
      fetchImpl: rpcFetch({
        getAccountInfo: () => ({ context: { slot: 1 }, value: null }),
        getTokenAccountsByOwner: () => ({ context: { slot: 1 }, value: [tokenAccount(USDC_ATA, 142_259_700)] }),
        getSignaturesForAddress: () => signatures(3),
      }),
    }),
    rpcUrl: "https://api.mainnet-beta.solana.com",
  });
  assert.ok(rpc);

  const result = await collectPayee({ address: SOLANA, chain: "solana", rpc: rpcMissing, http: null, signaturePages: 5 });
  assert.equal(result.report.status, "observed");
  const byField = Object.fromEntries(result.observations.map((row) => [row.field, row.value]));
  assert.equal(byField.code, false);
  assert.deepEqual(byField.holds_asset, { asset: `solana:${SOLANA_USDC_MINT}`, holds: true });
  assert.equal(byField.tx_count, 3);
  assert.ok(byField.first_seen);
  // Every row names its source and read date.
  for (const row of result.observations) {
    assert.equal(row.source, SOLANA_SOURCE);
    assert.ok(row.observed_at);
  }
});

test("a 429 that outlasts the retries becomes unknown with zero observations, never code false", async () => {
  let attempts = 0;
  const http = createHttp({
    fetchImpl: async () => {
      attempts += 1;
      return {
        status: 429,
        ok: false,
        headers: new Headers({ "retry-after": "0" }),
        json: async () => ({}),
      };
    },
    maxRetries: 2,
    retryBaseMs: 1,
  });
  const rpc = createSolanaRpc({ http, rpcUrl: "https://api.mainnet-beta.solana.com" });
  const result = await collectPayee({ address: SOLANA, chain: "solana", rpc, http: null, signaturePages: 5 });
  assert.equal(result.report.status, "unknown");
  assert.deepEqual(result.observations, []);
  assert.match(result.report.detail, /HTTP 429/);
  assert.equal(attempts, 3);
});

test("a 429 is retried and then read, so a throttled call is not a lost payee", async () => {
  let calls = 0;
  const http = createHttp({
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
        return { status: 429, ok: false, headers: new Headers(), json: async () => ({}) };
      }
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        json: async () => ({ jsonrpc: "2.0", id: 1, result: [] }),
      };
    },
    maxRetries: 2,
    retryBaseMs: 1,
  });
  const rpc = createSolanaRpc({ http, rpcUrl: "https://api.mainnet-beta.solana.com" });
  assert.deepEqual(await rpc("getSignaturesForAddress", [SOLANA, { limit: 1 }]), []);
  assert.equal(calls, 2);
});

test("a JSON-RPC error in a 200 body is a failure, not a result", async () => {
  const rpc = createSolanaRpc({
    http: createHttp({
      fetchImpl: rpcFetch({ getAccountInfo: () => { throw new Error("this should not run"); } }),
    }),
    rpcUrl: "https://api.mainnet-beta.solana.com",
  });
  // rpcFetch has no getBalance handler, so it answers the JSON-RPC error shape.
  await assert.rejects(() => rpc("getBalance", [SOLANA]), /getBalance: method not found/);
});

test("the pacer keeps requests at least the interval apart", async () => {
  const pacer = createPacer(40);
  const starts = [];
  await Promise.all([
    pacer.run(async () => starts.push(Date.now())),
    pacer.run(async () => starts.push(Date.now())),
    pacer.run(async () => starts.push(Date.now())),
  ]);
  assert.equal(starts.length, 3);
  for (let i = 1; i < starts.length; i += 1) assert.ok(starts[i] - starts[i - 1] >= 35, `gap ${starts[i] - starts[i - 1]}ms`);
});

test("signature paging stops at the page cap and marks tx_count as a floor", async () => {
  const fullPage = (before) =>
    Array.from({ length: 1000 }, (_, i) => ({
      signature: `${before ?? "head"}-${i}`,
      blockTime: 1_790_000_000 - i,
    }));
  let pages = 0;
  const rpc = createSolanaRpc({
    http: createHttp({
      fetchImpl: rpcFetch({
        getAccountInfo: () => accountInfo("11111111111111111111111111111111"),
        getTokenAccountsByOwner: () => ({ context: { slot: 1 }, value: [] }),
        getSignaturesForAddress: () => {
          pages += 1;
          return fullPage(pages === 1 ? undefined : `p${pages}`);
        },
      }),
    }),
    rpcUrl: "https://api.mainnet-beta.solana.com",
  });
  const result = await collectPayee({ address: SOLANA, chain: "solana", rpc, http: null, signaturePages: 2 });
  const txCount = result.observations.find((row) => row.field === "tx_count");
  assert.equal(txCount.value, 2000);
  assert.match(result.report.detail, /capped/);
  assert.equal(pages, 2);
});

test("Stellar: a funded account with USDC yields code true, holds_asset true and its first transaction", async () => {
  const http = createHttp({
    fetchImpl: fakeFetch({
      "transactions?order=desc": async () => ({ body: { _embedded: { records: [{ created_at: "2026-04-15T21:15:54Z" }] } } }),
      "transactions?order=asc": async () => ({ body: { _embedded: { records: [{ created_at: "2026-04-03T23:59:22Z" }] } } }),
      "horizon.stellar.org/accounts/G": async () => ({
        body: {
          id: STELLAR,
          sequence: "266102249376186369",
          balances: [
            { asset_type: "native", balance: "1.9999900" },
            {
              asset_type: "credit_alphanum4",
              asset_code: "USDC",
              asset_issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
              balance: "0.1100000",
            },
          ],
        },
      }),
    }),
  });
  const result = await collectPayee({ address: STELLAR, chain: "stellar", http, rpc: null, horizonUrl: "https://horizon.stellar.org" });
  assert.equal(result.report.status, "observed");
  const byField = Object.fromEntries(result.observations.map((row) => [row.field, row.value]));
  assert.equal(byField.code, true);
  assert.equal(byField.holds_asset.holds, true);
  assert.equal(byField.first_seen, "2026-04-03T23:59:22Z");
  for (const row of result.observations) assert.equal(row.source, STELLAR_SOURCE);
});

test("Stellar: an unfunded account is missing with code false and still names the read date", async () => {
  const http = createHttp({
    fetchImpl: fakeFetch({
      "horizon.stellar.org/accounts/G": async () => ({ status: 404, body: { status: 404 } }),
    }),
  });
  const result = await collectPayee({ address: STELLAR, chain: "stellar", http, rpc: null, horizonUrl: "https://horizon.stellar.org" });
  assert.equal(result.report.status, "observed");
  const byField = Object.fromEntries(result.observations.map((row) => [row.field, row.value]));
  assert.equal(byField.code, false);
  assert.equal(byField.holds_asset.holds, false);
  assert.equal(byField.tx_count, 0);
  assert.equal(byField.first_seen, undefined);
});

test("Stellar: a Horizon 500 is unknown with zero observations, not an unfunded account", async () => {
  const http = createHttp({
    fetchImpl: fakeFetch({
      "horizon.stellar.org/accounts/G": async () => ({ status: 500, body: {} }),
    }),
    maxRetries: 0,
  });
  const result = await collectPayee({ address: STELLAR, chain: "stellar", http, rpc: null, horizonUrl: "https://horizon.stellar.org" });
  assert.equal(result.report.status, "unknown");
  assert.deepEqual(result.observations, []);
});

test("a run over an address set reports per-payee status and writes the report", async () => {
  const rpc = createSolanaRpc({
    http: createHttp({
      fetchImpl: rpcFetch({
        getAccountInfo: () => ({ context: { slot: 1 }, value: null }),
        getTokenAccountsByOwner: () => ({ context: { slot: 1 }, value: [tokenAccount(USDC_ATA, 5_000)] }),
        getSignaturesForAddress: () => signatures(1),
      }),
    }),
    rpcUrl: "https://api.mainnet-beta.solana.com",
  });
  const { exitCode, report } = await run(
    {
      ...parseArgs(["--address", SOLANA, "--quiet"]),
      intervalMs: 0,
    },
    { rpc, fetchImpl: null, log: () => {} },
  );
  assert.equal(exitCode, 0);
  assert.equal(report.selected, 1);
  assert.equal(report.unknown, 0);
  assert.ok(report.row_count >= 3);
  assert.equal(report.pacing.serialised, true);
});

test("Solana observations carry the four named fields with the row's own source", () => {
  const { observations } = solanaObservations(
    {
      address: SOLANA,
      account: { owner: "11111111111111111111111111111111", executable: false, lamports: 1 },
      tokenAccounts: [{ ata: USDC_ATA, amount: "1000000", decimals: 6 }],
      signatureCount: 7,
      firstSignatureAt: "2026-01-01T00:00:00.000Z",
      lastSignatureAt: READ_AT,
      signatureCountCapped: false,
    },
    READ_AT,
  );
  assert.deepEqual(
    observations.map((row) => row.field).sort(),
    ["code", "first_seen", "holds_asset", "tx_count"],
  );
  assert.ok(observations.every((row) => row.source === SOLANA_SOURCE && row.observed_at === READ_AT));
});

test("Stellar observations carry the four named fields with the row's own source", () => {
  const { observations } = stellarObservations(
    {
      address: STELLAR,
      exists: true,
      sequence: "1",
      usdcBalance: 0.11,
      usdcTrustline: true,
      transactionCount: 14,
      firstTransactionAt: "2026-04-03T23:59:22Z",
      lastTransactionAt: "2026-04-15T21:15:54Z",
      transactionCountCapped: false,
    },
    READ_AT,
  );
  assert.deepEqual(
    observations.map((row) => row.field).sort(),
    ["code", "first_seen", "holds_asset", "tx_count"],
  );
  assert.ok(observations.every((row) => row.source === STELLAR_SOURCE && row.observed_at === READ_AT));
});

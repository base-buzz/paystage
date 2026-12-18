#!/usr/bin/env node
/**
 * Check a seller's published x402 refund promise (#1163).
 *
 *   node scripts/check-refund-convention.mjs <url-or-file> [--host <host>] [--payee 0x…]
 *        [--network eip155:8453] [--asset 0x…] [--path /v1/x] [--scheme exact]
 *        [--amount 100000] [--key <keys-url-or-file>] [--now <iso>] [--json]
 *   node scripts/check-refund-convention.mjs --host api.example.com
 *
 * Exit 0 a valid signed promise · 1 the document exists but is invalid or out of scope · 2 it could
 * not be checked (network, unreadable file, missing verifier build) · 3 no document is published at
 * the path (404/410 or a non-JSON catch-all page). Never throws for a bad promise.
 *
 * The verifier lives in `@paystage/receipt-verify`; run `npm run build` once before this CLI.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DOCUMENT_PATH = "/.well-known/x402-refund";
const KEYS_PATH = "/.well-known/x402-refund-keys.json";
const DEFAULT_TIMEOUT_MS = 10_000;

async function loadVerifier() {
  try {
    return await import("../packages/receipt-verify/dist/index.js");
  } catch (error) {
    throw new Error(
      `the receipt-verify package is not built (run \`npm run build\` first): ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function parseKeyDocument(value) {
  if (value && Array.isArray(value.keys)) return { keys: value.keys };
  if (value && value.jwk) return { keys: [value.jwk] };
  if (value && typeof value === "object" && value.kty) return { keys: [value] };
  throw new Error("key document is not a JWKS ({keys:[…]}), {jwk:…}, or a single JWK");
}

function keyUrlFor(documentUrl) {
  try {
    const url = new URL(documentUrl);
    return `${url.origin}${KEYS_PATH}`;
  } catch {
    return undefined;
  }
}

/**
 * Fetch or read one promise and verify it. Exported so the board generator and the tests use the
 * same reader, with an injectable fetch.
 */
export async function readRefundPromise(options = {}) {
  const {
    documentUrl,
    keyUrl,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    expectedHost,
    expectedPayee,
    expectedNetwork,
    expectedAsset,
    expectedPath,
    expectedScheme,
    expectedAmountAtomic,
    now,
  } = options;
  if (!documentUrl) throw new Error("readRefundPromise() needs a documentUrl or file");

  const checkedAt = (now ?? new Date()).toISOString();
  let document;
  if (/^https?:\/\//i.test(documentUrl)) {
    let response;
    try {
      response = await fetchImpl(documentUrl, {
        headers: { accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      return {
        status: "unreadable",
        documentUrl,
        checkedAt,
        reason: `could not fetch the document: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    if (response.status === 404 || response.status === 410) {
      return { status: "not-published", documentUrl, checkedAt, httpStatus: response.status, reason: `HTTP ${response.status}` };
    }
    if (response.status !== 200) {
      return {
        status: "unreadable",
        documentUrl,
        checkedAt,
        httpStatus: response.status,
        reason: `document endpoint returned HTTP ${response.status}`,
      };
    }
    const contentType = response.headers.get("content-type") ?? "";
    let text;
    try {
      text = await response.text();
    } catch (error) {
      return {
        status: "unreadable",
        documentUrl,
        checkedAt,
        httpStatus: response.status,
        reason: `could not read the response body: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    try {
      document = JSON.parse(text);
    } catch {
      return {
        status: "not-published",
        documentUrl,
        checkedAt,
        httpStatus: response.status,
        contentType,
        reason: `endpoint answered 200 with non-JSON body (${contentType || "no content-type"}) — no promise published`,
      };
    }
  } else {
    try {
      document = JSON.parse(readFileSync(resolve(documentUrl), "utf8"));
    } catch (error) {
      return {
        status: "unreadable",
        documentUrl,
        checkedAt,
        reason: `could not read ${documentUrl}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  const { verifyRefundPromise } = await loadVerifier();
  let fetchForKeys = fetchImpl;
  let keySource = keyUrl;
  let suppliedKeys;
  if (keySource && !/^https?:\/\//i.test(keySource)) {
    try {
      suppliedKeys = parseKeyDocument(JSON.parse(readFileSync(resolve(keySource), "utf8"))).keys;
    } catch (error) {
      return {
        status: "unreadable",
        documentUrl,
        checkedAt,
        reason: `could not read key file ${keySource}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    keySource = undefined;
    fetchForKeys = undefined;
  }

  if (/^https?:\/\//i.test(documentUrl) && keySource && /^https?:\/\//i.test(keySource)) {
    let crossHost = false;
    try {
      crossHost = new URL(keySource).origin !== new URL(documentUrl).origin;
    } catch {
      return {
        status: "unreadable",
        documentUrl,
        checkedAt,
        reason: `key URL is not a parseable URL: ${keySource}`,
      };
    }
    if (crossHost) {
      return {
        status: "invalid",
        documentUrl,
        checkedAt,
        failure: "unverified",
        reason: `unverified: cross-host key refused — ${keySource} is not on ${new URL(documentUrl).origin}, the host that served the promise`,
      };
    }
  }

  const verified = await verifyRefundPromise(document, {
    keys: suppliedKeys,
    keyUrl: keySource ?? (documentUrl.startsWith("http") ? keyUrl ?? keyUrlFor(documentUrl) : undefined),
    fetchImpl: fetchForKeys,
    now: now ?? new Date(),
    expectedHost,
    expectedPayee,
    expectedNetwork,
    expectedAsset,
    expectedPath,
    expectedScheme,
    expectedAmountAtomic,
  });
  if (!verified.ok) {
    return {
      status: "invalid",
      documentUrl,
      checkedAt,
      reason: `${verified.status}: ${verified.reason}`,
      failure: verified.status,
    };
  }
  const host = expectedHost?.toLowerCase() ?? verified.payload.hosts[0];
  return {
    status: "valid",
    documentUrl,
    checkedAt,
    digest: verified.digest,
    keySource: verified.key_source,
    promise: verified.payload,
    host,
  };
}

function flag(argv, name, fallback = undefined) {
  const index = argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  return argv[index + 1] ?? fallback;
}

async function main() {
  const argv = process.argv.slice(2);
  const host = flag(argv, "host");
  const positional = argv.find((arg, index) => !arg.startsWith("--") && !(index > 0 && argv[index - 1].startsWith("--")));
  const documentUrl = host
    ? `https://${host}/.well-known/x402-refund`
    : positional && /^https?:\/\//i.test(positional)
      ? positional
      : positional
        ? positional
        : undefined;
  if (!documentUrl) {
    console.error(
      "usage: node scripts/check-refund-convention.mjs <url-or-file> | --host <host> " +
        "[--payee 0x…] [--network …] [--asset 0x…] [--key <keys-url-or-file>] [--now <iso>] [--json]",
    );
    process.exit(2);
  }
  const expectedHost = host ?? (flag(argv, "host") ?? (documentUrl.startsWith("http") ? new URL(documentUrl).host : undefined));
  let result;
  try {
    result = await readRefundPromise({
      documentUrl,
      keyUrl: flag(argv, "key"),
      expectedHost,
      expectedPayee: flag(argv, "payee"),
      expectedNetwork: flag(argv, "network"),
      expectedAsset: flag(argv, "asset"),
      expectedPath: flag(argv, "path"),
      expectedScheme: flag(argv, "scheme"),
      expectedAmountAtomic: flag(argv, "amount"),
      now: flag(argv, "now") ? new Date(flag(argv, "now")) : undefined,
    });
  } catch (error) {
    console.error(`check-refund-convention: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  if (argv.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.status === "valid") {
    const term = result.promise.terms;
    console.log(
      `valid — ${result.host} promise ${result.promise.promise_id}: ${term.basis}, ${term.window_days}d from ${term.window_from}, ` +
        `${term.remedy.type} ${term.remedy.percent}%, acknowledge ${result.promise.obligations.acknowledge_within_days}d, ` +
        `resolve ${result.promise.obligations.resolve_within_days}d (unsecured; no funds held)`,
    );
    console.log(`digest sha256:${result.digest}`);
  } else if (result.status === "not-published") {
    console.log(`not published — ${result.documentUrl}: ${result.reason}`);
  } else {
    console.log(`${result.status} — ${result.documentUrl}: ${result.reason}`);
  }
  process.exit(result.status === "valid" ? 0 : result.status === "not-published" ? 3 : result.status === "invalid" ? 1 : 2);
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) {
  await main();
}

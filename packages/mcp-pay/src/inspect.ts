/**
 * Read a 402 challenge without paying it.
 *
 * `inspect` exists because the first payment to a new payee is a decision, not a configuration
 * detail. It sends the same unpaid `initialize` a host would send to a remote MCP server, reads the
 * `402 Payment Required` terms, and prints the payee, the atomic amount, the scheme and the network.
 * It needs no private key and writes nothing: no policy, no log, no cache.
 *
 * `confirm` is the write half, and it is deliberately separate: it prints the challenged payee
 * through the caller's printer and only then adds that address to `allowed_pay_to`. A payee the
 * human has not seen is never added.
 */

import { randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { loadPolicyFile, parsePolicy, type McpPayPolicy } from "./policy.js";

/** One acceptable way to pay the challenge. */
export interface Challenge {
  scheme: string;
  network: string;
  /** The quoted amount in the asset's atomic units, e.g. 10,000 for 0.01 USDC (6 decimals). */
  amountAtomic: bigint;
  payee: string;
  asset: string;
  maxTimeoutSeconds?: number;
}

/** The result of one unpaid read. */
export interface InspectResult {
  challenge: Challenge;
  /** How many `accepts` entries the challenge carried. */
  acceptsCount: number;
  /** Every network the challenge offered, in the server's order. */
  offerNetworks: string[];
  /** Where the selected terms came from. */
  source: "header" | "body";
  /** The HTTP method that produced the 402. */
  method: "POST" | "GET";
  /** The HTTP status, always 402 for a successful read. */
  status: number;
  /** The URL that was inspected, after `fetch` normalisation. */
  url: string;
}

export class InspectError extends Error {
  readonly code = "inspect_failed";
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(`inspect: ${message}`);
    this.name = "InspectError";
    this.status = status;
  }
}

export interface ReadChallengeOptions {
  /** Injectable fetch so tests stay offline. Defaults to the process `fetch`. */
  fetch?: typeof globalThis.fetch;
  /** Prefer an offer on this CAIP-2 network. `confirm` passes the policy's network. */
  network?: string;
  /** Prefer an offer settling this asset. `confirm` passes the policy's asset. */
  asset?: string;
  /** Abort a slow server instead of hanging the first run. */
  timeoutMs?: number;
}

const BASE = "eip155:8453";
const DEFAULT_TIMEOUT_MS = 15_000;

const HEADER_NAMES = ["payment-required", "x-payment-required"];

function initializeBody(): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "paystage-mcp-pay-inspect", version: "0.1.0" },
    },
  });
}

/** POST is the MCP handshake; GET is the fallback for a plain x402 resource. */
function requestInit(method: "POST" | "GET", timeoutMs: number): RequestInit {
  const headers: Record<string, string> = {
    accept: "application/json, text/event-stream",
    "user-agent": "paystage-mcp-pay-inspect/0.1.0",
  };
  if (method === "POST") {
    headers["content-type"] = "application/json";
  }
  return {
    method,
    headers,
    ...(method === "POST" ? { body: initializeBody() } : {}),
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  };
}

/** Base64 is the wire form; plain JSON is accepted too, because a proxy may re-serialise the header. */
function decodeHeader(raw: string): unknown {
  const value = raw.trim();
  if (value.startsWith("{")) return JSON.parse(value);
  const decoded = Buffer.from(value, "base64").toString("utf8");
  return JSON.parse(decoded);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function toRequirement(value: unknown): Challenge | null {
  const entry = asRecord(value);
  if (entry === null) return null;
  const amount = entry.amount ?? entry.maxAmountRequired;
  const payee = entry.payTo;
  const network = entry.network;
  const scheme = entry.scheme;
  if (typeof amount !== "string" || !/^\d+$/.test(amount)) return null;
  if (typeof payee !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(payee)) return null;
  if (typeof network !== "string" || network.length === 0) return null;
  if (typeof scheme !== "string" || scheme.length === 0) return null;
  const timeout = entry.maxTimeoutSeconds;
  return {
    scheme,
    network,
    amountAtomic: BigInt(amount),
    payee,
    asset: typeof entry.asset === "string" ? entry.asset : "",
    ...(typeof timeout === "number" && Number.isFinite(timeout)
      ? { maxTimeoutSeconds: timeout }
      : {}),
  };
}

/**
 * Pick the offer a human is confirming.
 *
 * The policy's network and asset are the strongest signal, because the proxy will refuse any other
 * offer they name. Without them, Base is the default this package documents; otherwise the first
 * readable offer wins. Every offered network is returned so a multi-chain challenge is visible.
 */
function selectRequirement(
  accepts: unknown[],
  options: { network?: string; asset?: string },
): { challenge: Challenge; offerNetworks: string[] } {
  const parsed = accepts.map(toRequirement).filter((entry): entry is Challenge => entry !== null);
  const offerNetworks = parsed.map((entry) => entry.network);
  if (parsed.length === 0) {
    throw new InspectError("the 402 challenge carries no readable payment requirement");
  }

  let candidates = parsed;
  if (options.network !== undefined) {
    candidates = candidates.filter((entry) => entry.network === options.network);
    if (candidates.length === 0) {
      throw new InspectError(
        `the challenge offers no payment on ${options.network} (offered: ${offerNetworks.join(", ") || "none"})`,
      );
    }
  }
  if (options.asset !== undefined) {
    candidates = candidates.filter(
      (entry) => entry.asset.toLowerCase() === options.asset!.toLowerCase(),
    );
    if (candidates.length === 0) {
      throw new InspectError(
        `the challenge offers no payment settling ${options.asset} (offered: ${offerNetworks.join(", ") || "none"})`,
      );
    }
  }
  if (options.network === undefined && options.asset === undefined) {
    const base = candidates.filter((entry) => entry.network === BASE);
    if (base.length > 0) candidates = base;
  }

  return { challenge: candidates[0], offerNetworks };
}

function challengeFromDocument(
  document: unknown,
  options: { network?: string; asset?: string },
): { challenge: Challenge; acceptsCount: number; offerNetworks: string[] } | null {
  const root = asRecord(document);
  if (root === null) return null;
  const accepts = root.accepts;
  if (!Array.isArray(accepts) || accepts.length === 0) return null;
  const selected = selectRequirement(accepts, options);
  return { ...selected, acceptsCount: accepts.length };
}

function decodeResponse(
  response: Response,
  bodyText: string,
  options: { network?: string; asset?: string },
): { challenge: Challenge; acceptsCount: number; offerNetworks: string[]; source: "header" | "body" } | null {
  for (const name of HEADER_NAMES) {
    const raw = response.headers.get(name);
    if (raw === null || raw.length === 0) continue;
    try {
      const parsed = challengeFromDocument(decodeHeader(raw), options);
      if (parsed !== null) return { ...parsed, source: "header" };
    } catch (error) {
      // A header we cannot decode is not evidence, so try the body — but a semantic refusal
      // ("no offer on the policy's network") is the answer, not a parse failure to hide.
      if (error instanceof InspectError) throw error;
    }
  }
  if (bodyText.length > 0) {
    try {
      const parsed = challengeFromDocument(JSON.parse(bodyText), options);
      if (parsed !== null) return { ...parsed, source: "body" };
    } catch (error) {
      if (error instanceof InspectError) throw error;
    }
  }
  return null;
}

/**
 * Read the unpaid 402 from `url`. No payment header is sent, so this cannot sign or settle anything.
 *
 * The MCP `initialize` POST is tried first; a server that answers 405/404 to it may still charge a
 * plain GET, so GET is tried second. A response that is not 402 is reported by status rather than
 * guessed at.
 */
export async function readChallenge(
  url: string,
  options: ReadChallengeOptions = {},
): Promise<InspectResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const target = new URL(url).toString();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const failures: string[] = [];

  for (const method of ["POST", "GET"] as const) {
    let response: Response;
    try {
      response = await fetchImpl(target, requestInit(method, timeoutMs));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new InspectError(`${method} ${target} failed before a challenge was read: ${message}`);
    }

    if (response.status !== 402) {
      failures.push(`${method} ${response.status}`);
      // A POST that is not 404/405 is the MCP handshake's own answer (a free initialize, an auth
      // wall, a server error). A GET challenge would be a different exchange, so do not present it
      // as the terms the proxy will meet. GET is a fallback only for a plain x402 resource.
      if (method === "POST" && response.status !== 404 && response.status !== 405) break;
      continue;
    }

    const bodyText = await response.text().catch(() => "");
    const decoded = decodeResponse(response, bodyText, options);
    if (decoded === null) {
      failures.push(`${method} 402 without a readable challenge`);
      continue;
    }
    return {
      ...decoded,
      method,
      status: response.status,
      url: target,
    };
  }

  throw new InspectError(
    `no 402 challenge was read from ${target} (${failures.join("; ")}). ` +
      "If the server charges only after a paid handshake, this read-only step cannot see the terms; " +
      "fill allowed_pay_to by hand from the server's published terms.",
  );
}

/** The four facts the first run shows, in a fixed order so two runs are diffable. */
export function formatInspection(result: InspectResult): string {
  const { challenge } = result;
  const offers =
    result.offerNetworks.length > 1
      ? `offers: ${result.acceptsCount} (selected ${challenge.network} of ${result.offerNetworks.join(", ")})`
      : `offers: ${result.acceptsCount}`;
  return [
    `payee: ${challenge.payee}`,
    `amount: ${challenge.amountAtomic.toString()} atomic`,
    `scheme: ${challenge.scheme}`,
    `network: ${challenge.network}`,
    `asset: ${challenge.asset || "(none)"}`,
    offers,
    `source: ${result.source} (${result.method} ${result.status})`,
  ].join("\n") + "\n";
}

export interface ConfirmOptions {
  url: string;
  policyPath: string;
  fetch?: typeof globalThis.fetch;
  /** Called after the challenge is read and before the policy file is touched. */
  onInspect?: (result: InspectResult) => void | Promise<void>;
  timeoutMs?: number;
}

export interface ConfirmResult {
  payee: string;
  policyPath: string;
  added: boolean;
  inspection: InspectResult;
}

/**
 * Print, then write. The policy is parsed before the challenge is read and the payee is added only
 * after `onInspect` has run; a printer that throws leaves the file byte-for-byte unchanged.
 */
export async function confirmPayee(options: ConfirmOptions): Promise<ConfirmResult> {
  // Validate before the network call, so a typo in the policy cannot be discovered halfway through
  // a confirmation that has already printed a payee.
  const policy: McpPayPolicy = await loadPolicyFile(options.policyPath);
  const inspection = await readChallenge(options.url, {
    fetch: options.fetch,
    network: policy.network,
    asset: policy.asset,
    timeoutMs: options.timeoutMs,
  });
  if (options.onInspect) await options.onInspect(inspection);

  const result = await addPayeeToPolicy(options.policyPath, inspection.challenge.payee);
  return { ...result, inspection };
}

/**
 * Add one payee to `allowed_pay_to` in place. Everything else in the document is preserved, and a
 * payee already present (case-insensitively) is a no-op rather than a duplicate.
 */
export async function addPayeeToPolicy(
  policyPath: string,
  payee: string,
): Promise<{ payee: string; policyPath: string; added: boolean }> {
  if (!/^0x[0-9a-fA-F]{40}$/.test(payee)) {
    throw new InspectError(`refusing to add a payee that is not a 20-byte 0x address: ${payee}`);
  }

  let text: string;
  try {
    text = await readFile(policyPath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new InspectError(`cannot read ${policyPath}: ${message}`);
  }
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new InspectError(`${policyPath} is not valid JSON: ${message}`);
  }
  const root = asRecord(document);
  if (root === null) throw new InspectError(`${policyPath} is not a JSON object`);

  // Parse after the read and before the write: an invalid policy is never "fixed" by confirmation.
  parsePolicy(root);

  const current = root.allowed_pay_to;
  const list = current === undefined ? [] : current;
  if (!Array.isArray(list)) {
    throw new InspectError(`${policyPath}: allowed_pay_to must be an array`);
  }
  const exists = list.some(
    (entry) => typeof entry === "string" && entry.toLowerCase() === payee.toLowerCase(),
  );
  if (exists) return { payee, policyPath, added: false };

  root.allowed_pay_to = [...list, payee];
  const next = `${JSON.stringify(root, null, 2)}\n`;

  // Write a sibling then rename, so a crash cannot leave a half-written policy that the proxy would
  // read on the next start. The temporary name is derived from the target, never a shared /tmp path.
  const temporary = join(
    dirname(policyPath),
    `.${basename(policyPath)}.${process.pid}.${randomUUID()}.tmp`,
  );
  try {
    await writeFile(temporary, next, "utf8");
    await rename(temporary, policyPath);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    const message = error instanceof Error ? error.message : String(error);
    throw new InspectError(`cannot write ${policyPath}: ${message}`);
  }
  return { payee, policyPath, added: true };
}

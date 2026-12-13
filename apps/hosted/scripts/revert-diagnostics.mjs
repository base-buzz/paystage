#!/usr/bin/env node
// Failure diagnostics for the paid e2e (#1072).
//
// The job used to say `invalid_exact_evm_transaction_failed` and nothing else: a bare
// "execution reverted" names neither the reason nor which address did what. This module turns a
// failed payment into three facts that fit in one line:
//
//   payer address | authorization.from | tx sender
//
// and, where the chain will tell us, the decoded revert reason. It is deliberately side-effect
// free except for the explicit `simulate*` / `resolve*` helpers, so the formatting can be tested
// without a key, a network or a transaction.
//
// SECURITY: only public data is handled here — an address, the signed authorization the client
// already sent, and the facilitator's error body. No private key ever enters this module.

import {
  decodeErrorResult,
  encodeFunctionData,
  parseAbi,
  parseSignature,
  recoverTypedDataAddress,
} from "viem";

const TRANSFER_WITH_AUTHORIZATION_ABI = parseAbi([
  "function transferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)",
]);

const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

const ERROR_ABI = [
  { type: "error", name: "Error", inputs: [{ name: "message", type: "string" }] },
  { type: "error", name: "Panic", inputs: [{ name: "code", type: "uint256" }] },
];

/** The literal used whenever a field could not be read. Never omit a field; a missing value is `unknown`. */
export const UNKNOWN = "unknown";

/** Decode a base64 payment-signature header (v2 `PAYMENT-SIGNATURE`, v1 `X-PAYMENT`). */
export function decodePaymentSignatureHeader(value) {
  if (typeof value !== "string" || value.length === 0) return null;
  try {
    const normalised = value.replace(/-/g, "+").replace(/_/g, "/");
    const parsed = JSON.parse(Buffer.from(normalised, "base64").toString("utf8"));
    return parsed && typeof parsed === "object" && parsed.payload ? parsed : null;
  } catch {
    return null;
  }
}

function shortAddress(value) {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value) ? value : UNKNOWN;
}

function sameAddress(a, b) {
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    /^0x[0-9a-fA-F]{40}$/.test(a) &&
    /^0x[0-9a-fA-F]{40}$/.test(b) &&
    a.toLowerCase() === b.toLowerCase()
  );
}

/**
 * Recover the signer of an EIP-3009 authorization. Returns `{address}` or `{error}`.
 * The recovered address is public — it is the payer identity the signature proves.
 */
export async function recoverAuthorizationSigner(payment) {
  const payload = payment?.payload;
  const auth = payload?.authorization;
  const accepted = payment?.accepted;
  if (!auth || !accepted || typeof payload.signature !== "string") {
    return { error: "no authorization/signature in the payment payload" };
  }
  try {
    const chainId = Number(String(accepted.network || "").split(":")[1]);
    const address = await recoverTypedDataAddress({
      domain: {
        name: accepted.extra?.name ?? "USDC",
        version: accepted.extra?.version ?? "2",
        chainId,
        verifyingContract: accepted.asset,
      },
      types: EIP3009_TYPES,
      primaryType: "TransferWithAuthorization",
      message: {
        from: auth.from,
        to: auth.to,
        value: BigInt(auth.value),
        validAfter: BigInt(auth.validAfter),
        validBefore: BigInt(auth.validBefore),
        nonce: auth.nonce,
      },
      signature: payload.signature,
    });
    return { address };
  } catch (error) {
    return { error: error && error.message ? error.message : String(error) };
  }
}

/** Split a 65-byte ECDSA signature into the (v, r, s) the EIP-3009 contract expects. */
export function splitSignature(signature) {
  try {
    const parsed = parseSignature(signature);
    if (parsed.v === undefined) return null;
    return { v: Number(parsed.v), r: parsed.r, s: parsed.s };
  } catch {
    return null;
  }
}

/** Calldata for `transferWithAuthorization(...)`, the exact call the facilitator submits. */
export function buildTransferWithAuthorizationData(authorization, signature) {
  const split = splitSignature(signature);
  if (!split) return null;
  try {
    return encodeFunctionData({
      abi: TRANSFER_WITH_AUTHORIZATION_ABI,
      functionName: "transferWithAuthorization",
      args: [
        authorization.from,
        authorization.to,
        BigInt(authorization.value),
        BigInt(authorization.validAfter),
        BigInt(authorization.validBefore),
        authorization.nonce,
        split.v,
        split.r,
        split.s,
      ],
    });
  } catch {
    return null;
  }
}

/**
 * Decode revert data into a readable reason.
 *
 * `Error(string)` and `Panic(uint256)` are decoded; any other selector is reported as raw hex,
 * because inventing a name for an unknown custom error is worse than showing the bytes.
 */
export function decodeRevertData(data) {
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]*$/.test(data) || data.length < 10) {
    return UNKNOWN;
  }
  try {
    const decoded = decodeErrorResult({ abi: ERROR_ABI, data });
    if (decoded.errorName === "Error") return `Error(string): ${decoded.args?.[0]}`;
    if (decoded.errorName === "Panic") return `Panic(uint256): code ${decoded.args?.[0]}`;
    return `custom error ${decoded.errorName}`;
  } catch {
    // Not one of the two standard shapes: keep the bytes, they are still evidence.
    return `raw revert data ${data}`;
  }
}

/**
 * Pull revert bytes out of the many shapes a JSON-RPC client or provider wraps them in.
 */
export function extractRevertHex(error) {
  const queue = [error];
  const seen = new Set();
  let messageFallback = null;
  while (queue.length > 0 && seen.size < 32) {
    const value = queue.shift();
    if (value === null || value === undefined || seen.has(value)) continue;
    if (typeof value === "string") {
      // Prefer the revert bytes: they can be decoded, while the message is a generic label.
      if (/^0x[0-9a-fA-F]{8,}$/.test(value)) return value;
      if (!messageFallback && /execution reverted/i.test(value)) messageFallback = value;
      continue;
    }
    if (typeof value !== "object") continue;
    seen.add(value);
    for (const key of ["data", "error", "cause", "info", "originalError", "body", "details"]) {
      if (key in value) queue.push(value[key]);
    }
  }
  return messageFallback;
}

/**
 * Decode a revert from an arbitrary string: a raw hex blob, a JSON-RPC error, or an
 * `execution reverted: ...` message. This is how the facilitator's error body is read.
 */
export function decodeRevertFromText(value) {
  if (typeof value !== "string" || value.length === 0) return UNKNOWN;
  const hex = value.match(/0x[0-9a-fA-F]{8,}/);
  if (hex) {
    const decoded = decodeRevertData(hex[0]);
    if (decoded !== UNKNOWN) return decoded;
  }
  const message = value.match(/execution reverted[^"\\}]*/i);
  if (message) return message[0].trim();
  return UNKNOWN;
}

/**
 * The one line the done-when asks for: payer address, the authorization's `from`, and the tx
 * sender, together, so a mismatch is visible without reading three separate lines.
 */
export function formatIdentityLine({ payer, authorizationFrom, txSender } = {}) {
  const payerText = shortAddress(payer);
  const fromText = shortAddress(authorizationFrom);
  const senderText = shortAddress(txSender);
  const match = sameAddress(fromText, senderText)
    ? "yes"
    : fromText === UNKNOWN || senderText === UNKNOWN
      ? UNKNOWN
      : "no";
  return (
    `IDENTITY: payer address=${payerText} | authorization.from=${fromText} | ` +
    `tx sender=${senderText} | sender==authorization.from: ${match}`
  );
}

/** Format a decoded authorization, including the recovered signer, for the diagnostics block. */
export function formatAuthorization(payment, recovered) {
  const auth = payment?.payload?.authorization;
  if (!auth) {
    return [
      `authorization.from: ${UNKNOWN}`,
      `authorization.to: ${UNKNOWN}`,
      `authorization.value: ${UNKNOWN}`,
      `signature recovered signer: ${UNKNOWN} (no payment payload captured)`,
    ];
  }
  const signer =
    recovered && recovered.address ? recovered.address : `${UNKNOWN} (${recovered?.error ?? "not recovered"})`;
  const matches = sameAddress(signer, auth.from) ? "yes" : "no";
  return [
    `authorization.from: ${shortAddress(auth.from)}`,
    `authorization.to: ${shortAddress(auth.to)}`,
    `authorization.value: ${auth.value} (nonce ${auth.nonce})`,
    `signature recovered signer: ${signer} | matches authorization.from: ${matches}`,
  ];
}

function formatSimulation(simulation) {
  if (!simulation) return `eth_call simulation before submit: ${UNKNOWN} (not run)`;
  if (simulation.status === "success") {
    return "eth_call simulation before submit: succeeded — no revert to decode";
  }
  if (simulation.status === "reverted") {
    return `eth_call simulation before submit: REVERTED — ${simulation.reason}`;
  }
  return `eth_call simulation before submit: ${UNKNOWN} (${simulation.reason ?? "rpc unavailable"})`;
}

/**
 * Assemble the block printed on any paid-e2e failure.
 *
 * Every field is printed even when it is `unknown`; the hypothesis is stated explicitly because
 * the operator should not have to re-derive EIP-3009 semantics from an error string.
 */
export function formatFailureDiagnostics({
  failure,
  payer,
  payment = null,
  recovered = null,
  txSender = { address: null, source: UNKNOWN },
  simulation = null,
  facilitatorBody = null,
  facilitatorHeader = null,
} = {}) {
  const auth = payment?.payload?.authorization;
  const senderAddress = txSender?.address ?? null;
  const senderSource = txSender?.source ?? UNKNOWN;
  const senderLine =
    senderAddress === null
      ? `tx sender: ${UNKNOWN} (no transaction hash in the failure)`
      : `tx sender: ${shortAddress(senderAddress)} (${senderSource})`;

  const recoveredAddress = recovered?.address ?? null;
  const signerMatches = sameAddress(recoveredAddress, auth?.from);
  const mismatch =
    sameAddress(auth?.from, senderAddress) === false
      ? "YES"
      : auth?.from && senderAddress
        ? "NO"
        : UNKNOWN;

  const lines = [
    "==== paid-e2e failure diagnostics ====",
    `failure: ${failure ?? UNKNOWN}`,
    `payer address: ${shortAddress(payer)}`,
    ...formatAuthorization(payment, recovered),
    senderLine,
    formatIdentityLine({
      payer,
      authorizationFrom: auth?.from ?? null,
      txSender: senderAddress,
    }),
    `TOP HYPOTHESIS: sender != authorization.from — ${mismatch}. ` +
      "For EIP-3009 transferWithAuthorization the submitter need not be `from`; anyone may submit a valid " +
      "signature, so a mismatch is expected and is not by itself the revert cause.",
    `signature check: recovered=${recoveredAddress ?? UNKNOWN} authorization.from=${auth?.from ?? UNKNOWN} ` +
      `matches=${signerMatches ? "yes" : "no"}`,
    formatSimulation(simulation),
  ];

  if (facilitatorHeader !== null && facilitatorHeader !== undefined) {
    lines.push(
      `facilitator settle response (decoded): ${JSON.stringify(facilitatorHeader)}`,
    );
    const bodyRevert = decodeRevertFromText(JSON.stringify(facilitatorHeader));
    if (bodyRevert !== UNKNOWN) lines.push(`facilitator decoded revert: ${bodyRevert}`);
  }
  if (facilitatorBody !== null && facilitatorBody !== undefined) {
    const bodyText =
      typeof facilitatorBody === "string" ? facilitatorBody : JSON.stringify(facilitatorBody);
    lines.push(`facilitator error body (verbatim): ${bodyText}`);
    const bodyRevert = decodeRevertFromText(bodyText);
    if (bodyRevert !== UNKNOWN) lines.push(`facilitator decoded revert: ${bodyRevert}`);
  }
  lines.push("==== end paid-e2e failure diagnostics ====");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Network helpers. Small, injectable, and never required by the formatting tests.
// ---------------------------------------------------------------------------------------------

/** A JSON-RPC call. Returns `{result}` or throws with the provider's error attached verbatim. */
export async function rpcCall(rpcUrl, method, params, fetchImpl = fetch) {
  const res = await fetchImpl(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json();
  if (json.error) {
    const error = new Error(json.error.message ?? "json-rpc error");
    error.data = json.error.data;
    error.error = json.error;
    throw error;
  }
  return json.result;
}

/**
 * Simulate the exact EIP-3009 call before it is submitted. Any address may be the `from` of the
 * *call*; the authorization's `from` is what the token checks. The sender is the payer here only
 * because a simulation has no facilitator receipt to point at.
 */
export async function simulateTransferWithAuthorization({
  rpcUrl,
  payment,
  from,
  fetchImpl = fetch,
} = {}) {
  const auth = payment?.payload?.authorization;
  const signature = payment?.payload?.signature;
  if (!auth || !signature) return { status: "unavailable", reason: "no authorization/signature" };
  const data = buildTransferWithAuthorizationData(auth, signature);
  if (!data) return { status: "unavailable", reason: "signature is not a 65-byte ECDSA signature" };
  try {
    await rpcCall(
      rpcUrl,
      "eth_call",
      [{ from: from || auth.from, to: payment.accepted.asset, data }, "latest"],
      fetchImpl,
    );
    return { status: "success" };
  } catch (error) {
    const hex = extractRevertHex(error);
    const reason = typeof hex === "string" && hex.startsWith("0x")
      ? decodeRevertData(hex)
      : typeof hex === "string"
        ? hex
        : (error && error.message) || UNKNOWN;
    return { status: "reverted", reason };
  }
}

/** Read the sender of a transaction, or `{address:null}` when the hash is not known/found. */
export async function resolveTxSender({ rpcUrl, txHash, fetchImpl = fetch } = {}) {
  if (!txHash) return { address: null, source: UNKNOWN };
  try {
    const tx = await rpcCall(rpcUrl, "eth_getTransactionByHash", [txHash], fetchImpl);
    if (tx && tx.from) {
      return { address: tx.from, source: `transaction ${txHash}` };
    }
    return { address: null, source: `${UNKNOWN} (transaction ${txHash} not found)` };
  } catch (error) {
    return { address: null, source: `${UNKNOWN} (rpc error reading ${txHash}: ${error?.message ?? error})` };
  }
}

/**
 * Replay a mined transaction with `eth_call` at its own block to recover the revert reason the
 * receipt does not carry. Returns `{status, reason}`.
 */
export async function replayRevertedTransaction({ rpcUrl, txHash, fetchImpl = fetch } = {}) {
  if (!txHash) return { status: "unavailable", reason: "no transaction hash" };
  let tx;
  try {
    tx = await rpcCall(rpcUrl, "eth_getTransactionByHash", [txHash], fetchImpl);
  } catch (error) {
    return { status: "unavailable", reason: `cannot read transaction: ${error?.message ?? error}` };
  }
  if (!tx || !tx.to || !tx.input) {
    return { status: "unavailable", reason: "transaction not found or has no calldata" };
  }
  try {
    await rpcCall(
      rpcUrl,
      "eth_call",
      [
        {
          from: tx.from,
          to: tx.to,
          data: tx.input,
          ...(tx.value && tx.value !== "0x0" ? { value: tx.value } : {}),
        },
        tx.blockNumber ?? "latest",
      ],
      fetchImpl,
    );
    return { status: "success", reason: "replay succeeded (the failure was not a deterministic revert)" };
  } catch (error) {
    const hex = extractRevertHex(error);
    return {
      status: "reverted",
      reason:
        typeof hex === "string" && hex.startsWith("0x")
          ? decodeRevertData(hex)
          : typeof hex === "string"
            ? hex
            : (error && error.message) || UNKNOWN,
    };
  }
}

/** Find a transaction hash in a settle response, header, body or error string. */
export function findTransactionHash(value) {
  if (value === null || value === undefined) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const match = text.match(/0x[0-9a-fA-F]{64}/);
  return match ? match[0] : null;
}

#!/usr/bin/env node
/**
 * Does Base Sepolia have the RIP-7212 P256VERIFY precompile? Ask it, do not infer.
 *
 * An absent precompile and a working one both leave `eth_getCode(0x100)` empty, so the only
 * honest probe is a known-good P-256 signature: the precompile must return exactly 32 bytes
 * ending in 1. A corrupted s must return empty (invalid), not 1.
 *
 *   node packages/session-key-contract/scripts/p256-base-sepolia.mjs [rpc-url]
 *
 * Writes nothing; prints JSON. Exit 0 when the precompile answered 1, 1 when it did not.
 */
import crypto from "node:crypto";

const RPC = process.argv[2] ?? "https://sepolia.base.org";
const PRECOMPILE = "0x0000000000000000000000000000000000000100";
const MESSAGE = "paystage session-key-contract #560 P-256 probe";

const b64u = (s) => Buffer.from(s, "base64url");
const hex = (b) => `0x${Buffer.from(b).toString("hex")}`;

const message = Buffer.from(MESSAGE);
const digest = crypto.createHash("sha256").update(message).digest();
const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = publicKey.export({ format: "jwk" });
const [x, y] = [b64u(jwk.x), b64u(jwk.y)];
const sig = crypto.sign("sha256", message, { key: privateKey, dsaEncoding: "ieee-p1363" });
const [r, s] = [sig.subarray(0, 32), sig.subarray(32, 64)];
const corrupt = Buffer.from(s);
corrupt[31] ^= 0x01;

const input = (rr) => hex(Buffer.concat([digest, r, rr, x, y]));

async function rpc(method, params) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return res.json();
}

const [chainId, block, good, bad, code] = await Promise.all([
  rpc("eth_chainId", []),
  rpc("eth_blockNumber", []),
  rpc("eth_call", [{ to: PRECOMPILE, data: input(s) }, "latest"]),
  rpc("eth_call", [{ to: PRECOMPILE, data: input(corrupt) }, "latest"]),
  rpc("eth_getCode", [PRECOMPILE, "latest"]),
]);

const result = {
  probe: "rip7212-p256verify-base-sepolia",
  read_at: new Date().toISOString(),
  rpc: RPC,
  chain_id: Number.parseInt(chainId.result ?? "0x0", 16),
  block: Number.parseInt(block.result ?? "0x0", 16),
  precompile: PRECOMPILE,
  precompile_code: code.result,
  known_good: good.result,
  corrupt_signature: bad.result,
  present: good.result === `0x${"0".repeat(63)}1` && (bad.result === "0x" || bad.result === null),
  vector: {
    message: MESSAGE,
    digest: hex(digest),
    r: hex(r),
    s: hex(s),
    x: hex(x),
    y: hex(y),
  },
};

console.log(JSON.stringify(result, null, 2));
process.exit(result.present ? 0 : 1);

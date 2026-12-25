#!/usr/bin/env node
/**
 * #1352 / #1375 — probe a Base payer's account type and EIP-7702 account keys.
 *
 *   node scripts/probe-payer-types.mjs [--out file] [--rpc URL] [--write] [0x… …]
 *
 * For each address:
 *   - `eth_getCode` decides EOA / EIP-7702-delegated EOA / contract. A 7702 designator is
 *     `0xef0100` + the 20-byte delegate address (23 bytes).
 *   - For a delegate that implements Calibur's key management (the registry records which
 *     delegate does), it calls `keyCount()`, `keyAt(i)` for every extra key, and
 *     `getKeySettings(keyHash)` for each key plus the root key (`bytes32(0)`).
 *   - keyHash is `keccak256(abi.encode(keyType, keccak256(publicKey)))` (Calibur's KeyLib.hash).
 *   - Settings packs the hook in the low 20 bytes, expiration in bytes 20–24 (0 = never),
 *     and isAdmin in byte 25. `ROOT_KEY_SETTINGS` is `1 << 200`.
 *
 * It never infers a root key from a failed or absent keyCount: a delegate that exposes no
 * key management is `unreadable`, not `root-key-only`. It also never labels a 7702 account
 * with extra keys unsafe — the key list is a state, not a verdict.
 *
 * The default output is the committed snapshot `apps/console/src/lib/payer-types.generated.json`;
 * without `--write` the JSON is printed to stdout. Exit 0 ok · 1 a read failed · 2 usage/RPC.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeFunctionResult,
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
} from "viem";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY_PATH = resolve(ROOT, "apps/console/src/lib/payer-registry.json");
const DEFAULT_OUT = resolve(ROOT, "apps/console/src/lib/payer-types.generated.json");
const DEFAULT_RPC = process.env.BASE_RPC_URL || "https://mainnet.base.org";
const ZERO_HASH = `0x${"0".repeat(64)}`;
const ROOT_KEY_HASH = ZERO_HASH;

export const KEY_ABI = [
  {
    type: "function",
    name: "keyCount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "keyAt",
    stateMutability: "view",
    inputs: [{ name: "i", type: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "keyType", type: "uint8" },
          { name: "publicKey", type: "bytes" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "getKeySettings",
    stateMutability: "view",
    inputs: [{ name: "keyHash", type: "bytes32" }],
    outputs: [{ name: "", type: "uint256" }],
  },
];

export const KEY_TYPES = ["P256", "WebAuthnP256", "Secp256k1"];

export async function jsonRpc(url, method, params, { fetchImpl = fetch, timeoutMs = 20000 } = {}) {
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`RPC ${method}: HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`RPC ${method}: ${body.error.message ?? JSON.stringify(body.error)}`);
  return body.result;
}

/** Settings is a uint256: hook (20 bytes) | expiration (5 bytes) | isAdmin (1 byte) | unused. */
export function decodeSettings(value) {
  const v = BigInt(value);
  const expirationUnix = Number((v >> 160n) & 0xFFFFFFFFFFn);
  const isAdmin = ((v >> 200n) & 0xFFn) !== 0n;
  const hookBits = v & ((1n << 160n) - 1n);
  return {
    isAdmin,
    expirationUnix,
    expiration: expirationUnix === 0 ? null : new Date(expirationUnix * 1000).toISOString().replace(/\.000Z$/, "Z"),
    hook: hookBits === 0n ? null : `0x${hookBits.toString(16).padStart(40, "0")}`,
  };
}

export function keyHashFor(keyTypeCode, publicKey) {
  return keccak256(
    encodeAbiParameters(
      [{ type: "uint8" }, { type: "bytes32" }],
      [keyTypeCode, keccak256(publicKey)],
    ),
  );
}

function parseRegistry() {
  return JSON.parse(readFileSync(REGISTRY_PATH, "utf8"));
}

/**
 * Probe one address using a caller-supplied `call(method, params)` so tests can drive it
 * with encoded fixture responses and no network.
 */
export async function probePayerType(address, { call, readAt = new Date().toISOString(), registry } = {}) {
  const clean = address.toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(clean)) throw new Error(`not an EVM address: ${address}`);
  if (typeof call !== "function") throw new Error("probePayerType needs a call(method, params) function");
  const reg = registry ?? parseRegistry();

  const code = String(await call("eth_getCode", [clean, "latest"]) ?? "0x").toLowerCase();
  const base = {
    address: clean,
    role: reg.topPayers?.[clean]?.role,
    kind: "eoa",
    delegate: null,
    delegateName: null,
    delegateVerified: null,
    contractName: null,
    contractVerified: null,
    keyCount: null,
    keys: [],
    rootKey: null,
    keyState: "not-applicable",
    readAt,
  };

  if (/^0xef0100[0-9a-f]{40}$/.test(code)) {
    const delegate = `0x${code.slice(8, 48)}`;
    const entry = reg.delegates?.[delegate] ?? null;
    const record = {
      ...base,
      kind: "eip7702",
      delegate,
      delegateName: entry?.label ?? null,
      delegateVerified: entry?.verified ?? null,
    };

    // Only read the key list when the delegate is known to implement Calibur's key management.
    // Calling keyCount on an arbitrary 7702 delegate could read a different function's storage.
    if (entry?.keyManagement !== "calibur") {
      return { ...record, keyState: "unreadable" };
    }

    let keyCount;
    try {
      const data = encodeFunctionData({ abi: KEY_ABI, functionName: "keyCount" });
      const result = await call("eth_call", [{ to: clean, data }, "latest"]);
      keyCount = Number(decodeFunctionResult({ abi: KEY_ABI, functionName: "keyCount", data: result }));
    } catch {
      return { ...record, keyState: "unreadable" };
    }

    const keys = [];
    for (let index = 0; index < keyCount; index += 1) {
      const keyAtData = encodeFunctionData({ abi: KEY_ABI, functionName: "keyAt", args: [BigInt(index)] });
      const keyAtResult = await call("eth_call", [{ to: clean, data: keyAtData }, "latest"]);
      const decoded = decodeFunctionResult({ abi: KEY_ABI, functionName: "keyAt", data: keyAtResult });
      const keyTypeCode = Number(Array.isArray(decoded) ? decoded[0] : decoded.keyType);
      const publicKey = Array.isArray(decoded) ? decoded[1] : decoded.publicKey;
      const keyHash = keyHashFor(keyTypeCode, publicKey);
      const settingsData = encodeFunctionData({
        abi: KEY_ABI,
        functionName: "getKeySettings",
        args: [keyHash],
      });
      const settingsResult = await call("eth_call", [{ to: clean, data: settingsData }, "latest"]);
      const settingsValue = decodeFunctionResult({
        abi: KEY_ABI,
        functionName: "getKeySettings",
        data: settingsResult,
      });
      const settings = decodeSettings(settingsValue);
      keys.push({
        index,
        keyType: KEY_TYPES[keyTypeCode] ?? `KeyType(${keyTypeCode})`,
        keyTypeCode,
        publicKey,
        keyHash,
        isAdmin: settings.isAdmin,
        expiration: settings.expiration,
        hook: settings.hook,
      });
    }

    let rootKey = null;
    try {
      const rootData = encodeFunctionData({
        abi: KEY_ABI,
        functionName: "getKeySettings",
        args: [ROOT_KEY_HASH],
      });
      const rootResult = await call("eth_call", [{ to: clean, data: rootData }, "latest"]);
      const rootValue = decodeFunctionResult({
        abi: KEY_ABI,
        functionName: "getKeySettings",
        data: rootResult,
      });
      const settings = decodeSettings(rootValue);
      rootKey = {
        isAdmin: settings.isAdmin,
        expiration: settings.expiration,
        note: "the account itself (its own EOA key)",
        hook: settings.hook,
        settings: `0x${BigInt(rootValue).toString(16).padStart(64, "0")}`,
      };
    } catch {
      rootKey = null;
    }

    return {
      ...record,
      keyCount,
      keys,
      rootKey,
      keyState: keyCount === 0 ? "root-key-only" : "extra-keys",
    };
  }

  if (code === "0x" || code === "" || code === "0x0") {
    return base;
  }

  const contract = reg.contracts?.[clean] ?? null;
  return {
    ...base,
    kind: "contract",
    contractName: contract?.label ?? null,
    contractVerified: contract?.verified ?? null,
  };
}

/** Build the snapshot object for a list of addresses, preserving the order given. */
export async function buildSnapshot(addresses, { rpcUrl = DEFAULT_RPC, measuredAt = new Date().toISOString(), fetchImpl = fetch, call } = {}) {
  const registry = parseRegistry();
  const callFn = call ?? (async (method, params) => jsonRpc(rpcUrl, method, params, { fetchImpl }));
  const payers = [];
  for (const address of addresses) {
    payers.push(await probePayerType(address, { call: callFn, readAt: measuredAt, registry }));
  }
  return {
    schema: "paystage-payer-types/v1",
    measuredAt,
    chain: "eip155:8453",
    rpc: call ? "injected-call" : rpcUrl,
    source:
      "eth_getCode, keyCount(), keyAt(i) and getKeySettings(keyHash) over Base mainnet RPC; payer roles from R414, delegate identities from R421/R439, frames payer keys measured in R451",
    payerRecords: payers,
  };
}

function parseArgs(argv) {
  const out = { write: false, out: DEFAULT_OUT, rpcUrl: DEFAULT_RPC, measuredAt: new Date().toISOString(), addresses: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--write") out.write = true;
    else if (arg === "--out") out.out = resolve(argv[++i]);
    else if (arg === "--rpc") out.rpcUrl = argv[++i];
    else if (arg === "--measured-at") out.measuredAt = argv[++i];
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg.startsWith("--")) throw new Error(`unknown option ${arg}`);
    else out.addresses.push(arg);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("usage: node scripts/probe-payer-types.mjs [--out file] [--rpc URL] [--write] [0x… …]");
    return;
  }
  const registry = parseRegistry();
  const addresses = args.addresses.length > 0 ? args.addresses : Object.keys(registry.topPayers ?? {});
  if (addresses.length === 0) {
    console.error("probe-payer-types: no addresses given and the registry has no topPayers");
    process.exitCode = 2;
    return;
  }
  const snapshot = await buildSnapshot(addresses, { rpcUrl: args.rpcUrl, measuredAt: args.measuredAt });
  const text = `${JSON.stringify(snapshot, null, 2)}\n`;
  if (args.write) {
    writeFileSync(args.out, text);
    console.log(`probe-payer-types: wrote ${args.out} (${snapshot.payerRecords.length} payer${snapshot.payerRecords.length === 1 ? "" : "s"})`);
  } else {
    process.stdout.write(text);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`probe-payer-types: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}

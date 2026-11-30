#!/usr/bin/env node
/**
 * Read-only Base Sepolia probe for the session-key account (#437).
 *
 * It asks one question: **does the counterfactual smart account exist yet?** It sends no
 * transaction, signs nothing, needs no key and spends nothing. Every call is an `eth_*` read.
 *
 * The address is a Coinbase Smart Wallet (v1.1) counterfactual for one P-256 passkey owner:
 *
 *   factory      0xba5ed110efdba3d005bfc882d75358acbbb85842  (Coinbase Smart Wallet v1.1)
 *   owner index  0
 *   owner        P-256 public key
 *                x = 0x3c5cda01492255df747dcfaf7326a8a8e6b1e00309838d8212a6de884bd827f9
 *                y = 0xd973f583383fe3f6a4fc358e2f2575e9df48a56ebf163bb69c1703b73bb343b2
 *   credential   "paystage-437-probe" (label only; the private key was generated in-process and discarded)
 *
 * The address was derived once with viem 2.57.13 (`toCoinbaseSmartAccount` + `toWebAuthnAccount`)
 * against Base Sepolia; see `docs/specs/session-key-account.md` for the recorded output. A passkey
 * that no device ever created is fine for an address derivation and useless for signing, which is
 * exactly the gap this probe documents.
 *
 *   node scripts/session-key-sepolia-probe.mjs
 *
 * Exit 0 chain read succeeded (whether or not code exists) · 2 the RPC could not be read.
 */

const RPC_URL = "https://sepolia.base.org";
const ADDRESS = "0xAFF8896610309d78AFcfbC94530A1Bd9225Ff2ff";
const EXPECTED_CHAIN_ID = 84532;

async function rpc(method, params = []) {
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  const body = await response.json();
  if (body.error) throw new Error(`${method}: ${body.error.message ?? JSON.stringify(body.error)}`);
  return body.result;
}

try {
  const [chainIdHex, blockHex, code, balanceHex, nonceHex] = await Promise.all([
    rpc("eth_chainId"),
    rpc("eth_blockNumber"),
    rpc("eth_getCode", [ADDRESS, "latest"]),
    rpc("eth_getBalance", [ADDRESS, "latest"]),
    rpc("eth_getTransactionCount", [ADDRESS, "latest"]),
  ]);

  const chainId = Number.parseInt(chainIdHex, 16);
  const result = {
    probe: "session-key-account-437",
    read_at: new Date().toISOString(),
    rpc: RPC_URL,
    chain_id: chainId,
    block: Number.parseInt(blockHex, 16),
    address: ADDRESS,
    account_kind: "counterfactual Coinbase Smart Wallet v1.1, passkey owner",
    deployed: code !== "0x",
    code: code === "0x" ? "0x (no account code)" : `${(code.length - 2) / 2} bytes`,
    balance_wei: BigInt(balanceHex).toString(),
    nonce: Number.parseInt(nonceHex, 16),
    interpretation:
      code === "0x"
        ? "the smart account does not exist on Base Sepolia yet; a CREATE2 deployment needs a userOperation through a bundler and gas"
        : "account code exists at the address",
  };

  console.log(JSON.stringify(result, null, 2));
  if (chainId !== EXPECTED_CHAIN_ID) {
    console.error(`session-key-probe: expected chain ${EXPECTED_CHAIN_ID}, got ${chainId}`);
    process.exit(2);
  }
} catch (error) {
  console.error(`session-key-probe: cannot read ${RPC_URL} (${error instanceof Error ? error.message : String(error)})`);
  process.exit(2);
}

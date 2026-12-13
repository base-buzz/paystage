import { describe, expect, it } from "vitest";
import { encodeErrorResult, getAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  decodePaymentSignatureHeader,
  decodeRevertData,
  formatFailureDiagnostics,
  formatIdentityLine,
  recoverAuthorizationSigner,
  simulateTransferWithAuthorization,
} from "../scripts/revert-diagnostics.mjs";

/**
 * #1072: a failed paid-e2e run must name the reason and put the three identities on one line.
 * These tests are offline: a synthetic key, a hand-built Error(string) blob, and fixture bodies.
 * No live job, no wallet, no funds.
 */

const PAYER = getAddress("0x73fb4a47" + "0".repeat(32));
const FROM = PAYER;
const TO = getAddress("0x1b2272a2" + "0".repeat(32));
const SENDER = getAddress("0xd407e409" + "0".repeat(32));
const USDC = getAddress("0x036CbD53842c5426634e7929541eC2318f3dCF7e");
const NONCE = `0x${"ab".repeat(32)}`;
const SIGNATURE = `0x${"cd".repeat(65)}`;

const TEST_KEY =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

function payment(overrides = {}) {
  const auth = {
    from: FROM,
    to: TO,
    value: "2000",
    validAfter: "0",
    validBefore: "2000000000",
    nonce: NONCE,
    ...(overrides.auth ?? {}),
  };
  return {
    x402Version: 2,
    payload: { authorization: auth, signature: overrides.signature ?? SIGNATURE },
    accepted: {
      scheme: "exact",
      network: "eip155:84532",
      amount: "2000",
      asset: USDC,
      payTo: TO,
      maxTimeoutSeconds: 300,
      extra: { name: "USDC", version: "2" },
    },
  };
}

function errorStringData(message) {
  return encodeErrorResult({
    abi: [{ type: "error", name: "Error", inputs: [{ name: "message", type: "string" }] }],
    args: [message],
  });
}

describe("formatIdentityLine", () => {
  it("prints payer, authorization.from and tx sender on one line, with the mismatch visible", () => {
    const line = formatIdentityLine({
      payer: PAYER,
      authorizationFrom: FROM,
      txSender: SENDER,
    });
    expect(line.startsWith("IDENTITY:")).toBe(true);
    expect(line).toContain(`payer address=${PAYER}`);
    expect(line).toContain(`authorization.from=${FROM}`);
    expect(line).toContain(`tx sender=${SENDER}`);
    expect(line).toContain("sender==authorization.from: no");
  });

  it("prints unknown rather than omitting a field it could not read", () => {
    const line = formatIdentityLine({ payer: null, authorizationFrom: null, txSender: null });
    expect(line).toContain("payer address=unknown");
    expect(line).toContain("authorization.from=unknown");
    expect(line).toContain("tx sender=unknown");
  });
});

describe("decodeRevertData", () => {
  it("decodes an Error(string) revert into the reason it carries", () => {
    const data = errorStringData("ERC20: transfer amount exceeds balance");
    expect(decodeRevertData(data)).toBe("Error(string): ERC20: transfer amount exceeds balance");
  });

  it("keeps unknown custom-error bytes visible instead of inventing a name", () => {
    const raw = "0xdeadbeef" + "11".repeat(32);
    expect(decodeRevertData(raw)).toContain("raw revert data 0xdeadbeef");
  });

  it("says unknown when there are no revert bytes", () => {
    expect(decodeRevertData(null)).toBe("unknown");
    expect(decodeRevertData("0x")).toBe("unknown");
  });
});

describe("formatFailureDiagnostics", () => {
  const recovered = { address: FROM };

  it("prints the decoded simulation revert and the facilitator's error body verbatim", () => {
    const body = JSON.stringify({
      error: "invalid_exact_evm_transaction_failed",
      message: "execution reverted: authorization is used",
    });
    const text = formatFailureDiagnostics({
      failure: "non-2xx response: 402",
      payer: PAYER,
      payment: payment(),
      recovered,
      txSender: { address: SENDER, source: `transaction 0x${"ee".repeat(32)}` },
      simulation: { status: "reverted", reason: "Error(string): authorization is used" },
      facilitatorBody: body,
    });

    expect(text).toContain("eth_call simulation before submit: REVERTED");
    expect(text).toContain("Error(string): authorization is used");
    expect(text).toContain(`facilitator error body (verbatim): ${body}`);
    expect(text).toContain("failure: non-2xx response: 402");
  });

  it("prints the identity line containing all three addresses when sender != from", () => {
    const text = formatFailureDiagnostics({
      failure: "settlement failed",
      payer: PAYER,
      payment: payment(),
      recovered,
      txSender: { address: SENDER, source: "transaction 0xabc" },
      simulation: null,
    });
    const identity = text.split("\n").find((line) => line.startsWith("IDENTITY:"));
    expect(identity).toBeDefined();
    expect(identity).toContain(PAYER);
    expect(identity).toContain(FROM);
    expect(identity).toContain(SENDER);
    expect(identity).toContain("sender==authorization.from: no");
    expect(text).toContain("TOP HYPOTHESIS: sender != authorization.from — YES");
    expect(text).toContain("matches=yes");
  });

  it("never omits an unreadable field: all three become unknown, including the tx sender", () => {
    const text = formatFailureDiagnostics({
      failure: "request failed",
      payer: null,
      payment: null,
      recovered: null,
      txSender: { address: null, source: "unknown" },
      simulation: { status: "unavailable", reason: "no authorization/signature" },
    });
    expect(text).toContain("payer address: unknown");
    expect(text).toContain("authorization.from: unknown");
    expect(text).toContain("tx sender: unknown");
    expect(text).toContain("signature recovered signer: unknown");
    expect(text).toContain("sender==authorization.from: unknown");
  });

  it("says when the pre-submit simulation succeeded, rather than claiming a revert", () => {
    const text = formatFailureDiagnostics({
      failure: "settlement failed",
      payer: PAYER,
      payment: payment(),
      recovered,
      txSender: { address: SENDER, source: "facilitator /supported signer" },
      simulation: { status: "success" },
    });
    expect(text).toContain("eth_call simulation before submit: succeeded");
  });
});

describe("recoverAuthorizationSigner", () => {
  it("recovers the signer and shows it matches authorization.from", async () => {
    const account = privateKeyToAccount(TEST_KEY);
    const nonce = `0x${"12".repeat(32)}`;
    const auth = {
      from: account.address,
      to: TO,
      value: "2000",
      validAfter: "0",
      validBefore: "2000000000",
      nonce,
    };
    const signature = await account.signTypedData({
      domain: { name: "USDC", version: "2", chainId: 84532, verifyingContract: USDC },
      types: {
        TransferWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message: {
        from: auth.from,
        to: auth.to,
        value: 2000n,
        validAfter: 0n,
        validBefore: 2000000000n,
        nonce,
      },
    });
    const recovered = await recoverAuthorizationSigner(payment({ auth, signature }));
    expect(recovered.address).toBe(account.address);
    expect(recovered.error).toBeUndefined();
  });
});

describe("simulateTransferWithAuthorization", () => {
  it("runs eth_call before submit and decodes the node's revert reason", async () => {
    const account = privateKeyToAccount(TEST_KEY);
    const nonce = `0x${"34".repeat(32)}`;
    const auth = {
      from: account.address,
      to: TO,
      value: "2000",
      validAfter: "0",
      validBefore: "2000000000",
      nonce,
    };
    const signature = await account.signTypedData({
      domain: { name: "USDC", version: "2", chainId: 84532, verifyingContract: USDC },
      types: {
        TransferWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message: {
        from: auth.from,
        to: auth.to,
        value: 2000n,
        validAfter: 0n,
        validBefore: 2000000000n,
        nonce,
      },
    });

    const calls = [];
    const fakeFetch = async (_url, init) => {
      calls.push(JSON.parse(init.body));
      return {
        json: async () => ({
          jsonrpc: "2.0",
          id: 1,
          error: {
            code: 3,
            message: "execution reverted",
            data: errorStringData("authorization is used"),
          },
        }),
      };
    };

    const result = await simulateTransferWithAuthorization({
      rpcUrl: "http://example.invalid",
      payment: payment({ auth, signature }),
      from: auth.from,
      fetchImpl: fakeFetch,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("eth_call");
    expect(calls[0].params[0].data.startsWith("0xe3ee160e")).toBe(true);
    expect(result.status).toBe("reverted");
    expect(result.reason).toBe("Error(string): authorization is used");
  });
});

describe("decodePaymentSignatureHeader", () => {
  it("round-trips the base64 payload the x402 client puts on the wire", () => {
    const payload = payment();
    const header = Buffer.from(JSON.stringify(payload)).toString("base64");
    expect(decodePaymentSignatureHeader(header)).toEqual(payload);
    expect(decodePaymentSignatureHeader("not base64")).toBeNull();
  });
});

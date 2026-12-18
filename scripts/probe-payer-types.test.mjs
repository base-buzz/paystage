#!/usr/bin/env node
/**
 * Negative/positive fixtures for `scripts/probe-payer-types.mjs` (#1375).
 *
 * No network: `probePayerType` takes a `call(method, params)` function, so each case returns
 * encoded Calibur ABI responses and asserts the decoder's field-level reading.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { encodeFunctionData, encodeFunctionResult } from "viem";
import {
  KEY_ABI,
  decodeSettings,
  keyHashFor,
  probePayerType,
} from "./probe-payer-types.mjs";

const CALIBUR = "0x000000009b1d0af20d8c6d0a44e162d11f9b8f00";
const SIMPLE = "0xe6cae83bde06e4c305530e199d7217f42808555b";
const PAYER = "0x555ce236c0220695b68341bc48c68d52210cc35b";
const ROOT_HASH = `0x${"0".repeat(64)}`;
const ROOT_SETTINGS = 1n << 200n;

function callResult(functionName, result) {
  return encodeFunctionResult({ abi: KEY_ABI, functionName, result });
}

function fakeCall({ code, keyCount = 0, keys = [] }) {
  const keyAtData = new Map();
  const settingsData = new Map();
  settingsData.set(
    encodeFunctionData({ abi: KEY_ABI, functionName: "getKeySettings", args: [ROOT_HASH] }),
    callResult("getKeySettings", ROOT_SETTINGS),
  );
  for (const [index, key] of keys.entries()) {
    keyAtData.set(
      encodeFunctionData({ abi: KEY_ABI, functionName: "keyAt", args: [BigInt(index)] }),
      callResult("keyAt", [key.keyTypeCode, key.publicKey]),
    );
    const hash = keyHashFor(key.keyTypeCode, key.publicKey);
    let settings = 0n;
    if (key.expirationUnix) settings |= BigInt(key.expirationUnix) << 160n;
    if (key.isAdmin) settings |= 1n << 200n;
    settingsData.set(
      encodeFunctionData({ abi: KEY_ABI, functionName: "getKeySettings", args: [hash] }),
      callResult("getKeySettings", settings),
    );
  }
  const keyCountData = encodeFunctionData({ abi: KEY_ABI, functionName: "keyCount" });
  return async (method, params) => {
    if (method === "eth_getCode") return code;
    if (method === "eth_call") {
      const data = params[0].data;
      if (data === keyCountData) return callResult("keyCount", BigInt(keyCount));
      if (keyAtData.has(data)) return keyAtData.get(data);
      if (settingsData.has(data)) return settingsData.get(data);
      throw new Error(`unexpected eth_call data ${data.slice(0, 10)}`);
    }
    throw new Error(`unexpected method ${method}`);
  };
}

test("frames payer: keyCount 0 is root-key-only, not an unreadable or service-key state", async () => {
  const record = await probePayerType(PAYER, {
    call: fakeCall({ code: `0xef0100${CALIBUR.slice(2)}`, keyCount: 0 }),
  });
  assert.equal(record.kind, "eip7702");
  assert.equal(record.delegate, CALIBUR);
  assert.equal(record.delegateName, "CaliburEntry v1.0.0");
  assert.equal(record.delegateVerified, true);
  assert.equal(record.keyCount, 0);
  assert.equal(record.keyState, "root-key-only");
  assert.deepEqual(record.keys, []);
  assert.equal(record.rootKey.isAdmin, true);
  assert.equal(record.rootKey.expiration, null);
  assert.match(record.rootKey.settings, /^0x0000000000000100/);
});

test("a Calibur account with keyCount 1 carries the key type and expiry, without a safety verdict", async () => {
  const publicKey = `0x04${"11".repeat(64)}`;
  const record = await probePayerType(PAYER, {
    call: fakeCall({
      code: `0xef0100${CALIBUR.slice(2)}`,
      keyCount: 1,
      keys: [{ keyTypeCode: 0, publicKey, expirationUnix: 1798761600, isAdmin: false }],
    }),
  });
  assert.equal(record.keyCount, 1);
  assert.equal(record.keyState, "extra-keys");
  assert.equal(record.keys.length, 1);
  assert.equal(record.keys[0].keyType, "P256");
  assert.equal(record.keys[0].expiration, "2027-01-01T00:00:00Z");
  assert.equal(record.keys[0].isAdmin, false);
  assert.equal(record.keys[0].keyHash, keyHashFor(0, publicKey));
  assert.doesNotMatch(JSON.stringify(record), /\b(unsafe|dangerous|risky|risk)\b/i);
});

test("WebAuthnP256 and Secp256k1 keys decode and expiry 0 means no expiry", async () => {
  const record = await probePayerType(PAYER, {
    call: fakeCall({
      code: `0xef0100${CALIBUR.slice(2)}`,
      keyCount: 2,
      keys: [
        { keyTypeCode: 1, publicKey: `0x${"22".repeat(64)}`, expirationUnix: 0, isAdmin: false },
        { keyTypeCode: 2, publicKey: `0x${"33".repeat(32)}`, expirationUnix: 1830297600, isAdmin: true },
      ],
    }),
  });
  assert.deepEqual(
    record.keys.map((key) => key.keyType),
    ["WebAuthnP256", "Secp256k1"],
  );
  assert.equal(record.keys[0].expiration, null);
  assert.equal(record.keys[1].expiration, "2028-01-01T00:00:00Z");
  assert.equal(record.keys[1].isAdmin, true);
});

test("a delegate with no Calibur key management is unreadable, never root-key-only", async () => {
  const record = await probePayerType(PAYER, {
    call: fakeCall({ code: `0xef0100${SIMPLE.slice(2)}` }),
  });
  assert.equal(record.kind, "eip7702");
  assert.equal(record.delegateName, "Simple7702Account");
  assert.equal(record.keyCount, null);
  assert.equal(record.keyState, "unreadable");
  assert.deepEqual(record.keys, []);
});

test("EOA and contract classification, including the verified LiFiDiamond name", async () => {
  const eoa = await probePayerType("0xf0c793636277356dc2c12f215e770e415957edbf", {
    call: fakeCall({ code: "0x" }),
  });
  assert.equal(eoa.kind, "eoa");
  assert.equal(eoa.keyState, "not-applicable");
  const liFi = await probePayerType("0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae", {
    call: fakeCall({ code: "0x6080604052" }),
  });
  assert.equal(liFi.kind, "contract");
  assert.equal(liFi.contractName, "LiFiDiamond (LI.FI bridge aggregator)");
  assert.equal(liFi.contractVerified, true);
  const unknown = await probePayerType("0x9999999999999999999999999999999999999999", {
    call: fakeCall({ code: "0x6080604052" }),
  });
  assert.equal(unknown.kind, "contract");
  assert.equal(unknown.contractName, null);
  assert.equal(unknown.contractVerified, null);
});

test("decodeSettings reads hook, expiration and isAdmin from the documented bit layout", () => {
  const settings = decodeSettings((1n << 200n) | (1798761600n << 160n) | 0x1234n);
  assert.equal(settings.isAdmin, true);
  assert.equal(settings.expiration, "2027-01-01T00:00:00Z");
  assert.equal(settings.hook, "0x0000000000000000000000000000000000001234");
});

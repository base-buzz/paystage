import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PayerKeyList, PayerTypeField, PayerTypeTable } from "@/components/board-site/PayerTypeView";
import {
  PAYER_TYPE_FIXTURES,
  PAYER_TYPE_RULE,
  PAYER_TYPES,
  delegateCell,
  findPayer,
  formatKey,
  keysSentence,
  payerKindLabel,
  payerTypeField,
  rootKeySentence,
} from "@/lib/payer-types";

const frames = PAYER_TYPE_FIXTURES.payerRecords.find((payer) => payer.address === "0x555ce236c0220695b68341bc48c68d52210cc35b")!;
const oneKey = PAYER_TYPE_FIXTURES.payerRecords.find((payer) => payer.address === "0x1111111111111111111111111111111111111111")!;
const twoKeys = PAYER_TYPE_FIXTURES.payerRecords.find((payer) => payer.address === "0x2222222222222222222222222222222222222222")!;

describe("the 402board payer type field (#1352 / #1375)", () => {
  it("names the delegate and the zero key count for the frames payer", () => {
    expect(payerTypeField(frames)).toBe(
      "7702 · CaliburEntry v1.0.0 (verified) · 0 extra keys (root key only)",
    );
    expect(frames.keyState).toBe("root-key-only");
    expect(frames.delegate).toBe("0x000000009b1d0af20d8c6d0a44e162d11f9b8f00");
    expect(frames.delegateVerified).toBe(true);
    expect(frames.keyCount).toBe(0);
  });

  it("renders the frames row with the delegate and 0 extra keys (root key only)", () => {
    const html = renderToStaticMarkup(createElement(PayerTypeTable, { snapshot: PAYER_TYPE_FIXTURES, fixture: true }));
    expect(html).toContain("CaliburEntry v1.0.0");
    expect(html).toContain("0 extra keys (root key only)");
    expect(html).toContain("frames top payer");
    expect(html).toContain('data-key-state="root-key-only"');
  });

  it("renders a keyCount 0 fixture as root key only", () => {
    const html = renderToStaticMarkup(createElement(PayerTypeField, { record: frames }));
    expect(html).toContain("root key only");
    expect(html).toContain("0 extra keys");
    expect(html).not.toContain("extra key:");
  });

  it("renders a keyCount 1 fixture with the key type and expiry", () => {
    expect(oneKey.keyCount).toBe(1);
    expect(payerTypeField(oneKey)).toContain("P256");
    expect(payerTypeField(oneKey)).toContain("2027-01-01T00:00:00Z");
    expect(payerTypeField(oneKey)).toContain("1 extra key");
    const html = renderToStaticMarkup(createElement(PayerKeyList, { record: oneKey }));
    expect(html).toContain("P256");
    expect(html).toContain("2027-01-01T00:00:00Z");
    expect(html).toContain("1 extra key");
  });

  it("renders both P256 / WebAuthnP256 / Secp256k1 key types across the fixtures", () => {
    const html = renderToStaticMarkup(createElement(PayerTypeTable, { snapshot: PAYER_TYPE_FIXTURES, fixture: true }));
    expect(html).toContain("WebAuthnP256");
    expect(html).toContain("Secp256k1");
    expect(html).toContain("2028-06-01T00:00:00Z");
    expect(formatKey(twoKeys.keys[0])).toContain("WebAuthnP256");
    expect(keysSentence(twoKeys)).toContain("2 extra keys");
  });

  it("does not attach a safety verdict to a 7702 account with extra keys", () => {
    const rendered = [
      renderToStaticMarkup(createElement(PayerTypeField, { record: oneKey })),
      renderToStaticMarkup(createElement(PayerKeyList, { record: oneKey })),
      renderToStaticMarkup(createElement(PayerTypeTable, { snapshot: PAYER_TYPE_FIXTURES, fixture: true })),
      payerTypeField(oneKey),
      keysSentence(oneKey),
      PAYER_TYPE_RULE,
    ].join("\n");
    expect(rendered).not.toMatch(/\b(unsafe|dangerous|risky|risk)\b/i);
    expect(rendered).toMatch(/not a safety verdict/i);
    expect(oneKey.keyState).toBe("extra-keys");
    expect(oneKey.keyState).not.toBe("root-key-only");
  });

  it("keeps root-key-only distinct from an extra-key state", () => {
    expect(frames.keyState).toBe("root-key-only");
    expect(oneKey.keyState).toBe("extra-keys");
    expect(payerTypeField(frames)).not.toBe(payerTypeField(oneKey));
    expect(keysSentence(frames)).toBe("0 extra keys (root key only)");
    expect(keysSentence(oneKey)).toContain("1 extra key: P256, expires 2027-01-01T00:00:00Z");
  });

  it("the committed snapshot carries the frames payer's root-key-only measurement", () => {
    const measured = findPayer("0x555ce236c0220695b68341bc48c68d52210cc35b");
    expect(measured).not.toBeNull();
    expect(measured!.kind).toBe("eip7702");
    expect(measured!.keyCount).toBe(0);
    expect(measured!.keyState).toBe("root-key-only");
    expect(measured!.delegateName).toBe("CaliburEntry v1.0.0");
    expect(measured!.delegateVerified).toBe(true);
    expect(measured!.rootKey).toMatchObject({ isAdmin: true, expiration: null });
    expect(rootKeySentence(measured!)).toMatch(/root key: admin, no expiry/);
    expect(PAYER_TYPES.payerRecords.length).toBeGreaterThanOrEqual(6);
  });

  it("does not infer root-key-only when the delegate exposes no key management", () => {
    const simple = findPayer("0x2b38a4bb7ce552e82d5664224bacc1c3daf1ab7d")!;
    expect(simple.kind).toBe("eip7702");
    expect(simple.delegateName).toBe("Simple7702Account");
    expect(simple.keyCount).toBeNull();
    expect(simple.keyState).toBe("unreadable");
    expect(payerTypeField(simple)).toContain("key count not readable on this delegate");
    expect(payerTypeField(simple)).not.toContain("root key only");
  });

  it("labels EOA and contract payers and a known contract name", () => {
    const eoa = findPayer("0xf0c793636277356dc2c12f215e770e415957edbf")!;
    expect(eoa.kind).toBe("eoa");
    expect(payerTypeField(eoa)).toBe("EOA · no code");
    expect(payerKindLabel(eoa.kind)).toBe("EOA");
    const contract = findPayer("0x1231deb6f5749ef6ce6943a275a1d3e7486f4eae")!;
    expect(contract.kind).toBe("contract");
    expect(contract.contractName).toContain("LiFiDiamond");
    expect(contract.contractVerified).toBe(true);
    expect(payerKindLabel(contract.kind)).toBe("contract");
    expect(delegateCell(contract)).toContain("verified");
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  MINT_PATH,
  REPLACEMENT_BLOCKER,
  mintReplacement,
  mintUrl,
  supersessionText,
  type ReplacementEnvelope,
} from "@/lib/mandate-replace";

/**
 * The replacement half of #436, at the seam where it can be tested honestly.
 *
 * The page cannot mint — `POST /v1/mandate` needs the issuer's signature and the service token — so the
 * page test asserts what the page says. This suite asserts the **request** the issuer backend makes: the
 * existing mint route, the documented body, the bearer token, no invented `serial`, and the mint's answer
 * parsed into the new serial. A fixture envelope stands in for the signed one; signing is the issuer's
 * key, not this app's.
 */

const OLD_SERIAL = "vch_7F3AAAAAAAAAAAAAAAAAAAA";
const NEW_SERIAL = "vch_9B2BBBBBBBBBBBBBBBBBBB";
const TOKEN = "fixture-mint-token";

const ENVELOPE: ReplacementEnvelope = {
  v: 1,
  serial: NEW_SERIAL,
  principal: "Northwind Ltd",
  agent: "shopping-agent-7",
  scope: {
    per_payment: "3.00",
    window_amount: "30.00",
    window_seconds: 86_400,
  },
  issued_at: "2026-12-12T00:00:00.000Z",
  expires_at: "2027-01-31T23:59:59.000Z",
  revocable: true,
  kid: "paystage-receipt-v1",
  signature: "MEUCIQfixture-signature-not-a-real-key",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("a replacement is an ordinary mint on the existing route", () => {
  it("posts the signed envelope to POST /v1/mandate and nothing else", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ serial: NEW_SERIAL, verification_url: `https://paystage.xyz/m/${NEW_SERIAL}` }, 201));

    const result = await mintReplacement({
      token: TOKEN,
      envelope: ENVELOPE,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    expect(result).toEqual({
      ok: true,
      serial: NEW_SERIAL,
      verificationUrl: `https://paystage.xyz/m/${NEW_SERIAL}`,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit & { body: string }];
    expect(url).toBe("https://api.paystage.xyz/v1/mandate");
    expect(url).toBe(mintUrl());
    expect(MINT_PATH).toBe("/v1/mandate");
    expect(init.method).toBe("POST");
    expect(init.cache).toBe("no-store");
    expect(init.headers).toMatchObject({
      "content-type": "application/json",
      accept: "application/json",
      authorization: `Bearer ${TOKEN}`,
    });

    const body = JSON.parse(init.body) as Record<string, unknown>;
    // The route reads `envelope`, `revocations` and `org_unit`. A body-level serial is ignored by design
    // (the signed envelope names the capability), so the client must not send one.
    expect(body).toEqual({ envelope: ENVELOPE });
    expect(body).not.toHaveProperty("serial");
    expect(body).not.toHaveProperty("revocations");
  });

  it("takes the base URL from the caller, for preview deployments", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ serial: NEW_SERIAL, verification_url: "u" }, 201));
    await mintReplacement({
      token: TOKEN,
      envelope: ENVELOPE,
      apiBase: "https://api.preview.test/",
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect((fetchSpy.mock.calls[0] as unknown as [string])[0]).toBe("https://api.preview.test/v1/mandate");
  });

  it("keeps a refusal's status and problem code", async () => {
    const unauthorized = vi.fn(async () => jsonResponse({ code: "mandate_mint_unauthorized" }, 401));
    await expect(
      mintReplacement({ token: TOKEN, envelope: ENVELOPE, fetchImpl: unauthorized as unknown as typeof fetch }),
    ).resolves.toEqual({ ok: false, status: 401, code: "mandate_mint_unauthorized" });

    const notConfigured = vi.fn(async () => jsonResponse({ code: "mandate_mint_not_configured" }, 503));
    await expect(
      mintReplacement({ token: TOKEN, envelope: ENVELOPE, fetchImpl: notConfigured as unknown as typeof fetch }),
    ).resolves.toEqual({ ok: false, status: 503, code: "mandate_mint_not_configured" });
  });

  it("does not turn a malformed success into a serial", async () => {
    const bad = vi.fn(async () => jsonResponse({ serial: NEW_SERIAL }, 201));
    await expect(
      mintReplacement({ token: TOKEN, envelope: ENVELOPE, fetchImpl: bad as unknown as typeof fetch }),
    ).resolves.toEqual({ ok: false, status: 201, code: null });
  });
});

describe("the blocker is named field by field, not paraphrased", () => {
  it("names the token, the signature, the signing key binding and the fields the read omits", () => {
    expect(REPLACEMENT_BLOCKER.serviceToken).toBe("Authorization: Bearer <MANDATE_MINT_TOKEN>");
    expect(REPLACEMENT_BLOCKER.signedEnvelope).toBe("envelope.signature");
    expect(REPLACEMENT_BLOCKER.signingKeyBinding).toBe("RECEIPT_SIGNING_KEY_PKCS8");
    expect(REPLACEMENT_BLOCKER.omittedByPublicRead).toEqual(["agent", "kid", "scope.allowed_payees"]);
    expect(REPLACEMENT_BLOCKER.supersessionField).toBe("superseded_by");
  });
});

describe("supersession names both serials and leaves revocation alone", () => {
  it("says the new serial supersedes the old one and that the old one is not revoked", () => {
    const text = supersessionText(OLD_SERIAL, NEW_SERIAL);
    expect(text).toContain(NEW_SERIAL);
    expect(text).toContain(OLD_SERIAL);
    expect(text).toContain("supersedes");
    expect(text).toContain("not edited");
    expect(text).toContain("not revoked by the mint");
    expect(text).toContain("service-token-gated");
  });
});

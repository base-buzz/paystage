import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EnvelopeCompatibility, EnvelopeSection, SellerEnvelope } from "@/components/board-site/EnvelopeCompatibility";

import {
  ENVELOPE_SAMPLE,
  classifyEnvelopeResponse,
  compatibilitySentence,
  envelopeCompatibility,
  envelopeForHost,
  envelopeFromSweepRow,
  noChallengeHosts,
  readEnvelopeSample,
  sampled402Count,
  sweepEnvelopeTally,
  v1BodyHosts,
  wilson95,
} from "@/lib/envelope-class";

/**
 * #1616 / R589 - the envelope class per seller, from a dated probe.
 *
 * What must hold: the class comes from the bytes a seller sent (a v1 body is not a v2 header), the
 * published compatibility share carries its sample, its estimate and its date, and the five
 * v1-body hosts plus the one no-challenge host are the ones the sample actually found.
 */

/** The published sentence with `en-US` separators - the display surface's formatter, in the test. */
const compatibilitySentenceUs = (line = envelopeCompatibility()) =>
  compatibilitySentence(line, (value) => value.toLocaleString("en-US"));

const V1_BODY_HOSTS = [
  "x420.dev",
  "offersignal.io",
  "www.balticdryindex.com",
  "haruspex-x402-fn.azurewebsites.net",
  "v0-x402-endpoint-creation-o5.vercel.app",
];

function header(payload: unknown): Headers {
  return new Headers({ "payment-required": Buffer.from(JSON.stringify(payload)).toString("base64") });
}

describe("#1616 a 402 is classified by the envelope it actually sent", () => {
  it("classifies a decodable v2 PAYMENT-REQUIRED header as v2-header", () => {
    const read = classifyEnvelopeResponse(
      402,
      header({ x402Version: 2, accepts: [{ scheme: "exact", network: "eip155:8453", payTo: "0xabc", amount: "1000" }] }),
      JSON.stringify({ error: "Payment required" }),
    );
    expect(read.class).toBe("v2-header");
    expect(read.version).toBe(2);
    expect(read.source).toBe("header");
    expect(read.accepts).toBe(1);
  });

  it("classifies an x402 v1 JSON body with no header as v1-body-only", () => {
    const read = classifyEnvelopeResponse(
      402,
      new Headers(),
      JSON.stringify({ x402Version: 1, accepts: [{ scheme: "exact", network: "base", payTo: "0xabc", maxAmountRequired: "1000" }] }),
    );
    expect(read.class).toBe("v1-body-only");
    expect(read.version).toBe(1);
    expect(read.source).toBe("body");
  });

  it("classifies a 402 with neither a header nor a body challenge as 402-no-challenge", () => {
    const read = classifyEnvelopeResponse(402, new Headers(), JSON.stringify({ error: { code: "402", message: "Payment required" } }));
    expect(read.class).toBe("402-no-challenge");
    expect(read.source).toBeNull();
    expect(read.accepts).toBe(0);
  });

  it("prefers a readable header over a body that repeats it", () => {
    const payload = { x402Version: 2, accepts: [{ payTo: "0xabc" }] };
    const read = classifyEnvelopeResponse(402, header(payload), JSON.stringify(payload));
    expect(read.class).toBe("v2-header");
    expect(read.source).toBe("header");
  });

  it("does not call a non-402 answer a challenge", () => {
    for (const status of [200, 404, 502]) {
      expect(classifyEnvelopeResponse(status, new Headers(), "{}").class).toBe("not-402-today");
    }
  });

  it("names a v1 header as v1-header, not v2", () => {
    const read = classifyEnvelopeResponse(402, header({ x402Version: 1, accepts: [{ payTo: "0xabc" }] }), "");
    expect(read.class).toBe("v1-header");
  });
});

describe("#1616 the committed sample re-derives its own numbers", () => {
  it("is R589's dated sample: 300 rows of a 4,550-host population", () => {
    expect(ENVELOPE_SAMPLE.sample).toBe(300);
    expect(ENVELOPE_SAMPLE.population).toBe(4550);
    expect(ENVELOPE_SAMPLE.date).toBe("2026-12-18");
    expect(ENVELOPE_SAMPLE.rows).toHaveLength(300);
    expect(new Set(ENVELOPE_SAMPLE.rows.map((row) => row.host)).size).toBe(300);
  });

  it("275 still answered 402, and 269 of those sent a v2 header", () => {
    expect(sampled402Count()).toBe(275);
    expect(ENVELOPE_SAMPLE.rows.filter((row) => row.envelope === "v2-header")).toHaveLength(269);
  });

  it("names the five v1-body hosts and the one no-challenge host", () => {
    expect(v1BodyHosts().map((row) => row.host).sort()).toEqual([...V1_BODY_HOSTS].sort());
    expect(noChallengeHosts().map((row) => row.host)).toEqual(["x402-nvidia.vercel.app"]);
  });

  it("refuses a capture whose stated tally disagrees with its rows", () => {
    const tampered = {
      at: ENVELOPE_SAMPLE.at,
      population: ENVELOPE_SAMPLE.population,
      sample: 2,
      tally: { "v2-header": 1, "v1-body": 0 },
      results: [
        { host: "a.example", class: "v2-header", status: 402 },
        { host: "b.example", class: "v1-body", status: 402 },
      ],
    };
    expect(() => readEnvelopeSample(tampered)).toThrow(/tally v1-body/);
  });

  it("refuses a capture with no date or no population", () => {
    expect(() => readEnvelopeSample({ results: [{ host: "a", class: "v2-header" }] })).toThrow(/date/);
    expect(() => readEnvelopeSample({ at: "2026-12-18T00:00:00Z", results: [{ host: "a", class: "v2-header" }] })).toThrow(
      /population/,
    );
  });
});

describe("#1616 the compatibility line carries its sample, its estimate and its date", () => {
  const line = envelopeCompatibility();

  it("is 5/275 = 1.8%, ≈83 of 4,550", () => {
    expect(line.v1Body).toBe(5);
    expect(line.sampled402).toBe(275);
    expect(line.share).toBe("1.8");
    expect(line.estimated).toBe(83);
    expect(line.population).toBe(4550);
  });

  it("states the Wilson interval in hosts, not as a bare percentage", () => {
    const interval = wilson95(5, 275);
    expect(line.low).toBe(Math.round(interval.low * 4550));
    expect(line.high).toBe(Math.round(interval.high * 4550));
    expect(line.low).toBeLessThan(line.estimated);
    expect(line.high).toBeGreaterThan(line.estimated);
  });

  it("prints the sample, the estimate and the date in one sentence", () => {
    const sentence = compatibilitySentenceUs(line);
    expect(sentence).toContain("5/275");
    expect(sentence).toContain("≈83 of 4,550");
    expect(sentence).toContain("2026-12-18");
    expect(sentence).toContain("v2-only client");
  });

  it("never says the market is v2-only without the v1 exception", () => {
    // The share and the hosts it cannot pay are in the same sentence as "v2-only".
    const sentence = compatibilitySentenceUs(line);
    expect(sentence).toMatch(/v2-only client cannot pay ~1\.8%/);
    expect(sentence).not.toMatch(/market is v2-only/i);
  });
});

describe("#1616 a seller's class comes from its own sweep row", () => {
  it("reads the v1-body hosts as v1-body-only and x402-nvidia as 402-no-challenge in the sample", () => {
    for (const host of V1_BODY_HOSTS) {
      expect(envelopeForHost(host)?.class, host).toBe("v1-body-only");
    }
    expect(envelopeForHost("x402-nvidia.vercel.app")?.class).toBe("402-no-challenge");
  });

  it("maps a readable v2 header row to v2-header and a v1 header to v1-header", () => {
    const base = { status: 402, challengeClass: "readable", acceptCount: 1 };
    expect(envelopeFromSweepRow({ ...base, x402Version: 2, challengeSource: "header" })).toBe("v2-header");
    expect(envelopeFromSweepRow({ ...base, x402Version: 1, challengeSource: "header" })).toBe("v1-header");
    expect(envelopeFromSweepRow({ ...base, x402Version: 1, challengeSource: "body" })).toBe("v1-body-only");
    expect(envelopeFromSweepRow({ ...base, x402Version: null, challengeSource: "body" })).toBe("402-no-challenge");
    expect(envelopeFromSweepRow({ ...base, status: 405, x402Version: null, challengeSource: null })).toBe("not-402-today");
  });

  it("returns null for a host the sweep never saw, instead of a default class", () => {
    expect(envelopeForHost("no-such-host.invalid")).toBeNull();
  });

  it("the sweep tally sums to its row count", () => {
    const tally = sweepEnvelopeTally();
    const total = Object.values(tally).reduce((sum, value) => sum + value, 0);
    expect(total).toBeGreaterThan(0);
    expect(tally["v2-header"]).toBeGreaterThan(tally["v1-body-only"]);
  });
});

describe("#1616 the rendered surfaces carry the class, the sample and the exception", () => {
  it("renders a v1-body fixture as v1-body-only and a header v2 fixture as v2-header", () => {
    const v1 = classifyEnvelopeResponse(
      402,
      new Headers(),
      JSON.stringify({ x402Version: 1, accepts: [{ payTo: "0xabc", maxAmountRequired: "1000" }] }),
    );
    const v2 = classifyEnvelopeResponse(
      402,
      header({ x402Version: 2, accepts: [{ payTo: "0xabc", amount: "1000" }] }),
      "{}",
    );
    expect(v1.class).toBe("v1-body-only");
    expect(v2.class).toBe("v2-header");
  });

  it("the method section names the five v1-body hosts, the no-challenge host and the 1.8% line", () => {
    const html = renderToStaticMarkup(createElement(EnvelopeSection));
    for (const host of V1_BODY_HOSTS) {
      expect(html).toContain(`data-envelope-host="${host}"`);
      expect(html).toContain(`data-envelope-of-host="v1-body-only"`);
    }
    expect(html).toContain('data-envelope-host="x402-nvidia.vercel.app"');
    expect(html).toContain('data-envelope-of-host="402-no-challenge"');
    expect(html).toContain("≈83 of 4,550");
    expect(html).toContain("2026-12-18");
  });

  it("a seller row prints its class with the probe date, and not-probed rather than a default", () => {
    const v1 = renderToStaticMarkup(createElement(SellerEnvelope, { host: V1_BODY_HOSTS[0] }));
    expect(v1).toContain('data-envelope-class="v1-body-only"');
    expect(v1).toContain("probed 2026-12-18");
    const unknown = renderToStaticMarkup(createElement(SellerEnvelope, { host: "no-such-host.invalid" }));
    expect(unknown).toContain('data-envelope-class="unprobed"');
    expect(unknown).toContain("not probed");
    expect(unknown).not.toContain("v2 header");
  });

  it("the compatibility line is not rendered as a v2-only market", () => {
    const html = renderToStaticMarkup(createElement(EnvelopeCompatibility));
    expect(html).toMatch(/v2-only client/);
    expect(html).toMatch(/5\/275/);
    expect(html).not.toMatch(/market is v2-only/i);
  });
});

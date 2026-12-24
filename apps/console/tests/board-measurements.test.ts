import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  CHECK_IDS,
  claimHashFor,
  claimSummary,
  deriveMeasurementBoard,
  evaluateClaim,
  parseSubmission,
  type BoardVerdictRow,
  type NormalizedClaim,
  type ProbeObservation,
} from "@/lib/board-measurements";
import { MeasurementBoard } from "@/components/board-site/MeasurementBoard";

const SUBMITTER = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";
const PAYEE = "0xabf4fabd7c416fb67202e5f9002389fc75e2a9d0";
const TARGET = "https://seller.example/resource";

function observation(overrides: Partial<ProbeObservation> = {}): ProbeObservation {
  return {
    outcome: "challenged",
    probedAt: "2026-12-14T12:00:00.000Z",
    status: 402,
    payTo: PAYEE,
    network: "eip155:8453",
    priceUsdc: "0.005",
    detail: null,
    ...overrides,
  };
}

function claim(overrides: Partial<NormalizedClaim> = {}): NormalizedClaim {
  return { kind: "challenge", target: `${TARGET}`, payee: null, priceUsdc: null, ...overrides };
}

function verdictRow(overrides: Partial<BoardVerdictRow> = {}): BoardVerdictRow {
  return {
    id: 1,
    claim_hash: "hash-one",
    claim: { kind: "challenge", target: TARGET, payee: PAYEE, priceUsdc: "0.005" },
    evidence: { source: "test" },
    bond: { address: SUBMITTER, amount: "1000000", commitment: null },
    submitter: SUBMITTER,
    verdict: "accepted",
    check_id: CHECK_IDS.challenge,
    observed: null,
    reason: null,
    bond_status: "released",
    created_at: "2026-12-14T12:00:00.000Z",
    ...overrides,
  };
}

const validBody = () => ({
  claim: { kind: "challenge", target: TARGET },
  evidence: { source: "manual probe", observedAt: "2026-12-14T12:00:00Z" },
  bond: { address: SUBMITTER, amount: "1000000" },
});

describe("submission parsing accepts {claim, evidence, bond} and refuses malformed shapes", () => {
  it("accepts a well-formed body and canonicalises the claim, bond and target", () => {
    const parsed = parseSubmission(validBody());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.submission.claim.target).toBe("https://seller.example/resource");
    expect(parsed.submission.bond.address).toBe(SUBMITTER);
    expect(parsed.submission.claimHash).toMatch(/^[0-9a-f]{64}$/);
    expect(parsed.submission.claimHash).toBe(claimHashFor(parsed.submission.claim));
  });

  it("normalises bare hosts, hyphenated kinds and decimal prices", () => {
    const parsed = parseSubmission({
      claim: { kind: "corrected-price", target: "seller.example", priceUsdc: "0.0050", payee: PAYEE.toUpperCase() },
      evidence: { source: "test" },
      bond: { address: SUBMITTER.toUpperCase().replace("0X", "0x"), amount: 2500 },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.submission.claim.kind).toBe("corrected_price");
    expect(parsed.submission.claim.target).toBe("https://seller.example/");
    expect(parsed.submission.claim.priceUsdc).toBe("0.005");
    expect(parsed.submission.claim.payee).toBe(PAYEE);
    expect(parsed.submission.bond.address).toBe(SUBMITTER);
    expect(parsed.submission.bond.amount).toBe("2500");
  });

  it("refuses a non-public target, a missing evidence object and an invalid bond before any check runs", () => {
    const privateTarget = parseSubmission({ ...validBody(), claim: { kind: "challenge", target: "http://127.0.0.1/x" } });
    expect(privateTarget.ok).toBe(false);
    if (!privateTarget.ok) expect(privateTarget.reason).toMatch(/https|public host/i);

    const noEvidence = parseSubmission({ ...validBody(), evidence: {} });
    expect(noEvidence.ok).toBe(false);

    const malformedEvidence = parseSubmission({ ...validBody(), evidence: "seen it" });
    expect(malformedEvidence.ok).toBe(false);

    const badBond = parseSubmission({ ...validBody(), bond: { address: "not-an-address", amount: "1" } });
    expect(badBond.ok).toBe(false);

    const zeroBond = parseSubmission({ ...validBody(), bond: { address: "0x0000000000000000000000000000000000000000", amount: "1" } });
    expect(zeroBond.ok).toBe(false);

    const zeroAmount = parseSubmission({ ...validBody(), bond: { address: SUBMITTER, amount: "0" } });
    expect(zeroAmount.ok).toBe(false);
  });

  it("requires the fields each claim kind needs and refuses fields that contradict a dead-host claim", () => {
    const missingPayee = parseSubmission({ ...validBody(), claim: { kind: "payee_binding", target: TARGET } });
    expect(missingPayee.ok).toBe(false);
    if (!missingPayee.ok) expect(missingPayee.reason).toMatch(/payee/i);

    const missingPrice = parseSubmission({ ...validBody(), claim: { kind: "corrected_price", target: TARGET } });
    expect(missingPrice.ok).toBe(false);
    if (!missingPrice.ok) expect(missingPrice.reason).toMatch(/price/i);

    const deadWithPayee = parseSubmission({
      ...validBody(),
      claim: { kind: "dead_host", target: TARGET, payee: PAYEE },
    });
    expect(deadWithPayee.ok).toBe(false);
  });

  it("gives the same canonical claim one hash regardless of evidence or submitter, and a different hash when the claim changes", () => {
    const first = parseSubmission(validBody());
    const second = parseSubmission({
      ...validBody(),
      evidence: { source: "another observer", note: "same claim, different evidence" },
      bond: { address: OTHER, amount: "999" },
    });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.submission.claimHash).toBe(second.submission.claimHash);

    const changed = parseSubmission({
      ...validBody(),
      claim: { kind: "challenge", target: TARGET, priceUsdc: "0.006" },
    });
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    expect(changed.submission.claimHash).not.toBe(first.submission.claimHash);
  });
});

describe("the verdict is decided by the board's probe, not by the evidence", () => {
  it("accepts a challenge claim only when the probe sees a payment challenge and any named values agree", async () => {
    const accepted = await evaluateClaim(claim({ payee: PAYEE, priceUsdc: "0.005" }), async () => observation());
    expect(accepted.verdict).toBe("accepted");
    expect(accepted.check).toBe("probe.challenge");
    expect(accepted.reason).toBeNull();
    expect(accepted.bondStatus).toBe("released");

    const wrongPayee = await evaluateClaim(claim({ payee: OTHER }), async () => observation());
    expect(wrongPayee.verdict).toBe("rejected");
    expect(wrongPayee.check).toBe("probe.challenge");
    expect(wrongPayee.reason).toMatch(/payee/i);
    expect(wrongPayee.bondStatus).toBe("slashed");

    const wrongPrice = await evaluateClaim(claim({ priceUsdc: "0.009" }), async () => observation());
    expect(wrongPrice.verdict).toBe("rejected");
    expect(wrongPrice.reason).toMatch(/0\.005.*0\.009/);

    const noChallenge = await evaluateClaim(claim(), async () => observation({ outcome: "no-challenge", status: 200, payTo: null, priceUsdc: null }));
    expect(noChallenge.verdict).toBe("rejected");
    expect(noChallenge.check).toBe("probe.challenge");
    expect(noChallenge.reason).toMatch(/without a payment challenge/i);
    expect(noChallenge.bondStatus).toBe("slashed");
  });

  it("accepts a dead-host claim only when the probe gets no answer", async () => {
    const accepted = await evaluateClaim(claim({ kind: "dead_host" }), async () =>
      observation({ outcome: "unreachable", status: null, payTo: null, priceUsdc: null, detail: "no answer within 10 seconds" }),
    );
    expect(accepted.verdict).toBe("accepted");
    expect(accepted.check).toBe("probe.dead_host");
    expect(accepted.bondStatus).toBe("released");

    const rejected = await evaluateClaim(claim({ kind: "dead_host" }), async () => observation());
    expect(rejected.verdict).toBe("rejected");
    expect(rejected.check).toBe("probe.dead_host");
    expect(rejected.reason).toMatch(/not a dead host/i);
    expect(rejected.bondStatus).toBe("slashed");
  });

  it("accepts a payee binding only when the challenge names that payee", async () => {
    const accepted = await evaluateClaim(claim({ kind: "payee_binding", payee: PAYEE }), async () => observation());
    expect(accepted.verdict).toBe("accepted");
    expect(accepted.check).toBe("probe.payee_binding");

    const rejected = await evaluateClaim(claim({ kind: "payee_binding", payee: OTHER }), async () => observation());
    expect(rejected.verdict).toBe("rejected");
    expect(rejected.check).toBe("probe.payee_binding");
    expect(rejected.reason).toMatch(/not the claimed/i);
  });

  it("accepts a corrected price only when the challenge quotes it", async () => {
    const accepted = await evaluateClaim(claim({ kind: "corrected_price", priceUsdc: "0.005" }), async () => observation());
    expect(accepted.verdict).toBe("accepted");
    expect(accepted.check).toBe("probe.corrected_price");

    const rejected = await evaluateClaim(claim({ kind: "corrected_price", priceUsdc: "0.01" }), async () => observation());
    expect(rejected.verdict).toBe("rejected");
    expect(rejected.check).toBe("probe.corrected_price");
    expect(rejected.reason).toMatch(/quotes 0\.005 USDC, not the claimed 0\.01/i);
    expect(rejected.bondStatus).toBe("slashed");
  });
});

describe("the board view credits accepted claims and shows rejected reasons once per claim", () => {
  it("lists accepted claims credited to their submitter and rejected claims with their reason", () => {
    const rejected = verdictRow({
      id: 2,
      claim_hash: "hash-two",
      verdict: "rejected",
      check_id: CHECK_IDS.corrected_price,
      reason: "the payment challenge quotes 0.005 USDC, not the claimed 0.01",
      bond_status: "slashed",
      claim: { kind: "corrected_price", target: TARGET, payee: null, priceUsdc: "0.01" },
      created_at: "2026-12-14T12:01:00.000Z",
    });
    const view = deriveMeasurementBoard([verdictRow(), rejected]);
    expect(view.totals).toEqual({ accepted: 1, rejected: 1, claimants: 1 });
    expect(view.accepted).toHaveLength(1);
    expect(view.rejected).toHaveLength(1);
    expect(view.credits).toEqual([{ address: SUBMITTER, acceptedCount: 1, lastAt: "2026-12-14T12:00:00.000Z" }]);

    const html = renderToStaticMarkup(createElement(MeasurementBoard, { view }));
    const text = html.replace(/<wbr\s*\/?>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(html).toContain("accepted");
    expect(html).toContain("credited to");
    expect(html).toContain("0x1111…1111");
    expect(text).toContain(rejected.reason!);
    expect(html).toContain("bond slashed");
    expect(html).toContain("probe.corrected_price");
    expect(text).toContain("no token or USDC moves");
  });

  it("proves the same claim twice does not earn twice — even if two rows were somehow stored", () => {
    const first = verdictRow({ id: 1, claim_hash: "same-claim", submitter: SUBMITTER });
    const replay = verdictRow({
      id: 2,
      claim_hash: "same-claim",
      submitter: OTHER,
      created_at: "2026-12-14T12:05:00.000Z",
    });
    const view = deriveMeasurementBoard([first, replay]);
    expect(view.accepted).toHaveLength(1);
    expect(view.totals).toEqual({ accepted: 1, rejected: 0, claimants: 1 });
    expect(view.credits).toHaveLength(1);
    expect(view.credits[0]).toMatchObject({ address: SUBMITTER, acceptedCount: 1 });
    expect(view.credits.some((credit) => credit.address === OTHER)).toBe(false);
  });

  it("counts two different accepted claims by one address as two credits", () => {
    const view = deriveMeasurementBoard([
      verdictRow({ id: 1, claim_hash: "claim-a" }),
      verdictRow({ id: 2, claim_hash: "claim-b", created_at: "2026-12-14T12:02:00.000Z" }),
    ]);
    expect(view.totals).toEqual({ accepted: 2, rejected: 0, claimants: 1 });
    expect(view.credits[0]).toEqual({ address: SUBMITTER, acceptedCount: 2, lastAt: "2026-12-14T12:02:00.000Z" });
  });

  it("renders an unavailable index as unavailable, never as an empty board", () => {
    const html = renderToStaticMarkup(
      createElement(MeasurementBoard, { view: null, unavailable: "the readings table did not answer" }),
    );
    expect(html).toContain("The verdict index is unavailable");
    expect(html).toContain("not an empty one");
    expect(html).not.toContain("No measurement verdict has been recorded yet");
  });

  it("summarises a stored claim without inventing fields", () => {
    expect(claimSummary({ kind: "dead_host", target: TARGET })).toBe(`dead host · ${TARGET}`);
    expect(claimSummary({ kind: "payee_binding", target: TARGET, payee: PAYEE })).toBe(
      `payee binding · ${TARGET} · payee ${PAYEE}`,
    );
    expect(claimSummary(null)).toBe("unreadable claim");
  });
});

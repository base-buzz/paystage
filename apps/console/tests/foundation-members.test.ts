import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  FOUNDATION_COUNTS,
  FOUNDATION_DISCOVERY_FILES,
  FOUNDATION_DISCOVERY_HEADLINE,
  FOUNDATION_DISCOVERY_MEMBERS,
  FOUNDATION_MEMBER_SCAN,
  FOUNDATION_MEMBERS,
  FOUNDATION_PAYABLE_LEAD,
  FOUNDATION_REACHABLE_MEMBERS,
  FOUNDATION_UNREACHABLE_MEMBERS,
  memberDiscoveryPublishesPayTo,
} from "@/lib/foundation-members";
import {
  ORTHOGONAL_CHALLENGE,
  ORTHOGONAL_COUNTS,
  ORTHOGONAL_PROBE,
  ORTHOGONAL_SPEC,
  orthogonalShapeLine,
  orthogonalSpecLine,
} from "@/lib/orthogonal-supply";

/**
 * #1282 — the Foundation member-discovery count is a published number, so it is re-derived from the rows.
 *
 * The failure these cases prevent: a hand-typed "six of 56" that survives after the member list, the probe
 * count or the discovery files move; a payable lead printed as a seller; or the dated snapshot turned into a
 * verdict ("members do not sell") by copy drift.
 */
const PAGE = readFileSync(
  resolve(__dirname, "../src/app/board-site/members/page.tsx"),
  "utf8",
);

describe("Foundation member discovery — the count is derived from the list", () => {
  it("has 64 listed hostnames, 56 reachable, 8 unreachable, 448 probes and 84 HTTP 200s", () => {
    expect(FOUNDATION_MEMBERS).toHaveLength(64);
    expect(FOUNDATION_REACHABLE_MEMBERS).toHaveLength(56);
    expect(FOUNDATION_UNREACHABLE_MEMBERS).toHaveLength(8);
    expect(FOUNDATION_COUNTS).toMatchObject({
      listed: 64,
      memberCards: 60,
      pageLinks: 4,
      reachable: 56,
      unreachable: 8,
      probes: 448,
      paths200: 84,
      payToHits: 0,
    });
    expect(FOUNDATION_REACHABLE_MEMBERS.reduce((sum, member) => sum + member.paths200, 0)).toBe(84);
    expect(FOUNDATION_MEMBER_SCAN.pathsPerHost).toBe(8);
    expect(FOUNDATION_MEMBER_SCAN.paths).toHaveLength(8);
  });

  it("names six discovery members, six OpenAPI specs and one MCP file", () => {
    expect(FOUNDATION_DISCOVERY_MEMBERS.map((member) => member.host).sort()).toEqual([
      "arkm.com",
      "celestia.org",
      "cloudflare.com",
      "monad.xyz",
      "moonpay.com",
      "orthogonal.com",
    ]);
    expect(FOUNDATION_COUNTS.discoveryMembers).toBe(6);
    expect(FOUNDATION_COUNTS.discoveryFiles).toBe(7);
    expect(FOUNDATION_COUNTS.openApiSpecs).toBe(6);
    expect(FOUNDATION_COUNTS.mcpFiles).toBe(1);
    expect(FOUNDATION_DISCOVERY_FILES.filter((file) => file.type === "mcp").map((file) => file.host)).toEqual([
      "cloudflare.com",
    ]);
    // R389's table omitted arkm.com/openapi.json from its six rows; the correction stays in the artefact.
    expect(FOUNDATION_MEMBER_SCAN.correctionNote).toMatch(/arkm\.com\/openapi\.json/);
  });

  it("says no member publishes a payTo, and no discovery file is a payment address", () => {
    expect(FOUNDATION_COUNTS.payToHits).toBe(0);
    expect(FOUNDATION_DISCOVERY_MEMBERS.every((member) => !memberDiscoveryPublishesPayTo(member))).toBe(true);
    expect(FOUNDATION_MEMBER_SCAN.payToNote).toMatch(/No member publishes a payment address/);
    expect(FOUNDATION_DISCOVERY_HEADLINE).toContain("No discovery file publishes a payTo.");
  });

  it("derives the headline the row asks for, with the date and probe count on the page", () => {
    expect(FOUNDATION_DISCOVERY_HEADLINE).toContain("Six of the Foundation's 56 reachable members");
    expect(FOUNDATION_DISCOVERY_HEADLINE).toContain("six OpenAPI specs and one MCP file");
    // The spec is live: the headline carries the latest re-read, not the first read.
    expect(FOUNDATION_DISCOVERY_HEADLINE).toContain("1,773 paths");
    expect(FOUNDATION_DISCOVERY_HEADLINE).toContain("(read 2026-12-25)");
    expect(FOUNDATION_DISCOVERY_HEADLINE).toContain("offers x402");
    expect(FOUNDATION_MEMBER_SCAN.probedOn).toBe("2026-12-15");
    expect(FOUNDATION_COUNTS.probes.toLocaleString("en-US")).toBe("448");
    // The page prints the date and the probe count from the artefact, not as literals.
    expect(PAGE).toContain("scan.probedOn");
    expect(PAGE).toContain("counts.probes");
    expect(PAGE).toContain("counts.paths200");
  });
});

describe("Foundation member discovery — the payable lead is a lead, not a seller", () => {
  it("names orthogonal.com as the one payable lead, with x402 in its protocols", () => {
    expect(FOUNDATION_PAYABLE_LEAD).not.toBeNull();
    expect(FOUNDATION_PAYABLE_LEAD?.host).toBe("orthogonal.com");
    expect(FOUNDATION_PAYABLE_LEAD?.path).toBe("/openapi.json");
    expect(FOUNDATION_PAYABLE_LEAD?.protocols).toContain("x402");
    expect(FOUNDATION_PAYABLE_LEAD?.payableLead).toBe(true);
    expect(FOUNDATION_DISCOVERY_FILES.filter((file) => file.payableLead)).toHaveLength(1);
  });

  it("labels it a member with live sellers, not the only one, and does not turn the dated level into a verdict", () => {
    expect(PAGE).toContain("Foundation member with live x402 sellers");
    expect(PAGE).toMatch(/all-member probe was not re-run/);
    expect(PAGE).toContain("A dated level, not a verdict");
    expect(PAGE).toMatch(/Leading indicator/);
    const publicCopy = `${PAGE}\n${FOUNDATION_DISCOVERY_HEADLINE}\n${FOUNDATION_MEMBER_SCAN.payToNote}\n${FOUNDATION_MEMBER_SCAN.correctionNote}`;
    expect(publicCopy.toLowerCase()).not.toContain("members do not sell");
    expect(publicCopy.toLowerCase()).not.toContain("the only one");
    expect(publicCopy.toLowerCase()).not.toContain("the one payable");
  });

  it("keeps the member list complete and the unreachable explicitly named", () => {
    expect(FOUNDATION_MEMBERS.every((member) => member.host.length > 0 && member.name.length > 0)).toBe(true);
    expect(FOUNDATION_UNREACHABLE_MEMBERS.map((member) => member.host).sort()).toEqual([
      "americanexpress.com",
      "cardanofoundation.org",
      "coinbase.com",
      "galaxiamoneytree.co.kr",
      "japan-contents-blockchain-initiative.org",
      "mastercard.us",
      "paypal.com",
      "quant.network",
    ]);
    expect(FOUNDATION_UNREACHABLE_MEMBERS.every((member) => (member.unreachableStatus ?? "").length > 0)).toBe(true);
    expect(FOUNDATION_UNREACHABLE_MEMBERS.every((member) => member.discovery.length === 0)).toBe(true);
    expect(FOUNDATION_MEMBERS.filter((member) => member.kind === "page-link")).toHaveLength(4);
  });
});

describe("Orthogonal supply (#1530) — the spec is counted, the 402 header is the payee", () => {
  it("derives every number the card prints from the committed snapshot", () => {
    expect(ORTHOGONAL_SPEC.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ORTHOGONAL_COUNTS.prefixes).toBe(ORTHOGONAL_PROBE.rows.length);
    expect(ORTHOGONAL_COUNTS.answered402).toBe(ORTHOGONAL_PROBE.rows.filter((row) => row.status === 402).length);
    expect(ORTHOGONAL_COUNTS.distinctPayees).toBe(
      new Set(ORTHOGONAL_PROBE.rows.map((row) => row.payTo).filter(Boolean)).size,
    );
    // Sharing is counted from the groups, not from prefixes − payees: the one prefix that
    // answered 502 named no payee, so it shares nothing.
    expect(ORTHOGONAL_COUNTS.prefixesSharingAPayee).toBe(
      ORTHOGONAL_PROBE.sharedPayeeGroups.reduce((sum, group) => sum + group.length - 1, 0),
    );
    expect(ORTHOGONAL_COUNTS.prefixesSharingAPayee).toBeLessThan(ORTHOGONAL_COUNTS.prefixes);
    expect(orthogonalShapeLine()).toContain(`${ORTHOGONAL_COUNTS.prefixes} provider prefixes`);
    expect(orthogonalShapeLine()).toContain(`${ORTHOGONAL_COUNTS.answered402} answering HTTP 402`);
    expect(orthogonalShapeLine()).toContain(`${ORTHOGONAL_COUNTS.distinctPayees} gateway payees`);
    expect(orthogonalSpecLine()).toContain(ORTHOGONAL_SPEC.readOn);
    expect(orthogonalSpecLine()).toContain(`${ORTHOGONAL_SPEC.paths.toLocaleString("en-US")} paths`);
    expect(orthogonalSpecLine()).toContain(`${ORTHOGONAL_SPEC.paymentInfoOperations.toLocaleString("en-US")} operations`);
  });

  it("says the payTo is in the payment-required header and not the OpenAPI", () => {
    expect(ORTHOGONAL_SPEC.payToStrings).toEqual({ payTo: 0, pay_to: 0, payee: 0 });
    expect(ORTHOGONAL_CHALLENGE.header).toBe("payment-required");
    expect(ORTHOGONAL_CHALLENGE.payToLocation).toBe("accepts[0].payTo");
    expect(PAGE).toContain("{ORTHOGONAL_COUNTS.specPayToStrings} payTo strings");
    expect(PAGE).toContain("<code>payment-required</code>");
    expect(PAGE).toContain("<code>accepts[0].payTo</code>");
    expect(ORTHOGONAL_PROBE.rows.filter((row) => row.status === 402).every((row) => row.header === "payment-required")).toBe(true);
    // The page prints the header and the spec URL from the snapshot, and tells a reader how to recount.
    expect(PAGE).toContain("ORTHOGONAL_SPEC.url");
    expect(PAGE).toContain("payment-required");
    expect(PAGE).toContain("orthogonal-supply.mjs");
  });

  it("names Orthogonal a member with live sellers, never the only selling member", () => {
    expect(PAGE).toContain("Orthogonal — Foundation member with live x402 sellers");
    expect(PAGE).not.toMatch(/the (?:one|only) (?:payable|selling) member/i);
  });
});

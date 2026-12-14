import "server-only";

import type { MarketDiscoveryFile, MarketListing, MarketProbeGate } from "@/lib/marketplace";
import type { MarketProbeOutcome } from "@/lib/marketplace-probe";
import { inspectMarketSeller } from "@/lib/marketplace-probe";
import { markMarketListingRefused, saveMarketListing } from "@/lib/marketplace-store";
import { upsertRow } from "@/lib/supabase";

/**
 * One seller submission, shared by `/api/market/list` and the older `/api/board/submit`.
 *
 * The URL is validated before anything fetches it; the probe then decides. The old
 * `board_submissions` row keeps its probe label for every outcome, while `marketplace_listings` is
 * written only when the gate passes — a refused host is never listed, and a host that was listed
 * before and now fails the gate is flipped to unlisted with its refusal reason.
 */

export interface SubmitListingResult {
  ok: boolean;
  listed: boolean;
  host: string;
  outcome: MarketProbeOutcome;
  probedAt: string;
  status: number | null;
  payTo: string | null;
  network: string | null;
  priceUsdc: string | null;
  detail: string | null;
  challengeBytes: number | null;
  gate: MarketProbeGate;
  discovery: MarketDiscoveryFile[];
  listing: MarketListing | null;
  /** The legacy board_submissions row was written (the probe label is stored for every outcome). */
  stored: boolean;
  /** The marketplace_listings row was written, which is what makes the resource appear in the directory. */
  directoryStored: boolean;
  meaning: string;
  reason?: string;
}

export async function submitMarketListing(url: string, host: string): Promise<SubmitListingResult> {
  const probe = await inspectMarketSeller(url);

  const storedRow = await upsertRow<{ host: string }>(
    "board_submissions",
    {
      url,
      host,
      outcome: probe.outcome,
      probed_at: probe.probedAt,
      pay_to: probe.payTo,
      network: probe.network,
      price_usdc: probe.priceUsdc,
      detail: probe.detail,
    },
    "host",
  );
  const stored = storedRow !== null;

  if (!probe.gate.ok || !probe.listing) {
    const reason = probe.gate.reason ?? "the listing gate refused this resource";
    await markMarketListingRefused(host, reason, probe.probedAt);
    return {
      ok: false,
      listed: false,
      host,
      outcome: probe.outcome,
      probedAt: probe.probedAt,
      status: probe.status,
      payTo: probe.payTo,
      network: probe.network,
      priceUsdc: probe.priceUsdc,
      detail: probe.detail,
      challengeBytes: probe.challengeBytes,
      gate: probe.gate,
      discovery: probe.discovery,
      listing: null,
      stored,
      directoryStored: false,
      meaning:
        probe.outcome === "unreachable"
          ? "the URL did not answer — there is no live 402 to list"
          : probe.outcome === "no-challenge"
            ? `the URL answered, but not with a live 402 carrying a resolvable payee — not listed (${reason})`
            : `the 402 failed the listing gate — not listed (${reason})`,
      reason,
    };
  }

  const directoryStored = await saveMarketListing(probe.listing);
  if (!directoryStored) {
    const reason = "the resource passed the gate, but the marketplace directory could not store the listing — try again";
    return {
      ok: false,
      listed: false,
      host,
      outcome: probe.outcome,
      probedAt: probe.probedAt,
      status: probe.status,
      payTo: probe.payTo,
      network: probe.network,
      priceUsdc: probe.priceUsdc,
      detail: probe.detail,
      challengeBytes: probe.challengeBytes,
      gate: probe.gate,
      discovery: probe.discovery,
      listing: probe.listing,
      stored,
      directoryStored,
      meaning: "the gate passed but the listing was not saved, so it does not appear in the directory",
      reason,
    };
  }

  return {
    ok: true,
    listed: true,
    host,
    outcome: probe.outcome,
    probedAt: probe.probedAt,
    status: probe.status,
    payTo: probe.payTo,
    network: probe.network,
    priceUsdc: probe.priceUsdc,
    detail: probe.detail,
    challengeBytes: probe.challengeBytes,
    gate: probe.gate,
    discovery: probe.discovery,
    listing: probe.listing,
    stored,
    directoryStored,
    meaning: `listed: the resource answered a live 402 with a resolvable payee, and ${probe.listing.discovery.filter((file) => file.published).length} of ${probe.listing.discovery.length} discovery files were found. ${probe.listing.custody.statement}`,
  };
}

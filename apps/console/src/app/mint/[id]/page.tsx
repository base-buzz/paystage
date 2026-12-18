import type { Metadata } from "next";
import { notFound } from "next/navigation";

import "../../landing.css";
import { buildHostedChallenge } from "@/lib/hosted-challenge";
import { readHostedEndpoint } from "@/lib/hosted-registry";
import { parseChallenge } from "@/lib/mint/challenge";
import { evaluateReceipt, type MintRequestRow } from "@/lib/mint/receipt";
import { readMintRequest } from "@/lib/mint/store";
import { activeTakedownFor } from "@/lib/mint/takedown-store";

import { ReceiptView } from "./ReceiptView";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "Mint receipt — mint402",
  description: "The endpoint URL, the payTo, the listing and the first live x402 challenge, with the time it was captured.",
  robots: { index: false, follow: false },
};

const UNAVAILABLE: Record<"not_configured" | "unreadable", string> = {
  not_configured:
    "The mint store is not configured on this deployment, so this page cannot read the request. That is a missing setting, not a missing mint.",
  unreadable:
    "The mint store could not be read just now, so this page cannot say whether the request exists. That is a failure on our side, not a missing mint.",
};

/**
 * `/mint/<id>` — the proof.
 *
 * The row is read from the store, then the endpoint is called **once** while this page renders. The receipt exists
 * only if that call returns a readable 402; otherwise the page says there is no receipt and prints none. A stored
 * first-challenge header is displayed as the mint-time capture and never substitutes for the live check.
 */
/**
 * Rebuild the endpoint's challenge from its live registry row.
 *
 * This is the fallback the receipt needs in production: `mint402.xyz` and the endpoint it names are served by the
 * same Worker, so a server-to-server `fetch` to the public hostname is answered by Cloudflare with 522/523 rather
 * than by the route. Reading the row and calling `buildHostedChallenge` is the endpoint's own code path — the same
 * header bytes the wire would carry — and the page still prints the curl a reader runs from outside.
 */
async function rebuildFromRegistry(row: MintRequestRow) {
  // A suspended endpoint must not get a rebuilt challenge through the same-worker fallback (#1243).
  const takedown = await activeTakedownFor(row.endpoint_slug);
  if (!takedown.ok || takedown.takedown) return null;
  const lookup = await readHostedEndpoint(row.endpoint_slug);
  if (!lookup.ok || !lookup.endpoint) return null;
  const built = await buildHostedChallenge(lookup.endpoint, row.endpoint_url);
  return parseChallenge(
    402,
    new Headers({
      "payment-required": built.header,
      ...(built.wwwAuthenticate ? { "www-authenticate": built.wwwAuthenticate } : {}),
    }),
    JSON.stringify({ ...built.paymentRequired, ...(built.privateRails ? { private_rails: built.privateRails } : {}) }),
    new Date().toISOString(),
  );
}

export default async function MintReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const read = await readMintRequest(id);

  if (!read.ok) {
    if (read.reason === "not_found") notFound();
    return (
      <main className="lp">
        <div className="lp-wrap" style={{ paddingTop: 72, paddingBottom: 96 }}>
          <section className="mx-auto max-w-3xl border border-amber-500/40 bg-amber-500/5 p-6">
            <h1 className="font-serif text-2xl font-semibold text-ink">Receipt unavailable</h1>
            <p className="mt-3 text-sm leading-relaxed text-ink/75">{UNAVAILABLE[read.reason]}</p>
          </section>
        </div>
      </main>
    );
  }

  const takedown = await activeTakedownFor(read.row.endpoint_slug);
  const outcome = await evaluateReceipt(read.row, { fetch, rebuild: rebuildFromRegistry, takedown });

  return (
    <main className="lp">
      <div className="lp-wrap" style={{ paddingTop: 48, paddingBottom: 96 }}>
        <div className="mx-auto max-w-3xl px-6 sm:px-10">
          <p className="mb-6 text-[11px] uppercase tracking-[0.14em] text-ink/45">
            A receipt is a live challenge, not a saved promise.
          </p>
        </div>
        <ReceiptView row={read.row} outcome={outcome} />
      </div>
    </main>
  );
}

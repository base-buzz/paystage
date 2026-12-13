import Link from "next/link";

import { formatPriceMicros, networkLabel } from "@/lib/hosted-endpoints";
import { atomicUsdc } from "@/lib/mint/challenge";
import type { MintRequestRow, ReceiptOutcome } from "@/lib/mint/receipt";

/**
 * The receipt, on paper.
 *
 * This is the one page in the portfolio where glass is explicitly wrong: a seller screenshots it, and frosted text is
 * a worse screenshot. No border is translucent, no backdrop is blurred, and every value is mono so it can be compared
 * character by character with the challenge it cites.
 *
 * When there is no challenge the page says that once, plainly, and prints no receipt card. It does show the request's
 * own facts (the endpoint URL and when it was checked), because "we called it and it answered 200" is an answer.
 */
const PAPER =
  "mx-auto max-w-3xl border border-black/15 bg-[#fbfaf6] px-6 py-8 text-[#161616] shadow-[0_1px_2px_rgba(0,0,0,0.08)] sm:px-10";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-[11px] uppercase tracking-[0.08em] text-black/45">{label}</dt>
      <dd className="break-all font-mono text-[13px] leading-relaxed text-black/85">{children}</dd>
    </>
  );
}

export function ReceiptView({ row, outcome }: { row: MintRequestRow; outcome: ReceiptOutcome }) {
  if (!outcome.ok) {
    return (
      <section className={PAPER} aria-labelledby="no-receipt">
        <p className="text-[11px] uppercase tracking-[0.14em] text-black/45">mint402 · no receipt</p>
        <h1 className="mt-2 font-serif text-2xl font-semibold" id="no-receipt">
          No receipt was issued.
        </h1>
        <p className="mt-3 max-w-xl text-sm leading-relaxed text-black/70">{outcome.detail}.</p>
        <dl className="mt-6 grid gap-x-6 gap-y-3 sm:grid-cols-[10rem_1fr]">
          <Row label="Endpoint">{row.endpoint_url}</Row>
          <Row label="Checked at">{outcome.checkedAt}</Row>
          <Row label="HTTP status">{outcome.status === null ? "no answer" : outcome.status}</Row>
          <Row label="Request">{row.id}</Row>
        </dl>
        <p className="mt-6 text-xs leading-relaxed text-black/50">
          A receipt is a record of a live 402 challenge, not a record that a mint row exists. We do not print one when
          the challenge does not come back.
        </p>
        <p className="mt-4 text-sm">
          <Link className="underline" href="/">
            Mint another source
          </Link>
        </p>
      </section>
    );
  }

  const challenge = outcome.live;
  const amountUsd = atomicUsdc(challenge.amountAtomic);
  const price = amountUsd === null ? "not stated by the challenge" : formatPriceMicros(Math.round(amountUsd * 1_000_000));
  const payload = challenge.payload ? JSON.stringify(challenge.payload, null, 2) : null;

  return (
    <article className={PAPER} aria-labelledby="receipt-title">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-black/15 pb-4">
        <p className="text-[11px] uppercase tracking-[0.14em] text-black/45">mint402 · receipt</p>
        <p className="font-mono text-[11px] text-black/50">issued from a live call</p>
      </header>

      <h1 className="mt-5 font-serif text-2xl font-semibold leading-snug" id="receipt-title">
        {row.title ?? row.final_url}
      </h1>
      <p className="mt-1 text-xs text-black/50">
        source read {row.status_code} · {row.content_type ?? "content type not declared"}
      </p>

      <dl className="mt-6 grid gap-x-6 gap-y-3 sm:grid-cols-[10rem_1fr]">
        <Row label="Endpoint URL">{row.endpoint_url}</Row>
        <Row label="payTo">{challenge.payTo ?? "not stated by the challenge"}</Row>
        <Row label="Listing">
          <Link className="underline" href={row.listing_url}>
            {row.listing_url}
          </Link>
        </Row>
        <Row label="Price">{price}</Row>
        <Row label="Network">{challenge.network ? networkLabel(challenge.network) : "not stated by the challenge"}</Row>
        <Row label="Challenge status">{challenge.status}</Row>
        <Row label="Captured at">{challenge.capturedAt}</Row>
        <Row label="WWW-Authenticate">
          {challenge.wwwAuthenticate ?? "not sent (x402 v2 carries the terms in PAYMENT-REQUIRED)"}
        </Row>
        <Row label="Request">{row.id}</Row>
      </dl>

      <section className="mt-8 border-t border-black/15 pt-5" aria-labelledby="challenge-heading">
        <h2 className="text-[11px] uppercase tracking-[0.12em] text-black/45" id="challenge-heading">
          The 402 challenge
        </h2>
        {outcome.first ? (
          <p className="mt-1 text-xs text-black/55">
            First captured at mint: {outcome.first.capturedAt}. The live call this page made saw the same challenge at{" "}
            {challenge.capturedAt}.
          </p>
        ) : (
          <p className="mt-1 text-xs text-black/55">
            No challenge was stored at mint time. The challenge below is the one this page received at {challenge.capturedAt}.
          </p>
        )}

        <p className="mt-4 text-[11px] uppercase tracking-[0.06em] text-black/45">PAYMENT-REQUIRED</p>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all bg-black/[0.03] p-3 font-mono text-[11px] leading-relaxed text-black/75">
          {challenge.header ?? "absent"}
        </pre>

        <p className="mt-4 text-[11px] uppercase tracking-[0.06em] text-black/45">Decoded payload</p>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all bg-black/[0.03] p-3 font-mono text-[11px] leading-relaxed text-black/75">
          {payload ?? "the challenge body was not JSON"}
        </pre>
      </section>

      <footer className="mt-8 border-t border-black/15 pt-4 text-xs leading-relaxed text-black/50">
        This receipt records a 402 challenge that mint402 observed by calling the endpoint above at{" "}
        {challenge.capturedAt}. It is evidence of the payment terms, not a payment, not a settlement, and not a listing on
        a third-party index. The price is what the challenge carried; the source remains the seller&rsquo;s.
      </footer>
    </article>
  );
}

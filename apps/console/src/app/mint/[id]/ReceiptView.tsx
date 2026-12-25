import Link from "next/link";

import { WrappedValue } from "@/components/WrappedValue";
import { RouteAcceptsLine } from "@/components/RouteAcceptsLine";
import { formatPriceMicros } from "@/lib/hosted-endpoints";
import { atomicUsdc } from "@/lib/mint/challenge";
import { DEFAULT_MINT_PAY_TO } from "@/lib/mint/config";
import type { MintRequestRow, ReceiptOutcome } from "@/lib/mint/receipt";
import { DERIVED_RATE_NOTE, derivedRateSentence, payloadTierForRow } from "@/lib/mint/tier";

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

/** The source's host is a readable receipt title when the source published no `<title>`. */
function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

/** Base64 is one token; wrap it at 76 columns so the receipt does not print a solid grey block. */
function wrapBase64(value: string): string {
  return value.replace(/(.{76})/g, "$1\n").trim();
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-[11px] uppercase tracking-[0.08em] text-black/60">{label}</dt>
      <dd className="min-w-0 break-words pr-2 font-mono text-[13px] leading-relaxed text-black/85 [overflow-wrap:anywhere]">{children}</dd>
    </>
  );
}

export function ReceiptView({ row, outcome }: { row: MintRequestRow; outcome: ReceiptOutcome }) {
  if (!outcome.ok) {
    return (
      <section className={PAPER} aria-labelledby="no-receipt">
        <p className="text-[11px] uppercase tracking-[0.14em] text-black/70">mint402 · no receipt</p>
        <h1 className="mt-2 font-serif text-2xl font-semibold" id="no-receipt">
          No receipt was issued.
        </h1>
        <p className="mt-3 max-w-xl break-words text-sm leading-relaxed text-black/70">
          {outcome.detail}
          {/[.!?]$/.test(outcome.detail) ? "" : "."}
        </p>
        <dl className="mt-6 grid gap-x-6 gap-y-3 sm:grid-cols-[10rem_1fr]">
          <Row label="Endpoint">{row.endpoint_url}</Row>
          <Row label="Checked at">{outcome.checkedAt}</Row>
          <Row label="HTTP status">{outcome.status === null ? "no answer" : outcome.status}</Row>
          <Row label="Request">{row.id}</Row>
        </dl>
        <p className="mt-6 text-xs leading-relaxed text-black/70">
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
  const payeeSource: "seller" | "default" =
    row.pay_to_source ?? (row.pay_to.toLowerCase() === DEFAULT_MINT_PAY_TO.toLowerCase() ? "default" : "seller");
  const challengeMicros =
    challenge.amountAtomic && /^\d+$/.test(challenge.amountAtomic) ? Number(challenge.amountAtomic) : null;
  const priceMicros =
    challengeMicros !== null && Number.isSafeInteger(challengeMicros) && challengeMicros > 0
      ? challengeMicros
      : row.price_micro_usd;
  const payloadTier = payloadTierForRow({ bytes: row.bytes, price_basis: row.price_basis });
  const derivedRate = payloadTier && priceMicros > 0 ? derivedRateSentence(priceMicros, payloadTier) : null;

  return (
    <article className={PAPER} aria-labelledby="receipt-title">
      <header className="flex flex-col items-start gap-1 border-b border-black/15 pb-4 sm:flex-row sm:flex-wrap sm:items-baseline sm:justify-between sm:gap-2">
        <p className="text-[11px] uppercase tracking-[0.14em] text-black/70">mint402 · receipt</p>
        <p className="font-mono text-[11px] text-black/70">
          {outcome.via === "http" ? "issued from a live call" : "rebuilt from the live registry"}
        </p>
      </header>

      <h1 className="mt-5 break-words font-serif text-2xl font-semibold leading-snug" id="receipt-title">
        {row.title ?? hostOf(row.final_url)}
      </h1>
      <p className="mt-1 text-xs text-black/70">
        source read {row.status_code} · {row.content_type ?? "content type not declared"}
      </p>
      <RouteAcceptsLine
        networks={challenge.accepts.map((accept) => accept.network)}
        readAt={challenge.capturedAt}
        className="mt-2 font-mono text-[12px] leading-relaxed text-black/80"
      />

      <dl className="mt-6 grid gap-x-6 gap-y-3 sm:grid-cols-[10rem_1fr]">
        <Row label="Source (seller-declared)">
          <WrappedValue value={row.source_url} />
        </Row>
        <Row label="Fetched URL">
          <WrappedValue value={row.final_url} />
        </Row>
        <Row label="Endpoint URL">
          <WrappedValue value={row.endpoint_url} />
        </Row>
        <Row label="Payee">
          {challenge.payTo ?? "not stated by the challenge"}
          {challenge.payTo ? (
            <span className="mt-1 block font-sans text-[12px] leading-relaxed text-black/70">
              {payeeSource === "seller"
                ? "Seller-supplied payout address. The challenge names it; mint402 does not collect through its own address or take custody."
                : "Deployment default (no seller address was supplied). The challenge names the mint402 treasury."}
            </span>
          ) : null}
        </Row>
        <Row label="Listing">
          <Link className="underline" href={row.listing_url}>
            <WrappedValue value={row.listing_url} />
          </Link>
        </Row>
        <Row label="Price">{price}</Row>
        <Row label="Source bytes">{row.bytes.toLocaleString("en-US")} bytes</Row>
        {derivedRate ? (
          <Row label="Derived $/MB">
            {derivedRate}
            <span className="mt-1 block font-sans text-[12px] leading-relaxed text-black/70">{DERIVED_RATE_NOTE}</span>
          </Row>
        ) : null}
        {row.data_kind ? (
          <Row label="Dataset">{row.data_kind === "history" ? "history series" : "current value"}</Row>
        ) : null}
        {row.price_basis ? <Row label="Price basis">{row.price_basis}</Row> : null}
        <Row label="Payment rail">
          {row.private_rail === "blind-pack" ? (
            <>
              Private rail — blind-pack (prepaid Privacy Pass tokens; one x402 payment buys 100, each call presents
              one and makes no chain call)
              <span className="mt-1 block break-words font-mono text-[12px] leading-relaxed text-black/70">
                pack: {new URL(`/api/hosted/${row.endpoint_slug}/pack`, row.endpoint_url).href}
              </span>
            </>
          ) : (
            "Standard x402 per-call rail"
          )}
        </Row>
        <Row label="Challenge status">{challenge.status}</Row>
        <Row label="Captured at">{challenge.capturedAt}</Row>
        <Row label="WWW-Authenticate">
          {challenge.wwwAuthenticate ?? "not sent (x402 v2 carries the terms in PAYMENT-REQUIRED)"}
        </Row>
        <Row label="Accepted by wallet">
          {row.wallet_address ? <WrappedValue value={row.wallet_address} /> : "not recorded at mint (row predates terms acceptance)"}
        </Row>
        <Row label="Terms">
          {row.terms_hash ? (
            <>
              {row.terms_version ?? "version not recorded"} · sha256{" "}
              <WrappedValue value={row.terms_hash} breakEvery={16} />
              {row.terms_accepted_at ? (
                <>
                  {" "}· accepted <WrappedValue value={row.terms_accepted_at} />
                </>
              ) : null}
            </>
          ) : (
            "not recorded at mint (row predates terms acceptance)"
          )}
        </Row>
        <Row label="Request">{row.id}</Row>
      </dl>

      <section className="mt-8 border-t border-black/15 pt-5" aria-labelledby="challenge-heading">
        <h2 className="text-[11px] uppercase tracking-[0.12em] text-black/70" id="challenge-heading">
          The 402 challenge
        </h2>
        {outcome.first ? (
          <p className="mt-1 text-xs text-black/75">
            First captured at mint: {outcome.first.capturedAt}.{" "}
            {outcome.via === "http"
              ? `The live call this page made saw the same challenge at ${challenge.capturedAt}.`
              : `The registry rebuilt the same challenge at ${challenge.capturedAt}.`}
          </p>
        ) : (
          <p className="mt-1 text-xs text-black/75">
            No challenge was stored at mint time. The challenge below is the one this page{" "}
            {outcome.via === "http" ? "received" : "rebuilt from the live registry"} at {challenge.capturedAt}.
          </p>
        )}

        <p className="mt-4 text-[11px] uppercase tracking-[0.06em] text-black/70">PAYMENT-REQUIRED</p>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words bg-black/[0.03] p-3 font-mono text-[11px] leading-relaxed text-black/75">
          {challenge.header ? wrapBase64(challenge.header) : "absent"}
        </pre>

        <p className="mt-4 text-[11px] uppercase tracking-[0.06em] text-black/70">Decoded payload</p>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words bg-black/[0.03] p-3 font-mono text-[11px] leading-relaxed text-black/75">
          {payload ?? "the challenge body was not JSON"}
        </pre>

        <p className="mt-6 text-[11px] uppercase tracking-[0.12em] text-black/70">Verify it yourself</p>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words bg-black/[0.03] p-3 font-mono text-[11px] leading-relaxed text-black/75">
          {`curl -sS -D - -o /dev/null ${row.endpoint_url}`}
        </pre>
        <p className="mt-2 text-xs leading-relaxed text-black/70">
          Expect HTTP 402 from the endpoint and a <span className="font-mono">payment-required</span> header. Base64
          decode that header and it names the same payTo and amount printed above. That curl is the outside-the-Worker
          check this page cannot make for itself.
        </p>

        {outcome.via === "registry" ? (
          <p className="mt-3 text-xs leading-relaxed text-black/70">
            This endpoint is on the same Worker as this receipt, so a server-to-server call to its public hostname is
            blocked by Cloudflare (522/523), not answered by the route. The page read the endpoint&rsquo;s registry row at{" "}
            {outcome.checkedAt} and rebuilt the challenge with the endpoint&rsquo;s own code; the curl above is how the
            wire answers a stranger.
          </p>
        ) : null}
      </section>

      <footer className="mt-8 border-t border-black/15 pt-4 text-xs leading-relaxed text-black/70">
        {outcome.via === "http"
          ? `This receipt records a 402 challenge that mint402 observed by calling the endpoint above at ${challenge.capturedAt}.`
          : `This receipt records the 402 challenge the endpoint above produces, rebuilt from its live registry row at ${challenge.capturedAt}.`}{" "}
        It is evidence of the payment terms, not a payment, not a settlement, and not a listing on a third-party index.
        The price is what the challenge carried; the source remains the seller&rsquo;s.
      </footer>
    </article>
  );
}

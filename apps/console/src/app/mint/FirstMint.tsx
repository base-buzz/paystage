import Link from "next/link";

import walk from "@/lib/mint/first-walk.json";
import { DERIVED_RATE_NOTE, PREVIEW_TIER, derivedRateSentence } from "@/lib/mint/tier";

/**
 * The first real mint, on paper.
 *
 * This is the row's proof, not a description of the flow: one third-party source, fetched, priced, minted, and the
 * 402 challenge that came back, with the values written by the run rather than typed into the copy. Every number here
 * reads from `first-walk.json`, which the measurement registry covers, so a stale figure fails `check-claims`.
 *
 * It says who ran it. It was the project team, not a stranger, and the honest limit below says so in the same section
 * as the proof — a receipt that overstates who held it is not proof.
 */
const PAPER =
  "border border-black/15 bg-[#fbfaf6] px-6 py-8 text-[#161616] shadow-[0_1px_2px_rgba(0,0,0,0.08)] sm:px-10";

/** Base64 is one token; wrap it at 76 columns so the receipt does not print a solid grey block. */
function wrapBase64(value: string): string {
  return value.replace(/(.{76})/g, "$1\n").trim();
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-[11px] uppercase tracking-[0.08em] text-black/70">{label}</dt>
      <dd className="min-w-0 break-words font-mono text-[13px] leading-relaxed text-black/85">{children}</dd>
    </>
  );
}

export function FirstMint() {
  const price = (walk.price.priceMicroUsd / 1_000_000).toFixed(3);
  const receiptPath = new URL(walk.mint.receiptUrl).pathname;

  return (
    <section className="mt-16 max-w-3xl scroll-mt-24" id="first-mint" aria-labelledby="first-mint">
      <p className="lp-eyebrow">THE FIRST MINT · {walk.run.at.slice(0, 10)}</p>
      <h2 className="lp-h2" id="first-mint">
        One real source, walked end to end.
      </h2>
      <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink/70">
        {walk.source.publisher} publishes {walk.source.what}. The project team ran this walk on{" "}
        {walk.run.at.slice(0, 10)}; it is not yet a stranger&rsquo;s mint. Every value below is the one the run returned,
        and the receipt carries the challenge.
      </p>

      <ol className="mt-6 list-decimal space-y-3 pl-5 text-sm leading-relaxed text-ink/75">
        <li>
          <strong className="text-ink">Described.</strong> The source was a URL we do not own:
          <a className="mt-1 block break-words font-mono text-[12px] underline" href={walk.source.url}>
            {walk.source.url}
          </a>
        </li>
        <li>
          <strong className="text-ink">Fetched.</strong> The inspector returned HTTP{" "}
          <span className="font-mono">{walk.inspect.status}</span> — {walk.inspect.bytes} bytes of{" "}
          {walk.inspect.contentType}, inspected at {walk.inspect.at}.
          <code className="mt-1 block break-words font-mono text-[12px]">
            POST {walk.inspect.endpoint}
          </code>
        </li>
        <li>
          <strong className="text-ink">Priced.</strong> The band was ${walk.price.lowUsd}–${walk.price.highUsd} per
          call, from {walk.price.sample} Base USDC advertised prices read {walk.price.readOn}; the recommended single
          price was <span className="font-mono">{price}</span>.
        </li>
        <li>
          <strong className="text-ink">Minted.</strong> The mint returned HTTP{" "}
          <span className="font-mono">{walk.mint.status}</span>. Receipt id{" "}
          <span className="break-words font-mono text-[12px]">{walk.mint.id}</span>, created {walk.mint.createdAt}.
          <code className="mt-1 block break-words font-mono text-[12px]">
            POST {walk.mint.endpoint}
          </code>
        </li>
        <li>
          <strong className="text-ink">Deployed.</strong> The registered endpoint answers HTTP{" "}
          <span className="font-mono">{walk.challenge.status}</span> with a{" "}
          <code className="font-mono text-[12px]">PAYMENT-REQUIRED</code> header; it names{" "}
          <span className="break-words font-mono text-[12px]">{walk.challenge.payTo}</span> and amount{" "}
          <span className="font-mono">{walk.challenge.amountAtomic}</span> atomic USDC on{" "}
          {walk.challenge.network}. The listing is{" "}
          <a className="underline" href={walk.mint.listingUrl}>
            the hosted-endpoint list
          </a>
          .
          <a className="mt-1 block break-words font-mono text-[12px] underline" href={walk.mint.endpointUrl}>
            {walk.mint.endpointUrl}
          </a>
        </li>
        <li>
          <strong className="text-ink">Receipt.</strong> The receipt page prints the endpoint, payTo, listing, price and
          the challenge, and issues nothing if the challenge is not there:
          <Link className="mt-1 block break-words font-mono text-[12px] underline" href={receiptPath}>
            {receiptPath}
          </Link>
        </li>
      </ol>

      <article className={`mt-10 scroll-mt-24 ${PAPER}`} id="first-receipt-card" aria-labelledby="first-receipt">
        <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-black/15 pb-4">
          <p className="text-[11px] uppercase tracking-[0.14em] text-black/70">mint402 · receipt</p>
          <p className="font-mono text-[11px] text-black/70">captured {walk.challenge.capturedAt}</p>
        </header>

        <h3 className="mt-5 font-serif text-2xl font-semibold leading-snug" id="first-receipt">
          {walk.source.what}
        </h3>
        <p className="mt-1 text-xs text-black/70">
          source read {walk.inspect.status} · {walk.inspect.contentType}
        </p>

        <dl className="mt-6 grid gap-x-6 gap-y-3 sm:grid-cols-[10rem_1fr]">
          <Row label="Endpoint URL">{walk.mint.endpointUrl}</Row>
          <Row label="payTo">{walk.challenge.payTo}</Row>
          <Row label="Listing">
            <a className="underline" href={walk.mint.listingUrl}>
              {walk.mint.listingUrl}
            </a>
          </Row>
          <Row label="Price">{price}</Row>
          <Row label="Source bytes">{walk.inspect.bytes.toLocaleString("en-US")} bytes</Row>
          <Row label="Derived $/MB">
            {derivedRateSentence(walk.price.priceMicroUsd, PREVIEW_TIER)}
            <span className="mt-1 block font-sans text-[12px] leading-relaxed text-black/70">{DERIVED_RATE_NOTE}</span>
          </Row>
          <Row label="Network">{walk.challenge.network}</Row>
          <Row label="Challenge status">{walk.challenge.status}</Row>
          <Row label="Captured at">{walk.challenge.capturedAt}</Row>
          <Row label="Request">{walk.mint.id}</Row>
        </dl>

        <p className="mt-6 text-[11px] uppercase tracking-[0.06em] text-black/70">PAYMENT-REQUIRED (as received)</p>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words bg-black/[0.03] p-3 font-mono text-[11px] leading-relaxed text-black/75">
          {wrapBase64(walk.challenge.header)}
        </pre>

        <p className="mt-4 text-[11px] uppercase tracking-[0.06em] text-black/70">Decoded payload</p>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words bg-black/[0.03] p-3 font-mono text-[11px] leading-relaxed text-black/75">
          {JSON.stringify(walk.challenge.payload, null, 2)}
        </pre>

        <p className="mt-6 text-[11px] uppercase tracking-[0.12em] text-black/70">Verify it yourself</p>
        <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words bg-black/[0.03] p-3 font-mono text-[11px] leading-relaxed text-black/75">
          {walk.verify.curl}
        </pre>
        <p className="mt-2 break-words text-xs leading-relaxed text-black/70">
          Look for HTTP {walk.verify.expectStatus} and {walk.verify.lookFor}. That curl is the outside-the-Worker check
          the receipt page cannot make for itself.
        </p>

        <footer className="mt-8 border-t border-black/15 pt-4 text-xs leading-relaxed text-black/70">
          This receipt records a 402 challenge observed by calling the endpoint above at {walk.challenge.capturedAt}. It
          is evidence of the payment terms, not a payment, not a settlement, and not a listing on a third-party index.
          The price is what the challenge carried; the source remains {walk.source.publisher}&rsquo;s.
        </footer>
      </article>

      <section className="mt-14 scroll-mt-24 border-t border-[color:var(--lp-line)] pt-6" id="proves" aria-labelledby="proves">
        <h2 className="text-sm font-semibold text-ink" id="proves">
          What this proves — and what it does not
        </h2>
        <div className="mt-4 grid gap-6 text-sm leading-relaxed text-ink/70 sm:grid-cols-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-ink/50">Proves</h3>
            <ul className="mt-2 list-disc space-y-2 pl-5">
              <li>
                A source outside this project was described by URL, fetched by the inspector, and returned HTTP{" "}
                {walk.inspect.status}.
              </li>
              <li>
                A price was derived from {walk.price.sample} advertised prices and carried into the endpoint as{" "}
                {walk.challenge.amountAtomic} atomic USDC.
              </li>
              <li>
                The minted endpoint answers a real x402 402 challenge with that price and payTo — verified here with the
                curl above, not by a stored promise.
              </li>
              <li>The receipt id and the listing are public and link to each other.</li>
            </ul>
          </div>
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-ink/50">Does not prove</h3>
            <ul className="mt-2 list-disc space-y-2 pl-5">
              <li>
                <strong className="text-ink">That a stranger did it.</strong> The project team ran this walk on{" "}
                {walk.run.at.slice(0, 10)}. One real source minted by someone outside the project is the next milestone,
                not this receipt.
              </li>
              <li>
                <strong className="text-ink">That anyone paid.</strong> No payment was made or settled. The receipt is a
                402 challenge, not a transfer; the facilitator is not exercised by it.
              </li>
              <li>
                <strong className="text-ink">That the data is the seller&rsquo;s to resell.</strong> {walk.source.publisher}{" "}
                still governs its use; mint402 does not check a seller&rsquo;s rights, and it does not license the source.
              </li>
              <li>
                <strong className="text-ink">That this is a separate deployment or a third-party listing.</strong> The
                endpoint is a registered row on this Worker, and the listing is our own hosted-endpoint list.
              </li>
              <li>
                <strong className="text-ink">That the source will still answer.</strong> A paid call fetches it live; this
                page pins no copy of it.
              </li>
            </ul>
          </div>
        </div>
      </section>
    </section>
  );
}

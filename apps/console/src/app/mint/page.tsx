import type { Metadata } from "next";
import Link from "next/link";

import "../landing.css";
import { mintPayTo } from "@/lib/mint/config";
import { mintPrice } from "@/lib/mint/pricing";
import { usd } from "@/lib/price-comparison";
import { FirstMint } from "./FirstMint";
import { MintWizard } from "./MintWizard";

/** Read MINT402_PAY_TO at request time so the named payTo matches the challenge the route mints. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "mint402 — turn one URL into a paying x402 endpoint",
  description:
    "Point us at your data. We fetch it, price it against what comparable x402 endpoints advertise, put a real 402 in front of it, and mint the receipt that proves the challenge.",
  alternates: { canonical: "https://mint402.xyz/" },
  openGraph: {
    type: "website",
    url: "https://mint402.xyz/",
    siteName: "mint402",
    title: "Turn one URL into a paying x402 endpoint.",
    description: "One URL in. A priced 402 endpoint and a paper receipt out — with the first challenge as evidence.",
  },
  twitter: {
    card: "summary",
    title: "Turn one URL into a paying x402 endpoint.",
    description: "One URL in. A priced 402 endpoint and a paper receipt out — with the first challenge as evidence.",
  },
};

/**
 * `/` on mint402.xyz, rewritten from `/mint` by the host rule in `next.config.ts`.
 *
 * One sentence, one action, and nothing else above the fold: the plan's first milestone is one source minted end to
 * end, not a wizard with six steps. The marketing header stays because this is the funnel where a stranger becomes a
 * seller, not the game.
 */
export default function MintHomePage() {
  const defaultPayTo = mintPayTo();
  const price = mintPrice();

  return (
    <div className="lp">
      <main className="lp-wrap" style={{ paddingTop: "clamp(20px, 5.5vw, 72px)", paddingBottom: 96 }}>
        <p className="lp-eyebrow">MINT402 · SELL WHAT YOU ALREADY HAVE</p>
        <h1 className="lp-h1" style={{ maxWidth: "22ch" }}>
          Turn one URL into a paying x402 endpoint.
        </h1>
        <p className="lp-lede" style={{ maxWidth: "52ch" }}>
          Paste the address of data you already publish. We fetch it, price it against what comparable x402 sellers ask,
          and put a 402 in front of it — then mint a paper receipt with the first challenge as proof.
        </p>

        {/* The nav's "How to mint" lands on the funnel's own wizard, not on an anchor that exists only on paystage.xyz. */}
        <section id="how" className="scroll-mt-24" aria-label="How to mint">
          <p className="mb-6 max-w-2xl text-sm leading-relaxed text-ink/65" id="pay-to-note">
            The payment&rsquo;s <code>payTo</code> is the address the 402 challenge tells the payer to send USDC to. This
            deployment&rsquo;s configured address is{" "}
            <span className="mt-1 block min-w-0 break-all pr-2 font-mono text-[11px] text-ink/80">{defaultPayTo}</span>
            <span className="mt-1 block">
              (<code>MINT402_PAY_TO</code>); any payout address you enter below replaces it on the minted challenge and the
              receipt.
            </span>
          </p>

          <MintWizard />
        </section>

        <section className="mt-8 max-w-2xl rounded-xl border border-[color:var(--lp-line)] bg-[color:var(--lp-surface)] p-5" aria-labelledby="byo-heading">
          <p className="lp-eyebrow">ALREADY HAVE A 402?</p>
          <h2 className="mt-1 text-base font-semibold text-ink" id="byo-heading">
            Register your own endpoint instead.
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink/65">
            If your server already answers an x402 402, keep it there: supply your URL, price, networks, payTo and
            metadata, or paste an <span className="font-mono">x402.json</span> URL to prefill the route. We record and
            probe it once; no data flows through our proxy. The hosted mint above stays the fallback when you only have a
            source URL.
          </p>
          <p className="mt-3 text-sm">
            <Link className="underline" href="/mint/register">
              Register an external endpoint
            </Link>
          </p>
        </section>

        <FirstMint />

        <section
          id="pricing"
          className="mt-14 max-w-2xl scroll-mt-24 border-t border-[color:var(--lp-line)] pt-6"
          aria-labelledby="pricing-heading"
        >
          <p className="lp-eyebrow">WHAT IT COSTS</p>
          <h2 className="mt-1 text-base font-semibold text-ink" id="pricing-heading">
            Minting costs nothing. The price is yours to set.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-ink/60">
            We take no minting fee and no share of what the endpoint charges: the 402 names the payTo you supply, and the
            payment settles there. If you leave payTo blank, it names this deployment&rsquo;s treasury — the field says so
            before you mint.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-ink/60">
            The recommended current-value price is <span className="font-mono">{usd(price.lowUsd)}</span> per call, in a
            band of <span className="font-mono">{price.text}</span>. {price.basis}
          </p>
          <p className="mt-3 text-xs leading-relaxed text-ink/50">
            A history series defaults to {usd(price.lowUsd * 2.5)} from that current band. You can change the price after
            minting; the receipt shows the price the challenge actually carries.
          </p>
        </section>

        <section className="mt-14 max-w-2xl border-t border-[color:var(--lp-line)] pt-6" aria-labelledby="corpus-licences">
          <h2 className="text-sm font-semibold text-ink" id="corpus-licences">
            Every dataset&rsquo;s licence, stated.
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink/60">
            The corpus admits a dataset only when the licence field its catalogue publishes is on the written allowlist.
            The licence page prints each dataset&rsquo;s attribution statement, licence link, non-endorsement line and
            share-alike notice — and says when a condition is absent.
          </p>
          <p className="mt-3 text-sm">
            <Link className="font-medium underline underline-offset-2" href="/mint/corpus">
              Read the corpus licence page →
            </Link>
          </p>
        </section>

        <section className="mt-14 max-w-2xl border-t border-[color:var(--lp-line)] pt-6" aria-labelledby="what-this-does">
          <h2 className="text-sm font-semibold text-ink" id="what-this-does">
            What minting does, exactly
          </h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink/70">
            <li>Registers a hosted endpoint on this Worker that answers a real x402 402 challenge.</li>
            <li>
              A preview mint forwards each paid call to the URL you pasted (https only, no redirects followed) and
              returns the first 64 KB. A dataset mint stores a snapshot at mint (up to 10 MB, refused above) and serves
              it in 64 KB reads after payment with <span className="font-mono">?offset=</span> or{" "}
              <span className="font-mono">?range=</span>.
            </li>
            <li>
              Or register your own endpoint instead: it stays on your server and receives your payments, and we only
              record and probe it.
            </li>
            <li>
              Writes the request row the receipt reads — including the source&rsquo;s byte size at mint — and captures
              the first challenge with its timestamp. The receipt and this page print a <em>derived</em> $/MB at the
              tier&rsquo;s maximum: our arithmetic from the per-call price, not a market quote. No x402 seller we
              measured quotes a price per MB; the market quotes per call.
            </li>
          </ol>
          <p className="mt-3 text-xs leading-relaxed text-ink/65">
            It does not deploy a Worker per seller, move money, or list the endpoint on a third-party index. The receipt
            says so too, because a proof that overstates what happened is not a proof.
          </p>
          <p className="mt-3 text-xs leading-relaxed text-ink/65">
            Minting requires accepting the{" "}
            <Link className="underline" href="/mint/policy">
              terms and policy
            </Link>
            : we record the wallet, source URL, acceptance time and terms hash. We do not verify that the data is
            accurate, lawful to resell or yours to sell — quality is the market&rsquo;s job, while illegal content can
            be{" "}
            <Link className="underline" href="/mint/report">
              reported to the named queue
            </Link>
            . The listing shows{" "}
            <span className="font-mono">source: seller-declared</span> with your URL.
          </p>
        </section>
      </main>
    </div>
  );
}

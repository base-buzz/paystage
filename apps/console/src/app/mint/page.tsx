import type { Metadata } from "next";
import Link from "next/link";

import "../landing.css";
import { FirstMint } from "./FirstMint";
import { MintWizard } from "./MintWizard";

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
  return (
    <div className="lp">
      <main className="lp-wrap" style={{ paddingTop: 72, paddingBottom: 96 }}>
        <p className="lp-eyebrow">MINT402 · SELL WHAT YOU ALREADY HAVE</p>
        <h1 className="lp-h1" style={{ maxWidth: "18ch" }}>
          Turn one URL into a paying x402 endpoint.
        </h1>
        <p className="lp-lede" style={{ maxWidth: "52ch" }}>
          Paste the address of data you already publish. We fetch it, price it against what comparable x402 sellers ask,
          and put a 402 in front of it — then mint a paper receipt with the first challenge as proof.
        </p>

        <MintWizard />

        <FirstMint />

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
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink/60">
            <li>Registers a hosted endpoint on this Worker that answers a real x402 402 challenge.</li>
            <li>Forwards a paid call to the URL you pasted — https only, no redirects followed.</li>
            <li>Writes the request row the receipt reads, and captures the first challenge with its timestamp.</li>
          </ol>
          <p className="mt-3 text-xs leading-relaxed text-ink/50">
            It does not deploy a Worker per seller, move money, or list the endpoint on a third-party index. The receipt
            says so too, because a proof that overstates what happened is not a proof.
          </p>
        </section>
      </main>
    </div>
  );
}
